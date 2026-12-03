import { randomUUID } from "node:crypto";
import type { OwnerNotifier } from "../owner-notifier.js";
import { CATEGORY_LABELS, isSensitive, legalCategories, mentionsRepair, type LegalCategory } from "./categories.js";
import type { LegalCase, LegalCaseStore } from "./case-store.js";

/**
 * The legal / accommodation sub-agent.
 *
 * It never calls a model and never answers the substance. It:
 *   1. opens (or adds to) a case record with the tenant's exact words,
 *   2. alerts the owner, with any repair in the message called out,
 *   3. replies with a fixed acknowledgement that is true: "shared with your
 *      landlord" only if the alert actually went out,
 *   4. keeps the conversation with the owner until they close the case,
 *   5. reminds the owner after 24 hours and tells the backup contact after 48.
 */

/** Sent when the owner alert went out. */
export const LEGAL_ACK =
  "Thank you for telling us. I've shared this with your landlord, and a person will contact you directly. I can't answer this by text.";
/** Sent when the owner alert could not be sent yet; the case is kept and the alert retried. */
export const LEGAL_ACK_PENDING =
  "Thank you for telling us. I've recorded your message, and a person will contact you directly. I can't answer this by text.";
/** Every later text in an open case. */
export const LEGAL_FOLLOW_UP =
  "Thanks, I've added this to your earlier message for your landlord. A person will contact you directly. I can't answer this by text.";

/** Accommodation requests are told the date their request was recorded. No outcome is promised. */
export function accommodationAck(recordedOn: string, shared: boolean): string {
  return `Thank you. Your request was recorded on ${recordedOn}${shared ? " and shared with your landlord" : ""}. A person will contact you directly. I can't answer or decide this by text.`;
}

export const ALL_LEGAL_REPLIES = [LEGAL_ACK, LEGAL_ACK_PENDING, LEGAL_FOLLOW_UP, accommodationAck("1 January 2026", true), accommodationAck("1 January 2026", false)];

export interface LegalAgentOptions {
  store: LegalCaseStore;
  notifier: OwnerNotifier;
  propertyId: string;
  propertyLabel: string;
  /** IANA time zone of the property, for the date in replies. */
  timezone: string;
  now?: () => Date;
  reminderAfterHours?: number;
  backupAfterHours?: number;
  /** How long to wait before retrying a failed first alert. */
  retryAlertAfterMinutes?: number;
}

export interface LegalTurn {
  text: string;
  caseId: string;
  categories: LegalCategory[];
  ownerAlerted: boolean;
}

const TENANT_TEXT_LIMIT = 320;

export class LegalAgent {
  private readonly now: () => Date;

  constructor(private readonly opts: LegalAgentOptions) {
    this.now = opts.now ?? (() => new Date());
  }

  /** The open case for this conversation, if it is still open. */
  async openCase(caseId: string | undefined): Promise<LegalCase | undefined> {
    if (!caseId) return undefined;
    const c = await this.opts.store.get(caseId);
    return c && c.status !== "closed" ? c : undefined;
  }

  /**
   * Handle one tenant text that belongs with a person. Pass the open case id
   * when the conversation already has one.
   */
  async handle(tenantContact: string, text: string, existingCaseId?: string): Promise<LegalTurn> {
    const at = this.now().toISOString();
    const found = legalCategories(text);
    const categories: LegalCategory[] = found.length ? found : ["other"];
    const existing = await this.openCase(existingCaseId);
    const caseId = existing?.id ?? randomUUID();
    const store = this.opts.store;

    if (!existing) {
      await store.append({
        type: "opened",
        at,
        caseId,
        propertyId: this.opts.propertyId,
        tenantContact,
        categories,
        sensitive: isSensitive(categories),
      });
    }
    await store.append({ type: "tenant_message", at, caseId, text, categories: found });
    const repair = mentionsRepair(text);
    if (repair) await store.append({ type: "related_repair", at, caseId, text });

    const kind = existing ? "legal_follow_up" : "legal_new";
    const outcome = await this.opts.notifier.notify({
      kind,
      caseId,
      text: this.alertText(kind, tenantContact, text, existing ? existing.categories : categories, repair, caseId),
    });
    await store.append({ type: "owner_alert", at, caseId, kind, recipient: "owner", sent: outcome.sent, ...(outcome.sent ? {} : { reason: outcome.reason }) });

    const ownerAlerted = outcome.sent || Boolean(existing?.ownerAlertedAt);
    let reply: string;
    if (existing) reply = LEGAL_FOLLOW_UP;
    else if (categories.includes("accommodation")) reply = accommodationAck(this.dateLabel(at), outcome.sent);
    else reply = outcome.sent ? LEGAL_ACK : LEGAL_ACK_PENDING;
    await store.append({ type: "reply_sent", at, caseId, text: reply });

    return { text: reply, caseId, categories: existing ? existing.categories : categories, ownerAlerted };
  }

  /**
   * Run on a timer (every few minutes). Retries first alerts that failed,
   * reminds the owner after reminderAfterHours without a response, and tells
   * the backup contact after backupAfterHours.
   */
  async tick(): Promise<void> {
    const now = this.now();
    const hours = (iso: string) => (now.getTime() - new Date(iso).getTime()) / 3_600_000;
    const reminderAfter = this.opts.reminderAfterHours ?? 24;
    const backupAfter = this.opts.backupAfterHours ?? 48;
    const retryAfter = (this.opts.retryAlertAfterMinutes ?? 15) / 60;

    for (const c of await this.opts.store.listOpen()) {
      if (c.status !== "open") continue;
      const alerts = c.events.filter((e): e is Extract<typeof e, { type: "owner_alert" }> => e.type === "owner_alert");
      const first = c.events.find((e) => e.type === "tenant_message");
      const firstText = first && first.type === "tenant_message" ? first.text : "";
      const repair = c.events.some((e) => e.type === "related_repair");

      if (!c.ownerAlertedAt) {
        const last = alerts.at(-1);
        if (!last || hours(last.at) >= retryAfter) {
          await this.alert(c, "legal_new", "owner", this.alertText("legal_new", c.tenantContact, firstText, c.categories, repair, c.id));
        }
        continue;
      }
      const since = hours(c.ownerAlertedAt);
      if (since >= reminderAfter && !alerts.some((a) => a.kind === "legal_reminder" && a.sent)) {
        await this.alert(c, "legal_reminder", "owner", this.reminderText(c, Math.floor(since)));
      }
      if (since >= backupAfter && !alerts.some((a) => a.kind === "legal_backup" && a.sent)) {
        await this.alert(c, "legal_backup", "backup", this.backupText(c, Math.floor(since)));
      }
    }
  }

  private async alert(c: LegalCase, kind: string, recipient: "owner" | "backup", text: string): Promise<void> {
    const outcome = await this.opts.notifier.notify({ kind, caseId: c.id, text, recipient });
    await this.opts.store.append({
      type: "owner_alert",
      at: this.now().toISOString(),
      caseId: c.id,
      kind,
      recipient,
      sent: outcome.sent,
      ...(outcome.sent ? {} : { reason: outcome.reason }),
    });
  }

  private alertText(kind: string, tenant: string, text: string, categories: LegalCategory[], repair: boolean, caseId: string): string {
    const quoted = text.length > TENANT_TEXT_LIMIT ? `${text.slice(0, TENANT_TEXT_LIMIT)}...` : text;
    const head = kind === "legal_follow_up" ? "Tenant wrote again on an open case" : `New case: ${labels(categories)}`;
    return [
      `${head}. Tenant ${tenant} at ${this.opts.propertyLabel} wrote: "${quoted}".`,
      kind === "legal_follow_up"
        ? "They were told a person will contact them."
        : "The assistant won't answer this by text; they were told a person will contact them. Please reply to them yourself.",
      repair ? "It also mentions a repair. Handle the repair as you normally would." : "",
      `Case ${shortId(caseId)}.`,
    ]
      .filter(Boolean)
      .join(" ");
  }

  private reminderText(c: LegalCase, hoursOpen: number): string {
    return `Reminder: case ${shortId(c.id)} (${labels(c.categories)}) from tenant ${c.tenantContact} at ${this.opts.propertyLabel} has had no response for ${hoursOpen} hours. The tenant was told a person will contact them.`;
  }

  private backupText(c: LegalCase, hoursOpen: number): string {
    return `You're the backup contact for ${this.opts.propertyLabel}. Case ${shortId(c.id)} (${labels(c.categories)}) from tenant ${c.tenantContact} has had no response from the owner for ${hoursOpen} hours. Please make sure someone contacts the tenant.`;
  }

  private dateLabel(iso: string): string {
    return new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: this.opts.timezone }).format(new Date(iso));
  }
}

export function shortId(caseId: string): string {
  return caseId.slice(0, 6).toUpperCase();
}

function labels(categories: LegalCategory[]): string {
  return categories.map((c) => CATEGORY_LABELS[c]).join(", ");
}
