import type { LlmClient } from "../llm.js";
import type { OutboundApprovals } from "../outbound-approvals.js";
import { answerOwnerQuestion, digestDue, digestText, draftTenantText } from "./assist.js";
import { parseOwnerText } from "./parse.js";
import { YES_NO_KINDS, type DecideStatus, type HandoffInput, type OwnerItem, type OwnerSender, type OwnerStore, type OwnerUrgency } from "./store.js";

/**
 * The owner's inbox is their text messages. Anything that needs the owner
 * (a repair job waiting for approval, a tenant question the agents can't
 * answer) is stored in Supabase as an owner item and texted to every owner
 * and admin with a linked phone, each with their own 4-digit code. They
 * answer by text; the database checks the code and acts as that member, with
 * the same role checks as the app. There is no inbox screen.
 *
 * Questions ("did rent come in?") are answered by a model from a read-only
 * snapshot of this property's records. An instruction ("TELL 4821 Thursday
 * is fine") becomes a tenant text the agent writes, which the owner approves
 * by code before it goes. A digest goes out weekly (Monday from 9am, the
 * property's time) and whenever the owner texts DIGEST.
 *
 * Reminders: an unanswered item is texted again (routine daily, "today"
 * items every 2 hours, emergencies every 30 minutes), at most three times,
 * then the backup contact gets a heads-up.
 */

export const REMIND_EVERY_MS: Record<OwnerUrgency, number> = {
  routine: 24 * 3600_000,
  today: 2 * 3600_000,
  emergency: 30 * 60_000,
};
export const BACKUP_AFTER_MS: Record<OwnerUrgency, number> = {
  routine: 48 * 3600_000,
  today: 6 * 3600_000,
  emergency: 60 * 60_000,
};
/** Texts per item to the owners, first one included. */
export const MAX_OWNER_ALERTS = 3;
/** A failed send is retried no sooner than this. */
const RETRY_FAILED_MS = 15 * 60_000;
/** LIST shows at most this many items. */
const LIST_MAX = 5;

/** Who an item should be texted to now, if anyone. */
export function alertDue(item: Pick<OwnerItem, "status" | "urgency" | "ownerAlertedAt" | "firstAlertedAt" | "backupAlertedAt" | "alertCount">, now: Date, hasBackup: boolean): "owner" | "backup" | null {
  if (item.status !== "open" && item.status !== "notified") return null;
  const t = now.getTime();
  if (!item.ownerAlertedAt) return "owner";
  if (item.alertCount < MAX_OWNER_ALERTS && t - Date.parse(item.ownerAlertedAt) >= REMIND_EVERY_MS[item.urgency]) return "owner";
  if (hasBackup && !item.backupAlertedAt && item.firstAlertedAt && t - Date.parse(item.firstAlertedAt) >= BACKUP_AFTER_MS[item.urgency]) return "backup";
  return null;
}

export type SendOwnerText = (to: string, body: string) => Promise<{ sent: boolean; reason?: string }>;

export interface OwnerDeskOptions {
  store: OwnerStore;
  /** Texts an owner or the backup contact. Same gates as every text (live sends, allowlist). */
  send: SendOwnerText;
  /** Short name of the property, at the start of every alert. */
  propertyLabel: string;
  /** The backup contact (safety settings). Gets a heads-up with no code when nobody answers. */
  backupPhone?: string;
  /**
   * Runs after a decision went through: send what was just approved (the
   * repair job, or the owner's words to the tenant) without waiting for the timer.
   */
  onDecided?: (result: Extract<DecideStatus, { status: "ok" }>) => Promise<void>;
  /** Answers questions and drafts tenant texts. Without it, free text gets the MENU hint. */
  llm?: LlmClient;
  /** A small model is enough (default claude-haiku-5-5). */
  model?: string;
  /** Proposes the drafted tenant texts (outbound_actions), which the owner approves by code. */
  approvals?: OutboundApprovals;
  /** The property's time zone, for the weekly digest (default UTC). */
  timezone?: string;
  now?: () => Date;
  log?: (...parts: unknown[]) => void;
}

export interface OwnerTextResult {
  /** False: not an owner's phone; the tenant agents handle it. */
  handled: boolean;
  reply?: string;
}

export class OwnerDesk {
  private readonly now: () => Date;
  private readonly log: (...parts: unknown[]) => void;
  private readonly lastFailure = new Map<string, number>();

  constructor(private readonly opts: OwnerDeskOptions) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? (() => undefined);
  }

  // ------------------------------------------------------------- inbound

  /** An inbound text. Owners' phones are recognised by number; anyone else gets handled: false. */
  async handle(from: string, text: string): Promise<OwnerTextResult> {
    const cmd = parseOwnerText(text);
    const sender = await this.opts.store.sender(from);
    if (!sender) {
      // A member linking a new phone texts the 6-digit code the app showed them.
      if (cmd.kind !== "link") return { handled: false };
      const r = await this.opts.store.confirmPhone(from, cmd.code);
      if (r.status === "active") {
        this.log("owner", "phone linked");
        return { handled: true, reply: "You're all set. I'll text you here when something needs you. Text MENU anytime to see what you can do by text." };
      }
      if (r.status === "bad_code") return { handled: true, reply: r.attemptsLeft ? "That code didn't match. Check the code in the app and try again." : "That code didn't match. Get a new code in the app and text it here." };
      if (r.status === "not_member") return { handled: true, reply: "This phone isn't linked to anyone on the account anymore." };
      return { handled: false };   // no enrolment waiting for this number: a tenant texting six digits
    }
    if (sender.locked) return { handled: true, reply: "Too many wrong codes from this phone, so I'm ignoring codes for an hour. Text LIST after that." };

    switch (cmd.kind) {
      case "help":
        return { handled: true, reply: HELP };
      case "list":
        return { handled: true, reply: await this.list(sender) };
      case "pause":
        await this.opts.store.setPhoneStatus(sender.ownerPhoneId, "paused");
        return { handled: true, reply: "Alerts paused. I'll still text you emergencies. Text RESUME to turn them back on." };
      case "resume":
        await this.opts.store.setPhoneStatus(sender.ownerPhoneId, "active");
        return { handled: true, reply: "Alerts are back on." };
      case "link":
        return { handled: true, reply: "This phone is already linked." };
      case "needs_code":
        return { handled: true, reply: `Which one? Reply ${cmd.decision === "approve" ? "YES" : "NO"} with the 4-digit code from my text, like ${cmd.decision === "approve" ? "YES" : "NO"} 4821. Text LIST to see what's waiting.` };
      case "digest":
        return { handled: true, reply: await this.digestNow(sender.ownerPhoneId) };
      case "tell": {
        if (!cmd.text) return { handled: true, reply: `What should I tell them? Text TELL ${cmd.code} and what you'd like them to know.` };
        return { handled: true, reply: await this.draft(sender, cmd.code, cmd.text) };
      }
      case "reply": {
        if (!cmd.text) return { handled: true, reply: `What should I tell them? Text REPLY ${cmd.code} and then your message.` };
        return { handled: true, reply: await this.decideOne(sender, cmd.code, "reply", cmd.text) };
      }
      case "decide": {
        const replies: string[] = [];
        for (const d of cmd.decisions) {
          replies.push(await this.decideOne(sender, d.code, d.decision));
          if (replies.at(-1)!.startsWith("Too many")) break;
        }
        return { handled: true, reply: replies.join(" ") };
      }
      case "unknown":
        return { handled: true, reply: await this.answer(text) };
    }
  }

  private async decideOne(sender: OwnerSender, code: string, decision: "approve" | "reject" | "reply" | "done", text?: string): Promise<string> {
    const r = await this.opts.store.decide(sender.ownerPhoneId, code, decision, text);
    this.log("owner", "decision", decision, r.status);
    switch (r.status) {
      case "ok":
        if (this.opts.onDecided) await this.opts.onDecided(r).catch((err) => this.log("owner", "after-decision step failed:", String(err).slice(0, 120)));
        await this.opts.store.closeDrafted().catch(() => 0);
        return okReply(r.item, decision);
      case "bad_code":
        return r.attemptsLeft <= 2
          ? `Code ${code} doesn't match anything open. ${r.attemptsLeft} more wrong ${r.attemptsLeft === 1 ? "try" : "tries"} and I'll stop taking codes for an hour.`
          : `Code ${code} doesn't match anything open. Text LIST to see what's waiting.`;
      case "locked":
        return "Too many wrong codes from this phone, so I'm ignoring codes for an hour.";
      case "already_closed":
        return `${code}: that one's already been handled.`;
      case "needs_reply":
        return `${code} is a question, not a yes or no. Text REPLY ${code} and your answer and I'll pass it on, or DONE ${code} if you've sorted it.`;
      case "no_tenant":
        return `${code}: there's no tenant to reply to on that one. Text DONE ${code} once it's sorted.`;
      case "forbidden":
        return `Your role on this account can't do that (it needs ${r.requiredRole === "admin" ? "an owner or admin" : `the ${r.requiredRole} role`}).`;
      case "not_member":
        return "This phone isn't linked to anyone on the account anymore.";
      case "not_enrolled":
        return "This phone isn't linked yet. Link it from the app first.";
    }
  }

  /** A free-text question, answered from this property's records only. */
  private async answer(question: string): Promise<string> {
    const fallback = "I can't look that up right now. Text LIST for what's waiting on you, DIGEST for what's new, or MENU for what I can do.";
    if (!this.opts.llm) return fallback;
    try {
      const facts = await this.opts.store.snapshot();
      return (await answerOwnerQuestion({ llm: this.opts.llm, model: this.model, question, facts })) ?? fallback;
    } catch (err) {
      this.log("owner", "question not answered:", String(err).slice(0, 120));
      return fallback;
    }
  }

  /**
   * The owner's instruction for a tenant: the agent writes the text, and it
   * is proposed as a tenant_message that the owner approves with a new code.
   * Nothing goes to the tenant before that YES.
   */
  private async draft(sender: OwnerSender, code: string, instruction: string): Promise<string> {
    const found = await this.opts.store.codeItem(sender.ownerPhoneId, code);
    if (found.status !== "ok") return this.codeProblem(found, code);
    const item = found.item;
    if (!item.conversationId || !item.contactAddress) return `${code}: there's no tenant to message on that one. Text DONE ${code} once it's sorted.`;
    if (found.role !== "owner" && found.role !== "admin") return "Your role on this account can't message tenants (it needs an owner or admin).";
    if (!this.opts.llm || !this.opts.approvals) return `I can't write it for you right now. Text REPLY ${code} and the exact message, and I'll send that.`;
    const text = await draftTenantText({ llm: this.opts.llm, model: this.model, instruction, item }).catch((err: unknown) => {
      this.log("owner", "draft failed:", String(err).slice(0, 120));
      return null;
    });
    if (!text) return `I couldn't write that one. Text REPLY ${code} and the exact message, and I'll send that.`;
    const action = await this.opts.approvals.propose({
      kind: "tenant_message",
      subjectKind: "conversation",
      subjectId: item.conversationId,
      payload: { channel: "sms", to: item.contactAddress, text, ownerItemId: item.id },
      summary: DRAFT_SUMMARY,
      expiresAt: new Date(this.now().getTime() + 24 * 3600_000).toISOString(),
    });
    await this.opts.store.syncApprovals();
    const approval = (await this.opts.store.openItems()).find((i) => i.kind === "approval" && i.subjectId === action.id);
    if (!approval) return `I couldn't set that up. Text REPLY ${code} and the exact message instead.`;
    const issued = await this.opts.store.issueCode(approval.id, sender.ownerPhoneId);
    // This reply is the alert, so the timer doesn't text it again.
    await this.opts.store.recordAlert(approval.id, "owner", true);
    return `Here's what I'll send them: "${text}" Reply YES ${issued.code} to send it or NO ${issued.code} to drop it. Or REPLY ${code} with your own words.`;
  }

  private codeProblem(r: { status: string; attemptsLeft?: number }, code: string): string {
    if (r.status === "bad_code")
      return (r.attemptsLeft ?? 5) <= 2
        ? `Code ${code} doesn't match anything open. ${r.attemptsLeft} more wrong ${r.attemptsLeft === 1 ? "try" : "tries"} and I'll stop taking codes for an hour.`
        : `Code ${code} doesn't match anything open. Text LIST to see what's waiting.`;
    if (r.status === "locked") return "Too many wrong codes from this phone, so I'm ignoring codes for an hour.";
    if (r.status === "already_closed") return `${code}: that one's already been handled.`;
    return "This phone isn't linked yet. Link it from the app first.";
  }

  /** DIGEST: what's happened since this phone's last digest (or the last week). */
  private async digestNow(ownerPhoneId: string): Promise<string> {
    const me = (await this.opts.store.digestRecipients()).find((r) => r.ownerPhoneId === ownerPhoneId);
    const since = me?.lastDigestAt ? new Date(me.lastDigestAt) : new Date(this.now().getTime() - 7 * 86400_000);
    const text = digestText(this.opts.propertyLabel, await this.opts.store.digest(since), { weekly: false });
    await this.opts.store.markDigest(ownerPhoneId);
    return text;
  }

  /** Weekly digests that are due. Returns how many went out. */
  private async weeklyDigests(): Promise<number> {
    let sent = 0;
    for (const r of await this.opts.store.digestRecipients()) {
      if (!digestDue(r, this.now(), this.opts.timezone ?? "UTC")) continue;
      const since = r.lastDigestAt ? new Date(r.lastDigestAt) : new Date(this.now().getTime() - 7 * 86400_000);
      const out = await this.opts.send(r.phone, digestText(this.opts.propertyLabel, await this.opts.store.digest(since), { weekly: true })).catch((e: unknown) => ({ sent: false, reason: String(e) }));
      if (out.sent) {
        await this.opts.store.markDigest(r.ownerPhoneId);
        sent += 1;
      } else this.log("owner", "digest not sent:", out.reason);
    }
    return sent;
  }

  private get model(): string {
    return this.opts.model ?? "claude-haiku-5-5";
  }

  private async list(sender: OwnerSender): Promise<string> {
    const items = (await this.opts.store.openItems()).sort(byUrgency);
    if (!items.length) return "Nothing's waiting on you right now.";
    const lines: string[] = [];
    for (const item of items.slice(0, LIST_MAX)) {
      const { code } = await this.opts.store.issueCode(item.id, sender.ownerPhoneId);
      lines.push(`${lines.length + 1}) ${this.shortPrompt(item, code)}`);
    }
    const more = items.length > LIST_MAX ? ` (and ${items.length - LIST_MAX} more)` : "";
    return `${items.length} waiting on you${more}:\n${lines.join("\n")}`;
  }

  // ------------------------------------------------------------- outbound

  /**
   * A tenant-facing agent hands something to the owner (plan 08). The item is
   * saved, then texted at once. Tell the tenant the owner knows only when
   * `sent` is true.
   */
  async handoff(input: HandoffInput): Promise<{ saved: boolean; sent: boolean; itemId?: string }> {
    let opened: { created: boolean; item: OwnerItem };
    try {
      opened = await this.opts.store.open(input);
    } catch (err) {
      this.log("owner", "hand-off not saved:", String(err).slice(0, 120));
      return { saved: false, sent: false };
    }
    const { item } = opened;
    if (!opened.created && item.ownerAlertedAt && item.urgency !== "emergency") return { saved: true, sent: true, itemId: item.id };
    const sent = await this.alert(item, "owner");
    return { saved: true, sent: sent || !!item.ownerAlertedAt, itemId: item.id };
  }

  /**
   * Opens items for anything waiting for approval and texts what's due.
   * Returns how many texts went out. Safe to run every minute.
   */
  async tick(): Promise<number> {
    await this.opts.store.syncApprovals();
    await this.opts.store.closeDrafted();
    let sent = 0;
    for (const item of await this.opts.store.openItems()) {
      // A drafted reply is waiting for the owner's YES: no reminder about the question meanwhile.
      if (item.draftPending) continue;
      const failedAt = this.lastFailure.get(item.id);
      if (failedAt && this.now().getTime() - failedAt < RETRY_FAILED_MS) continue;
      const due = alertDue(item, this.now(), !!this.opts.backupPhone);
      if (due && (await this.alert(item, due))) sent += 1;
    }
    sent += await this.weeklyDigests().catch((err: unknown) => {
      this.log("owner", "digest failed:", String(err).slice(0, 120));
      return 0;
    });
    return sent;
  }

  /** Texts one item to every owner and admin (or the backup). True when at least one text went out. */
  private async alert(item: OwnerItem, who: "owner" | "backup"): Promise<boolean> {
    if (who === "backup") {
      const r = await this.opts.send(this.opts.backupPhone!, `${this.opts.propertyLabel}: the owner hasn't answered this yet: ${trimEnd(item.summary)}. Could you check in with them?`).catch((e: unknown) => ({ sent: false, reason: String(e) }));
      await this.opts.store.recordAlert(item.id, "backup", r.sent, r.sent ? undefined : r.reason);
      return r.sent;
    }
    const approvers = (await this.opts.store.approvers()).filter((a) => a.status === "active" || item.urgency === "emergency");
    let anySent = false;
    let lastError = approvers.length ? "" : "no owner phone linked";
    for (const a of approvers) {
      const { code } = await this.opts.store.issueCode(item.id, a.ownerPhoneId);
      const reminder = item.alertCount > 0;
      const r = await this.opts.send(a.phone, this.prompt(item, code, reminder)).catch((e: unknown) => ({ sent: false, reason: String(e) }));
      if (r.sent) anySent = true;
      else lastError = r.reason ?? "not sent";
    }
    await this.opts.store.recordAlert(item.id, "owner", anySent, anySent ? undefined : lastError);
    if (anySent) this.lastFailure.delete(item.id);
    else this.lastFailure.set(item.id, this.now().getTime());
    this.log("owner", "alert", item.kind, anySent ? "sent" : `not sent: ${lastError}`);
    return anySent;
  }

  /** The text for one item. Reads like a person, says exactly what to reply. */
  prompt(item: OwnerItem, code: string, reminder = false): string {
    const head = `${item.urgency === "emergency" ? "URGENT, " : ""}${this.opts.propertyLabel}${reminder ? " (reminder)" : ""}: `;
    if (item.kind === "approval") {
      if (item.actionKind === "tenant_message" && item.actionText) return `${head}OK to text the tenant this? "${item.actionText}" Reply YES ${code} or NO ${code}.`;
      return `${head}OK to ${lowerFirst(trimEnd(item.summary))}? Nothing goes out until you say so. Reply YES ${code} or NO ${code}.`;
    }
    if (YES_NO_KINDS.includes(item.kind)) return `${head}${trimEnd(item.summary)}. Reply YES ${code} or NO ${code}.`;
    const tenant = item.conversationId && item.contactAddress
      ? ` To answer, text REPLY ${code} and your message (sent as you wrote it), or TELL ${code} and what to say and I'll write it. Or DONE ${code} if you've sorted it.`
      : ` Text DONE ${code} once it's sorted.`;
    return `${head}${trimEnd(item.summary)}.${tenant}`;
  }

  private shortPrompt(item: OwnerItem, code: string): string {
    const what = item.kind === "approval" ? `OK to ${lowerFirst(trimEnd(item.summary))}?` : `${trimEnd(item.summary)}.`;
    const how = item.kind === "approval" || YES_NO_KINDS.includes(item.kind)
      ? `YES ${code} / NO ${code}`
      : item.conversationId ? `REPLY ${code} + message, or DONE ${code}` : `DONE ${code}`;
    return `${item.urgency === "emergency" ? "URGENT " : ""}${what} ${how}`;
  }
}

const HELP = [
  "Here's what you can text me:",
  "YES 4821 or NO 4821 to approve or turn down what I asked about (use the code from my text).",
  "REPLY 4821 and a message to send the tenant your words exactly.",
  "TELL 4821 and what to pass on, and I'll write the text for you to OK.",
  "DIGEST for what's new. Or just ask me a question about the property.",
  "DONE 4821 when you've handled it yourself.",
  "LIST to see what's waiting on you.",
  "PAUSE to stop alerts (emergencies still come), RESUME to turn them back on.",
].join("\n");

/** The summary of a tenant text the agent wrote from the owner's instruction. */
const DRAFT_SUMMARY = "Reply to the tenant, written from the owner's instruction";

function okReply(item: OwnerItem, decision: string): string {
  if (item.kind === "approval" && item.summary === DRAFT_SUMMARY) return decision === "approve" ? "Sent." : "OK, I won't send it. You can still answer with the code from my first text.";
  if (decision === "reply") return "Got it. Sending them your message now.";
  if (decision === "done") return "Thanks, I've closed that one.";
  if (item.kind === "approval") return decision === "approve" ? "Approved. Sending it now, and I'll let you know when they answer." : "OK, I won't send it.";
  return decision === "approve" ? "Got it, that's a yes. I'll take it from here." : "Got it, that's a no. I'll take it from here.";
}

const URGENCY_RANK: Record<OwnerUrgency, number> = { emergency: 0, today: 1, routine: 2 };
const byUrgency = (a: OwnerItem, b: OwnerItem) => URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] || a.createdAt.localeCompare(b.createdAt);
const trimEnd = (s: string) => s.trim().replace(/[.\s]+$/, "");
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);
