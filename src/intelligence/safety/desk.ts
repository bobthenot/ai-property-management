import { randomUUID } from "node:crypto";
import { safetyClosed, safetyFollowUp, safetyReply, type SafetyNumbers } from "./replies.js";
import { kindsOfSignals, looksSpanish, normalise, primaryKind, type SafetyKind } from "./screen.js";

/**
 * The safety desk (workflow W6): one coordinator for every suspected
 * emergency. It opens one incident per tenant, merges follow-up texts into
 * it, answers with fixed text, alerts the owner at once and escalates on a
 * timer. No model is involved anywhere here.
 *
 * Escalation (Liam, 2026-12-03: owner chooses per property):
 *   - default is alert-only: re-alert the owner, then the backup contact, on
 *     a repeating timer until someone acknowledges;
 *   - an owner may opt a property into auto-dispatch of their nominated
 *     urgent tradesperson for chosen physical hazards. Never for violence,
 *     self-harm or unknown danger.
 */

/** Kinds an owner may opt into auto-dispatch for. */
export const DISPATCHABLE: readonly SafetyKind[] = ["gas", "carbon_monoxide", "electrical", "flooding", "no_heat_in_cold"];

export interface SafetyContacts {
  /** Owner (or their PM) phone. */
  owner?: string;
  backup?: string;
  /** Nominated urgent-repair tradesperson, used only with auto-dispatch. */
  urgentTradie?: string;
  /**
   * Looks the urgent tradesperson up when the alert is sent (availability
   * depends on the time of day). Used instead of urgentTradie when set.
   */
  resolveUrgentTradie?: () => Promise<string | undefined>;
}

export interface SafetyPolicy {
  /** Re-alert the owner when unacknowledged after this long. */
  ownerRealertMinutes: number;
  /** Bring in the backup contact after this long. */
  backupAfterMinutes: number;
  /** Then repeat owner and backup alerts this often. */
  repeatEveryMinutes: number;
  /** Stop repeating after this many alert rounds (the incident stays open). */
  maxRounds: number;
  /** Follow-up texts stay with safety this long after the tenant's last text. */
  followUpWindowMinutes: number;
  /** Opt-in only. Absent means alert-only. */
  autoDispatch?: { kinds: SafetyKind[]; afterMinutes: number };
}

export const DEFAULT_SAFETY_POLICY: SafetyPolicy = {
  ownerRealertMinutes: 10,
  backupAfterMinutes: 20,
  repeatEveryMinutes: 15,
  maxRounds: 8,
  followUpWindowMinutes: 20,
};

export type AlertRecipient = "owner" | "backup" | "tradie";

export interface SafetyAlert {
  incidentId: string;
  recipient: AlertRecipient;
  /** Phone number from SafetyContacts. */
  to: string;
  event: "opened" | "update" | "reminder" | "closed" | "dispatch";
  kind: SafetyKind;
  text: string;
}

/** Where alerts go. The SMS adapter (or the shared owner notifier) implements this. */
export interface SafetyAlertSink {
  send(alert: SafetyAlert): Promise<{ sent: boolean; reason?: string }>;
}

/** Records alerts without sending them; the default until a real sink is wired. */
export class RecordingAlertSink implements SafetyAlertSink {
  readonly alerts: SafetyAlert[] = [];
  async send(alert: SafetyAlert) {
    this.alerts.push(alert);
    return { sent: false, reason: "recording only" };
  }
}

export interface Incident {
  id: string;
  tenant: string;
  kinds: SafetyKind[];
  signals: string[];
  openedAt: Date;
  lastTenantTextAt: Date;
  /** Tenant texts in order, for the owner. Not sent for self-harm. */
  texts: string[];
  status: "open" | "acknowledged" | "closed";
  acknowledgedAt?: Date;
  closedAt?: Date;
  /** Escalation bookkeeping. */
  ownerRealerted: boolean;
  backupAlerted: boolean;
  rounds: number;
  lastRoundAt?: Date;
  dispatched: boolean;
  /** Every alert attempt and its result. */
  log: { at: Date; alert: SafetyAlert; sent: boolean; reason?: string }[];
}

export interface DeskResult {
  text: string;
  incident: Incident;
  kind: SafetyKind;
}

const CLOSE_WORDS =
  /\b(false alarm|all (good|ok|okay|fine|clear) now|(it'?s|its) (fixed|sorted|resolved|stopped|ok now|fine now)|never ?mind|we'?re (ok|okay|safe|fine) now|resolved|no longer|falsa alarma|ya (esta|estamos) (bien|a salvo)|ya se (ha )?(arreglado|solucionado|apagado)|todo bien( ya)?)\b/;

/**
 * Where incidents are kept. SupabaseSafetyIncidentStore in the test line;
 * InMemorySafetyIncidentStore in unit tests.
 */
export interface SafetyIncidentStore {
  /** The tenant's incident that is not closed, if any. */
  current(tenant: string): Promise<Incident | undefined>;
  get(incidentId: string): Promise<Incident | undefined>;
  /** Incidents with status "open" (not acknowledged, not closed). */
  listOpen(): Promise<Incident[]>;
  save(incident: Incident): Promise<void>;
}

export class InMemorySafetyIncidentStore implements SafetyIncidentStore {
  private readonly byId = new Map<string, Incident>();
  async current(tenant: string) {
    return [...this.byId.values()].reverse().find((i) => i.tenant === tenant && i.status !== "closed");
  }
  async get(incidentId: string) {
    return this.byId.get(incidentId);
  }
  async listOpen() {
    return [...this.byId.values()].filter((i) => i.status === "open");
  }
  async save(incident: Incident) {
    this.byId.set(incident.id, incident);
  }
}

export interface SafetyDeskOptions {
  numbers: SafetyNumbers;
  propertyLabel: string;
  contacts?: SafetyContacts;
  policy?: Partial<SafetyPolicy>;
  sink?: SafetyAlertSink;
  /** Defaults to memory only (tests). */
  store?: SafetyIncidentStore;
  now?: () => Date;
  /** Ids and error names only: never tenant text. */
  log?: (...parts: unknown[]) => void;
}

export class SafetyDesk {
  readonly policy: SafetyPolicy;
  readonly sink: SafetyAlertSink;
  readonly store: SafetyIncidentStore;
  private readonly now: () => Date;

  constructor(private readonly opts: SafetyDeskOptions) {
    this.policy = { ...DEFAULT_SAFETY_POLICY, ...opts.policy };
    const bad = this.policy.autoDispatch?.kinds.filter((k) => !DISPATCHABLE.includes(k)) ?? [];
    if (bad.length > 0) throw new Error(`Auto-dispatch is not allowed for: ${bad.join(", ")}`);
    if (this.policy.autoDispatch && !opts.contacts?.urgentTradie && !opts.contacts?.resolveUrgentTradie) {
      throw new Error("Auto-dispatch needs a nominated urgent tradesperson");
    }
    this.sink = opts.sink ?? new RecordingAlertSink();
    this.store = opts.store ?? new InMemorySafetyIncidentStore();
    this.now = opts.now ?? (() => new Date());
  }

  /** The tenant's incident, if it is still taking follow-up texts. */
  async openIncident(tenant: string): Promise<Incident | undefined> {
    const inc = await this.store.current(tenant);
    if (!inc || inc.status === "closed") return undefined;
    const idleMs = this.now().getTime() - inc.lastTenantTextAt.getTime();
    return idleMs <= this.policy.followUpWindowMinutes * 60_000 ? inc : undefined;
  }

  /**
   * Handle a tenant text that the screen or director flagged (signals given),
   * or any text while the tenant's incident is open (signals may be empty).
   * Always returns a fixed reply. Alert failures never stop the reply.
   */
  async handle(tenant: string, text: string, signals: string[]): Promise<DeskResult> {
    const now = this.now();
    const live = await this.store.current(tenant);
    const kinds = kindsOfSignals(signals);
    const lang = looksSpanish(text) ? "es" : "en";

    if (!live) {
      const kind = primaryKind(kinds);
      const inc: Incident = {
        id: randomUUID(),
        tenant,
        kinds: kinds.length > 0 ? kinds : ["other_danger"],
        signals: [...signals],
        openedAt: now,
        lastTenantTextAt: now,
        texts: [text],
        status: "open",
        ownerRealerted: false,
        backupAlerted: false,
        rounds: 0,
        dispatched: false,
        log: [],
      };
      const alerted = await this.alert(inc, "owner", "opened", kind);
      await this.store.save(inc);
      return { text: safetyReply(kind, this.opts.numbers, lang, alerted), incident: inc, kind };
    }

    live.lastTenantTextAt = now;
    live.texts.push(text);
    const newKinds = kinds.filter((k) => !live.kinds.includes(k));

    if (signals.length === 0 && CLOSE_WORDS.test(normalise(text))) {
      live.status = "closed";
      live.closedAt = now;
      const kind = primaryKind(live.kinds);
      const alerted = await this.alert(live, "owner", "closed", kind);
      if (live.backupAlerted) await this.alert(live, "backup", "closed", kind);
      await this.store.save(live);
      return { text: safetyClosed(lang, alerted), incident: live, kind };
    }

    if (newKinds.length > 0) {
      live.kinds = [...new Set([...live.kinds.filter((k) => k !== "other_danger"), ...newKinds])];
      live.signals = [...new Set([...live.signals, ...signals])];
      const kind = primaryKind(newKinds);
      const alerted = await this.alert(live, "owner", "update", kind);
      if (live.backupAlerted) await this.alert(live, "backup", "update", kind);
      await this.store.save(live);
      return { text: safetyReply(kind, this.opts.numbers, lang, alerted), incident: live, kind };
    }

    const kind = primaryKind(live.kinds);
    await this.alert(live, "owner", "update", kind);
    await this.store.save(live);
    return { text: safetyFollowUp(this.opts.numbers, lang), incident: live, kind };
  }

  /** The owner or backup confirmed they are handling it. Stops escalation and dispatch. */
  async acknowledge(incidentId: string): Promise<boolean> {
    const inc = await this.store.get(incidentId);
    if (!inc || inc.status !== "open") return false;
    inc.status = "acknowledged";
    inc.acknowledgedAt = this.now();
    await this.store.save(inc);
    return true;
  }

  /** Run escalation for every unacknowledged incident. Call about once a minute. */
  async tick(): Promise<void> {
    const now = this.now();
    let open: Incident[];
    try {
      open = await this.store.listOpen();
    } catch (err) {
      // A timer must never crash the runtime (audit H5): try again next minute.
      this.opts.log?.("safety escalation skipped:", err instanceof Error ? err.message : String(err));
      return;
    }
    for (const inc of open) {
      if (inc.status !== "open") continue;
      try {
        const before = JSON.stringify(inc);
        await this.escalate(inc, now);
        if (JSON.stringify(inc) !== before) await this.store.save(inc);
      } catch (err) {
        // A version conflict (the tenant texted at the same moment) or a
        // database error: the next tick reloads the incident and retries.
        this.opts.log?.("safety escalation failed for one incident:", err instanceof Error ? err.message : String(err));
      }
    }
  }

  private async escalate(inc: Incident, now: Date): Promise<void> {
    const mins = (now.getTime() - inc.openedAt.getTime()) / 60_000;
    const kind = primaryKind(inc.kinds);
    const p = this.policy;

    const dispatch = p.autoDispatch;
    if (dispatch && !inc.dispatched && mins >= dispatch.afterMinutes && inc.kinds.some((k) => dispatch.kinds.includes(k))) {
      inc.dispatched = true;
      await this.alert(inc, "tradie", "dispatch", kind);
      await this.alert(inc, "owner", "reminder", kind);
    }
    if (!inc.ownerRealerted && mins >= p.ownerRealertMinutes) {
      inc.ownerRealerted = true;
      await this.alert(inc, "owner", "reminder", kind);
    }
    if (!inc.backupAlerted && mins >= p.backupAfterMinutes) {
      inc.backupAlerted = true;
      inc.lastRoundAt = now;
      inc.rounds = 1;
      await this.alert(inc, "backup", "opened", kind);
      return;
    }
    if (inc.backupAlerted && inc.rounds < p.maxRounds && inc.lastRoundAt) {
      const since = (now.getTime() - inc.lastRoundAt.getTime()) / 60_000;
      if (since >= p.repeatEveryMinutes) {
        inc.rounds += 1;
        inc.lastRoundAt = now;
        await this.alert(inc, "owner", "reminder", kind);
        await this.alert(inc, "backup", "reminder", kind);
      }
    }
  }

  /** True only when the alert was actually sent. */
  private async alert(inc: Incident, recipient: AlertRecipient, event: SafetyAlert["event"], kind: SafetyKind): Promise<boolean> {
    const c = this.opts.contacts ?? {};
    const to =
      recipient === "owner" ? c.owner : recipient === "backup" ? c.backup : c.resolveUrgentTradie ? await c.resolveUrgentTradie().catch(() => undefined) : c.urgentTradie;
    const base: Omit<SafetyAlert, "to"> = { incidentId: inc.id, recipient, event, kind, text: alertText(inc, recipient, event, kind, this.opts.propertyLabel) };
    if (!to) {
      inc.log.push({ at: this.now(), alert: { ...base, to: "" }, sent: false, reason: `no ${recipient} contact` });
      return false;
    }
    const alert = { ...base, to };
    try {
      const r = await this.sink.send(alert);
      inc.log.push({ at: this.now(), alert, sent: r.sent, ...(r.reason ? { reason: r.reason } : {}) });
      return r.sent;
    } catch (err) {
      inc.log.push({ at: this.now(), alert, sent: false, reason: err instanceof Error ? err.message.slice(0, 120) : "send failed" });
      return false;
    }
  }
}

const LABEL: Record<SafetyKind, string> = {
  self_harm: "a tenant may need urgent support",
  violence: "violence or a threat reported",
  violence_or_self_harm: "possible danger to a person",
  fire_or_smoke: "fire or smoke reported",
  gas: "gas smell reported",
  carbon_monoxide: "carbon monoxide alarm reported",
  electrical: "electrical danger reported",
  flooding: "flooding or burst pipe reported",
  no_heat_in_cold: "no heating in freezing weather",
  other_danger: "possible emergency reported",
};

/**
 * Alert wording. Self-harm alerts never quote the tenant. Tradie dispatch
 * carries only the hazard and the property, nothing about the tenant.
 */
function alertText(inc: Incident, recipient: AlertRecipient, event: SafetyAlert["event"], kind: SafetyKind, property: string): string {
  const what = LABEL[kind];
  if (recipient === "tradie") {
    return `Urgent repair request for ${property}: ${what}. The owner has asked you to attend. Please reply to confirm you're on the way.`;
  }
  const quote =
    kind === "self_harm" || kind === "violence_or_self_harm" ? "" : ` Tenant said: "${(inc.texts.at(-1) ?? "").slice(0, 200)}"`;
  const ack = " Reply OK when you're handling it.";
  switch (event) {
    case "opened":
      return `URGENT, ${property}: ${what}. The tenant has been sent safety instructions.${quote}${ack}`;
    case "update":
      return `Update, ${property}: ${what}.${quote}`;
    case "reminder":
      return `STILL UNACKNOWLEDGED, ${property}: ${what}.${inc.dispatched ? " Your urgent tradesperson has been sent." : ""}${ack}`;
    case "closed":
      return `${property}: the tenant says the emergency is over.`;
    case "dispatch":
      return `Your urgent tradesperson has been sent to ${property}.`;
  }
}

/**
 * Structural match for the shared OwnerNotifier (src/intelligence/owner-notifier.ts,
 * legal sub-agent). Declared here so this module doesn't depend on that branch.
 */
export interface OwnerNotifierLike {
  notify(alert: { kind: string; caseId: string; text: string; recipient?: "owner" | "backup" }): Promise<{ sent: boolean; reason?: string }>;
}

/**
 * Send owner and backup alerts through the shared owner notifier, which picks
 * the phone number and enforces the live-send allowlist. Tradesperson
 * dispatch goes through `sendToTradie`, which must come from gatedTradieSender;
 * without it, dispatch is recorded as unsent.
 */
export function ownerNotifierSink(
  notifier: OwnerNotifierLike,
  sendToTradie?: (to: string, text: string) => Promise<{ sent: boolean; reason?: string }>,
): SafetyAlertSink {
  return {
    async send(alert) {
      if (alert.recipient === "tradie") {
        return sendToTradie ? sendToTradie(alert.to, alert.text) : { sent: false, reason: "no tradesperson channel" };
      }
      return notifier.notify({ kind: `safety_${alert.event}`, caseId: alert.incidentId, text: alert.text, recipient: alert.recipient });
    },
  };
}

/**
 * The only way to build a tradesperson sender: refuses unless live sends are
 * on and the number is on the allowlist (SMS_LIVE_SENDS, SMS_ALLOWED_NUMBERS).
 * Under ADR-0008 nothing reaches a real tradesperson before Checkpoint C.
 */
export function gatedTradieSender(opts: {
  liveSends: boolean;
  allowedNumbers: string[];
  send: (to: string, text: string) => Promise<unknown>;
}): (to: string, text: string) => Promise<{ sent: boolean; reason?: string }> {
  return async (to, text) => {
    if (!opts.liveSends) return { sent: false, reason: "live sends are off" };
    if (!opts.allowedNumbers.includes(to)) return { sent: false, reason: "number not on the allowlist" };
    await opts.send(to, text);
    return { sent: true };
  };
}
