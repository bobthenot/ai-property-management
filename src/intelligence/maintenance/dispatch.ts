import { createHash, randomBytes, randomInt } from "node:crypto";

import type { ContactMatchV1 } from "../../integrations/contracts/maintenance-contacts.js";
import type { MaintenanceDispatchV1 } from "../../integrations/contracts/maintenance-dispatch.js";
import type { LeaseRulesV1 } from "../../integrations/contracts/lease-rules.js";
import type { EmailSender } from "../../integrations/email/provider.js";
import type { LlmClient } from "../llm.js";
import { minimize } from "../model-gateway/minimize.js";
import type { OwnerNotifier } from "../owner-notifier.js";
import type { OutboundActionV1, OutboundApprovals } from "../outbound-approvals.js";
import { placesOf, type PropertyContextV1 } from "../property-context.js";
import type { MaintenanceContactDirectory } from "./contacts.js";
import type { DispatchStore } from "./dispatch-store.js";
import { urgencySourceOf, type Category, type MaintenanceIntake, type Urgency } from "./intake.js";
import type { PhotoStore } from "./photos.js";
import {
  checkWindow,
  earliestVisit,
  entryNotice,
  formatWhen,
  formatWindow,
  readProposedTime,
  type EntryNotice,
  type ProposedTime,
} from "./scheduling.js";

/**
 * Getting a maintenance person to come. Once a request is logged:
 *
 *   1. offer   the first matching contact is chosen and the exact text or
 *              email is proposed as an outbound action. Urgent and
 *              emergency jobs are approved at once when the owner has a
 *              standing rule for them (dispatch_mandates, checked in the
 *              database) and the owner gets a copy. Otherwise the owner
 *              approves it in the app, and executeApproved() sends exactly
 *              what was approved, once
 *   2. answer  YES -> ask for a time; NO, or no answer by the deadline -> the
 *              next contact; nobody left -> the owner is asked to arrange it
 *   3. time    a model reads their proposed time; code checks it against the
 *              lease's notice of entry and the tenant's times, then books it
 *   4. notice  the tenant is texted the day, window and who is coming, as
 *              notice of entry quoting the lease clause; the owner gets a copy
 *
 * The tenant is asked nothing after logging, and the tenant's number is never
 * given to the maintenance person. Nothing here decides money or approves
 * work beyond sending the job.
 */

/** How long a contact has to answer before the next one is tried. */
export const REPLY_WAIT_MS: Record<Urgency, number> = {
  emergency: 15 * 60_000,
  urgent: 2 * 3600_000,
  routine: 24 * 3600_000,
};
/** At most this many contacts are tried for one request; then the owner arranges it. */
export const MAX_ATTEMPTS = 5;
/** Job links stay valid this long after the visit (or the offer). */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export type SendSms = (to: string, body: string, purpose: "vendor" | "transactional") => Promise<{ sent: boolean; reason?: string }>;

export interface VisitBooked {
  start: string;
  end: string;
  who: string;
  /** The window as the tenant was told it, in their language. */
  when: string;
}

export interface DispatcherOptions {
  property: PropertyContextV1;
  store: DispatchStore;
  /**
   * Phase 2: every offer is an outbound action the owner approves in the app
   * (outbound_actions). Nothing is sent to a contact before that.
   */
  approvals: OutboundApprovals;
  contacts: MaintenanceContactDirectory;
  sms: SendSms;
  email?: EmailSender;
  owner: OwnerNotifier;
  photos?: PhotoStore;
  /** Base for job links (https://...). Without it, jobs go by SMS only, with reply codes. */
  publicBaseUrl?: string;
  leaseRules?: LeaseRulesV1;
  llm: LlmClient;
  /** Model that reads a proposed time; small is enough. */
  model: string;
  /**
   * Owner texting (src/intelligence/owner): texts the owner the job with a
   * reply code. True when the owner was texted; otherwise they are told to
   * approve it in the app.
   */
  onAwaitingOwner?: () => Promise<boolean>;
  /** The tenant's conversation learns the booked visit, so status questions can answer it. */
  onVisitBooked?: (tenantAddress: string, requestId: string, visit: VisitBooked) => Promise<void>;
  now?: () => Date;
  log?: (...parts: unknown[]) => void;
}

export interface VendorTextResult {
  /** False: this text isn't from a maintenance person on a job; the tenant flow handles it. */
  handled: boolean;
  /** The reply to text back, if any. */
  reply?: string;
}

/** The request as the maintenance person needs it, from the intake or the stored request. */
interface Job {
  requestId: string;
  ref: string;
  summary: string;
  category: Category;
  urgency: Urgency;
  /** Whether the urgency is backed by code or the owner, or only by the model's reading (audit H1). */
  urgencySource: "rule" | "model" | "owner";
  language: string;
  tenantAddress: string;
  where: string;
  entryPermission: string;
  pets: string;
  tenantTimes: string;
  photoCount: number;
}

export interface JobView {
  dispatch: MaintenanceDispatchV1;
  ref: string;
  propertyAddress: string;
  where: string;
  entryPermission: string;
  pets: string;
  tenantTimes: string;
  notice: EntryNotice;
  /** Earliest visit start the lease allows if booked now (property's local time, for the form). */
  earliestLocal: string;
  earliestText: string;
  visitText: string | null;
  photos: { url: string; mediaType: string }[];
}

export class Dispatcher {
  private readonly now: () => Date;
  private readonly log: (...parts: unknown[]) => void;
  private readonly tz: string;

  constructor(private readonly opts: DispatcherOptions) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? (() => undefined);
    this.tz = opts.property.property.timezone;
  }

  // ---------------------------------------------------------------- 1. offer

  /** A request was just logged: send it to the first matching contact. Safe to call twice. */
  async onLogged(intake: MaintenanceIntake, tenantAddress: string): Promise<void> {
    if (intake.status !== "logged") return;
    const tried = await this.opts.store.forRequest(intake.requestId);
    if (tried.length) return;
    await this.offerNext(this.jobFromIntake(intake, tenantAddress), tried);
  }

  /** The next contact to try for a job, or null (with what's on file, for the owner's message). */
  private async nextContact(job: Job, tried: MaintenanceDispatchV1[]): Promise<{ next: { c: ContactMatchV1; reach: { method: "sms" | "email"; address: string } } | null; matches: ContactMatchV1[] }> {
    const triedIds = new Set(tried.map((d) => d.contactId).filter(Boolean));
    const matches = await this.opts.contacts.forRequest({ propertyId: this.opts.property.property.id, category: job.category, urgency: job.urgency, at: this.now() });
    for (const c of matches) {
      if (triedIds.has(c.contactId)) continue;
      const reach = this.reachBy(c);
      if (reach) return { next: { c, reach }, matches };
    }
    return { next: null, matches };
  }

  private async offerNext(job: Job, tried: MaintenanceDispatchV1[]): Promise<void> {
    if (tried.length >= MAX_ATTEMPTS) {
      await this.toOwner(job, "maintenance_unassigned", `No maintenance person took job ${job.ref} (${job.summary}) after ${tried.length} tries. Please arrange it yourself and let the tenant know.`);
      return;
    }
    const { next, matches } = await this.nextContact(job, tried);
    if (!next) {
      const why = matches.length ? "nobody else on your contacts list can take it by text or email" : `you have no maintenance contact for ${job.category.replace("_", " ")} work`;
      await this.toOwner(job, "maintenance_unassigned", `Job ${job.ref} (${urgencyWord(job.urgency)}${job.summary}) needs a maintenance person, but ${why}. Please arrange it and let the tenant know.`);
      return;
    }

    const code = replyCode();
    const token = randomBytes(24).toString("base64url");
    const deadline = new Date(this.now().getTime() + REPLY_WAIT_MS[job.urgency]);
    const d = await this.opts.store.open(job.requestId, {
      attemptNo: tried.length + 1,
      contactId: next.c.contactId,
      contactName: next.c.name,
      method: next.reach.method,
      address: next.reach.address,
      status: "awaiting_owner",
      replyCode: code,
      tokenHash: hashToken(token),
      deadlineAt: deadline.toISOString(),
    });
    const offer = this.composeOffer(job, d, token);
    if (!offer.ok) {
      await this.opts.store.update(d, { status: "failed", event: "send_failed", detail: { reason: offer.reason.slice(0, 200) } });
      await this.offerNext(job, [...tried, d]);
      return;
    }
    const action = await this.opts.approvals.propose({
      kind: "contractor_dispatch",
      subjectKind: "maintenance_dispatch",
      subjectId: d.dispatchId,
      payload: { dispatchId: d.dispatchId, requestId: job.requestId, method: offer.method, to: d.address, subject: offer.subject ?? null, text: offer.text },
      summary: `Send job ${job.ref} (${job.summary}) to ${d.contactName} by ${d.method === "sms" ? "text" : "email"}`,
      expiresAt: new Date(this.now().getTime() + Math.max(REPLY_WAIT_MS[job.urgency], 3600_000)).toISOString(),
    });
    // Urgent and emergency jobs go straight out when the owner has a standing
    // mandate for them (checked by the database); routine jobs always wait,
    // and so does an urgency only the model's reading backs (audit H1).
    if (job.urgency !== "routine" && job.urgencySource !== "model") {
      const approved = await this.opts.approvals.mandateApprove(action, job.urgency);
      if (approved) {
        this.log("dispatch", job.ref, `attempt ${d.attemptNo} approved under the owner's standing rule`);
        await this.executeOne(approved, { mandate: true });
        return;
      }
    }
    this.log("dispatch", job.ref, `attempt ${d.attemptNo} waiting for the owner's approval`);
    const texted = this.opts.onAwaitingOwner ? await this.opts.onAwaitingOwner().catch(() => false) : false;
    if (texted) return;
    const unbacked = job.urgency !== "routine" && job.urgencySource === "model"
      ? ` The assistant rated it ${job.urgency} from the tenant's words alone, so your standing rule doesn't apply; you can change the urgency in Property OS.`
      : "";
    await this.toOwner(job, "maintenance_approval_needed", `Job ${job.ref} (${urgencyWord(job.urgency)}${job.summary}): approve sending it to ${d.contactName} in Property OS. Nothing is sent until you approve.${unbacked}`);
  }

  /**
   * Sends approved offers, each exactly as approved and at most once. Runs in
   * the agent runtime (the owner's approval lives in the database).
   */
  async executeApproved(): Promise<number> {
    let sent = 0;
    for (const action of await this.opts.approvals.approved()) {
      if (await this.executeOne(action)) sent += 1;
    }
    return sent;
  }

  /** Sends one approved offer. True when it went out. */
  private async executeOne(action: OutboundActionV1, how: { mandate?: boolean } = {}): Promise<boolean> {
    if (action.kind !== "contractor_dispatch") return false;
    const p = action.payload as { dispatchId: string; requestId: string; method: "sms" | "email"; to: string; subject: string | null; text: string };
    const d = (await this.opts.store.forRequest(p.requestId)).find((x) => x.dispatchId === p.dispatchId);
    if (!d || d.status !== "awaiting_owner") return false;
    const job = this.jobFromDispatch(d);
    const executing = await this.opts.approvals.begin(action, p.method === "sms" ? "sms" : "email");
    // Expired or revoked (the attempt closed after approval): not started, nothing sent.
    if (executing.status !== "executing") return false;
    let result: { sent: boolean; reason?: string };
    try {
      result = await this.deliver(p);
    } catch (err) {
      // The provider's answer was lost: never retried automatically. If even
      // recording that fails, the database sweeper marks it unknown later.
      this.log("dispatch", job.ref, `outcome unknown: ${String(err).slice(0, 120)}`);
      try {
        await this.opts.approvals.finish(executing, "unknown", { failureCode: "provider_no_answer" });
      } catch (finishErr) {
        this.log("dispatch", job.ref, "could not record the unknown outcome:", String(finishErr).slice(0, 120));
        return false;
      }
      await this.unknownOutcome(job, d.contactName);
      return false;
    }
    if (!result.sent) {
      await this.opts.approvals.finish(executing, "failed", { failureCode: "send_failed" });
      // The database moves the attempt with the action's outcome; an in-memory store needs it here.
      const after = (await this.opts.store.forRequest(job.requestId)).find((x) => x.dispatchId === d.dispatchId) ?? d;
      const failed = after.status === "awaiting_owner"
        ? await this.opts.store.update(after, { status: "failed", event: "send_failed", detail: { reason: (result.reason ?? "send failed").slice(0, 200) } })
        : after;
      await this.offerNext(job, [...(await this.opts.store.forRequest(job.requestId)).filter((x) => x.dispatchId !== failed.dispatchId), failed]);
      return false;
    }
    await this.opts.approvals.finish(executing, "confirmed", { evidence: { channel: p.method } });
    const deadline = new Date(this.now().getTime() + REPLY_WAIT_MS[job.urgency]);
    // The database moved the attempt to sent with the outcome (one transaction); set the reply deadline from now.
    const after = (await this.opts.store.forRequest(job.requestId)).find((x) => x.dispatchId === d.dispatchId) ?? d;
    if (after.status === "awaiting_owner") {
      await this.opts.store.update(after, { status: "sent", event: "sent", deadlineAt: deadline.toISOString(), detail: { actionId: action.id } });
    } else if (after.status === "sent") {
      await this.opts.store.update(after, { event: "owner_notified", deadlineAt: deadline.toISOString(), detail: { reason: "reply_deadline_set" } });
    }
    await this.toOwner(
      job,
      "maintenance_sent",
      how.mandate
        ? `Job ${job.ref} (${urgencyWord(job.urgency)}${job.summary}) sent to ${d.contactName} by ${d.method === "sms" ? "text" : "email"} under your rule for urgent repairs. If they don't answer by ${formatWhen(deadline, this.tz)}, I'll try the next contact.`
        : `Job ${job.ref} (${urgencyWord(job.urgency)}${job.summary}) sent to ${d.contactName} by ${d.method === "sms" ? "text" : "email"}. If they don't answer by ${formatWhen(deadline, this.tz)}, I'll ask you about the next contact.`,
    );
    return true;
  }

  private async deliver(p: { method: "sms" | "email"; to: string; subject: string | null; text: string }): Promise<{ sent: boolean; reason?: string }> {
    if (p.method === "sms") return this.opts.sms(p.to, p.text, "vendor");
    if (!this.opts.email) return { sent: false, reason: "email needs EMAIL settings" };
    const r = await this.opts.email.send({ to: p.to, subject: p.subject ?? "Repair job", text: p.text });
    return r.sent ? { sent: true } : { sent: false, reason: r.reason };
  }

  private reachBy(c: ContactMatchV1): { method: "sms" | "email"; address: string } | null {
    const ok = (m: { method: string }) => m.method === "sms" || (m.method === "email" && !!this.opts.email && !!this.opts.publicBaseUrl);
    if (c.contactNow && ok(c.contactNow)) return { method: c.contactNow.method as "sms" | "email", address: c.contactNow.address };
    const m = [...c.methods].sort((a, b) => a.rank - b.rank).find(ok);
    return m ? { method: m.method as "sms" | "email", address: m.address } : null;
  }

  private composeOffer(job: Job, d: MaintenanceDispatchV1, token: string): { ok: true; method: "sms" | "email"; subject?: string; text: string } | { ok: false; reason: string } {
    const link = this.link(token);
    const address = this.propertyAddress();
    const access = [
      job.entryPermission === "yes" ? "Tenant is OK with entry while they're out." : job.entryPermission === "no" ? "Tenant must be home for the visit." : "",
      job.pets ? `Pets: ${job.pets}.` : "",
    ].filter(Boolean).join(" ");
    if (d.method === "sms") {
      const body = [
        `Repair job (ref ${job.ref}): ${urgencyWord(job.urgency)}${job.summary.replace(/[.\s]+$/, "")}.`,
        `At ${address}${job.where ? `, ${job.where}` : ""}.`,
        access,
        link ? `Details${job.photoCount ? " and photos" : ""}: ${link}` : "",
        `Can you take it? Reply YES ${d.replyCode} or NO ${d.replyCode}.`,
      ].filter(Boolean).join(" ");
      return { ok: true, method: "sms", text: body };
    }
    if (!this.opts.email || !link) return { ok: false, reason: "email needs EMAIL settings and PUBLIC_BASE_URL" };
    const text = [
      `Hello ${d.contactName},`,
      "",
      `There's a repair job for you (ref ${job.ref}).`,
      "",
      `What: ${urgencyWord(job.urgency)}${job.summary}`,
      `Where: ${address}${job.where ? `, ${job.where}` : ""}`,
      access ? `Access: ${access}` : "",
      job.tenantTimes ? `Times that suit the tenant: ${job.tenantTimes}` : "",
      "",
      `Open the job to see the details${job.photoCount ? " and photos" : ""}, and to accept or decline it:`,
      link,
      "",
      job.urgency === "emergency" ? "This is an emergency. If you can't take it, please decline so we can try someone else." : `If we don't hear back by ${formatWhen(new Date(d.deadlineAt ?? this.now()), this.tz)}, we'll offer it to someone else.`,
    ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
    return { ok: true, method: "email", subject: `${job.urgency === "emergency" ? "EMERGENCY " : ""}Repair job ${job.ref}: ${job.summary}`.slice(0, 150), text };
  }

  // ---------------------------------------------------------------- 2. answers

  /**
   * A text from a number that may be a maintenance person. Handled when it
   * carries a live reply code from that number, or the number has a job in play.
   */
  async onVendorText(from: string, text: string): Promise<VendorTextResult> {
    const coded = /^\s*(yes|y|si|sí|ok|no|n)[\s,.!:-]+([A-Za-z0-9]{4,8})\s*[.!]*\s*$/i.exec(text);
    let d: MaintenanceDispatchV1 | null = null;
    if (coded) {
      const byCode = await this.opts.store.find({ replyCode: coded[2]!.toUpperCase() });
      if (byCode && byCode.address === from) d = byCode;
    }
    d ??= await this.opts.store.find({ address: from });
    if (!d || d.method !== "sms") return { handled: false };
    const job = this.jobFromDispatch(d);
    const answer = readAnswer(text, coded?.[1]);

    if (d.status === "sent") {
      if (answer === "yes") return { handled: true, reply: await this.accept(d, job) };
      if (answer === "no") {
        await this.decline(d, job);
        return { handled: true, reply: `Thanks for letting us know. Job ${job.ref} will go to someone else.` };
      }
      await this.forwardToOwner(job, d, text);
      return { handled: true, reply: `Thanks, I've passed that to the landlord. Can you take job ${job.ref}? Reply YES ${d.replyCode} or NO ${d.replyCode}.` };
    }
    if (d.status === "accepted") return { handled: true, reply: await this.onTimeText(d, job, text) };
    // Booked: anything more goes to the owner.
    await this.forwardToOwner(job, d, text);
    return { handled: true, reply: `Thanks, I've passed that to the landlord about job ${job.ref}.` };
  }

  private async accept(d: MaintenanceDispatchV1, job: Job): Promise<string> {
    const notice = this.notice(job);
    d = await this.opts.store.update(d, { status: "accepted", event: "accepted", deadlineAt: new Date(this.now().getTime() + REPLY_WAIT_MS[job.urgency]).toISOString() });
    await this.opts.store.update(d, { event: "time_requested", detail: { noticeHours: notice.hours, noticeSource: notice.source } });
    await this.toOwner(job, "maintenance_accepted", `${d.contactName} accepted job ${job.ref} (${job.summary}). I'm arranging the time with them.`);
    return this.askForTime(job, notice, `Thanks ${firstName(d.contactName)}, job ${job.ref} is yours.`);
  }

  private askForTime(job: Job, notice: EntryNotice, lead: string): string {
    if (notice.source === "emergency") {
      return `${lead} It's an emergency, so please go as soon as you can. What time will you get there? Reply with your arrival time.`;
    }
    const earliest = earliestVisit(this.now(), notice);
    return [
      lead,
      `When can you come? The tenant needs ${noticeWords(notice.hours)} notice, so the earliest is ${formatWhen(earliest, this.tz)}.`,
      job.tenantTimes ? `Times that suit the tenant: ${job.tenantTimes}.` : "",
      `Reply with a day and time window, like "Thu 9-11am".`,
    ].filter(Boolean).join(" ");
  }

  private async decline(d: MaintenanceDispatchV1, job: Job): Promise<void> {
    await this.opts.store.update(d, { status: "declined", event: "declined" });
    await this.toOwner(job, "maintenance_declined", `${d.contactName} can't take job ${job.ref}. Trying the next contact.`);
    await this.offerNext(job, await this.opts.store.forRequest(job.requestId));
  }

  // ---------------------------------------------------------------- 3. time

  private async onTimeText(d: MaintenanceDispatchV1, job: Job, text: string): Promise<string> {
    const notice = this.notice(job);
    let p: ProposedTime;
    try {
      p = await readProposedTime(this.opts.llm, this.opts.model, { text, now: this.now(), timeZone: this.tz, notice, tenantTimes: job.tenantTimes });
    } catch {
      p = { kind: "unclear" };
    }
    return this.onProposal(d, job, notice, p, text);
  }

  private async onProposal(d: MaintenanceDispatchV1, job: Job, notice: EntryNotice, p: ProposedTime, text?: string): Promise<string> {
    switch (p.kind) {
      case "window":
        // The tenant's times are what they asked for; a time outside them is
        // only booked when they said someone may go in while they're out.
        if (!p.fitsTenant && job.entryPermission !== "yes" && notice.source !== "emergency") {
          await this.opts.store.update(d, { event: "time_rejected", detail: { reason: "outside_tenant_times" } });
          await this.toOwner(job, "maintenance_time", `${d.contactName} offered ${formatWindow(p.start, p.end, this.tz)} for job ${job.ref}, outside the tenant's times (${job.tenantTimes}). I've asked for another time; reply to me if that one is fine.`);
          return `The tenant needs to be home and asked for ${job.tenantTimes}. Can you do a time within those? Reply with a day and time window.`;
        }
        return this.book(d, job, notice, p.start, p.end);
      case "too_early":
        await this.opts.store.update(d, { event: "time_rejected", detail: { reason: "notice" } });
        return `The lease gives the tenant ${noticeWords(notice.hours)} notice, so the earliest is ${formatWhen(p.earliest, this.tz)}. What time after that works? Reply with a day and time window.`;
      case "cannot_come":
        await this.opts.store.update(d, { status: "cancelled", event: "cancelled", detail: { reason: "contact_cannot_come" } });
        await this.toOwner(job, "maintenance_declined", `${d.contactName} can no longer do job ${job.ref}. Trying the next contact.`);
        await this.offerNext(job, await this.opts.store.forRequest(job.requestId));
        return `No problem, thanks for letting us know. Job ${job.ref} will go to someone else.`;
      case "question":
        if (text) await this.forwardToOwner(job, d, text);
        return `I've passed your question to the landlord. Meanwhile, when can you come for job ${job.ref}? Reply with a day and time window.`;
      case "unclear":
        return `Sorry, I didn't catch a time. When can you come for job ${job.ref}? Reply with a day and time window, like "Thu 9-11am".`;
    }
  }

  private async book(d: MaintenanceDispatchV1, job: Job, notice: EntryNotice, start: Date, end: Date): Promise<string> {
    d = await this.opts.store.update(d, {
      status: "scheduled",
      event: "scheduled",
      visit: { start: start.toISOString(), end: end.toISOString(), noticeHours: notice.hours },
      detail: { noticeHours: notice.hours, noticeSource: notice.source, ...(notice.ruleId ? { ruleId: notice.ruleId } : {}) },
    });
    const who = d.contactName;
    const tenantText = this.tenantNotice(job, who, notice, start, end);
    const sent = await this.opts.sms(job.tenantAddress, tenantText, "transactional");
    d = await this.opts.store.update(d, { event: "tenant_notified", detail: sent.sent ? { sent: true } : { sent: false, reason: (sent.reason ?? "").slice(0, 200) } });
    const when = formatWindow(start, end, this.tz, job.language);
    await this.opts.onVisitBooked?.(job.tenantAddress, job.requestId, { start: start.toISOString(), end: end.toISOString(), who, when }).catch((err) => this.log("visit not saved to the conversation:", err));
    const noticeNote =
      notice.source === "lease"
        ? `${noticeWords(notice.hours)} notice under the lease${notice.clause ? ` (${notice.clause})` : ""}`
        : notice.source === "default"
          ? `${noticeWords(notice.hours)} notice. Your lease rules don't state a notice period, so I used the default; check it suits your local law`
          : "no notice needed for an emergency";
    await this.toOwner(
      job,
      "maintenance_booked",
      `Booked job ${job.ref}: ${who}, ${formatWindow(start, end, this.tz)}. ${sent.sent ? "The tenant has been told" : `The tenant could NOT be texted (${sent.reason ?? "send failed"}), please tell them`} (${noticeNote}).`,
    );
    this.log("dispatch", job.ref, "booked", start.toISOString());
    return `Booked: ${formatWindow(start, end, this.tz)} at ${this.propertyAddress()} (job ${job.ref}). The tenant has been told. Thanks!`;
  }

  /** The tenant's notice of entry, in their language. */
  tenantNotice(job: Pick<Job, "ref" | "summary" | "language">, who: string, notice: EntryNotice, start: Date, end: Date): string {
    const es = job.language === "es";
    const window = formatWindow(start, end, this.tz, job.language);
    if (notice.source === "emergency") {
      return es
        ? `Reparación urgente (ref ${job.ref}): ${who} va de camino y llegará ${window}.`
        : `Emergency repair (ref ${job.ref}): ${who} is on the way and will arrive ${window}.`;
    }
    const basis =
      notice.source === "lease"
        ? es
          ? `Este es tu aviso de entrada según tu contrato${notice.clause ? ` (${notice.clause})` : ""}, que pide ${noticeWordsEs(notice.hours)} de aviso.`
          : `This is your notice of entry under your lease${notice.clause ? ` (${notice.clause})` : ""}, which asks for ${noticeWords(notice.hours)} notice.`
        : es
          ? `Este es tu aviso de entrada, con ${noticeWordsEs(notice.hours)} de antelación.`
          : `This is your notice of entry, ${noticeWords(notice.hours)} ahead.`;
    return es
      ? `Visita de reparación reservada (ref ${job.ref}): ${who} vendrá ${window}. ${basis} Si no te viene bien, responde aquí.`
      : `Repair visit booked (ref ${job.ref}): ${who} will come ${window}. ${basis} If that doesn't work, reply here.`;
  }

  // ---------------------------------------------------------------- job link

  /** The job page's data, or null for an unknown link. */
  async jobView(token: string): Promise<JobView | null> {
    const d = await this.byToken(token);
    if (!d) return null;
    const job = this.jobFromDispatch(d);
    const notice = this.notice(job);
    const earliest = earliestVisit(this.now(), notice);
    const live = d.status === "sent" || d.status === "accepted" || d.status === "scheduled";
    let photos: JobView["photos"] = [];
    if (live && this.opts.photos) {
      const list = await this.opts.photos.list(d.requestId).catch(() => []);
      photos = await Promise.all(
        list.map(async (p) => ({ url: await this.opts.photos!.signedUrl(p.objectKey, 3600), mediaType: p.mediaType })),
      ).catch(() => []);
    }
    return {
      dispatch: d,
      ref: job.ref,
      propertyAddress: live ? this.propertyAddress() : "",
      where: live ? job.where : "",
      entryPermission: live ? job.entryPermission : "",
      pets: live ? job.pets : "",
      tenantTimes: live ? job.tenantTimes : "",
      notice,
      earliestLocal: localInput(earliest, this.tz),
      earliestText: formatWhen(earliest, this.tz),
      visitText: d.visitStart && d.visitEnd ? formatWindow(new Date(d.visitStart), new Date(d.visitEnd), this.tz) : null,
      photos,
    };
  }

  /** A button on the job page. Returns a short message for the page. */
  async onLinkAction(token: string, action: "accept" | "decline" | "time", form: { start?: string; end?: string } = {}): Promise<{ ok: boolean; message: string }> {
    const d = await this.byToken(token);
    if (!d) return { ok: false, message: "This job link isn't valid." };
    const job = this.jobFromDispatch(d);
    if (action === "accept" || action === "decline") {
      if (d.status !== "sent") return { ok: false, message: "This job is no longer open." };
      if (action === "decline") {
        await this.decline(d, job);
        return { ok: true, message: "Thanks for letting us know. The job will go to someone else." };
      }
      const msg = await this.accept(d, job);
      if (d.method === "sms") await this.opts.sms(d.address, msg, "vendor");
      return { ok: true, message: "Thanks, the job is yours. Now pick when you can come." };
    }
    if (d.status !== "accepted") return { ok: false, message: d.status === "scheduled" ? "This visit is already booked." : "Accept the job first." };
    const notice = this.notice(job);
    // The page shows the tenant's times next to the picker; a picked time is taken as fitting them.
    const p = checkWindow(form.start ?? "", form.end ?? "", true, this.now(), this.tz, notice);
    const msg = await this.onProposal(d, job, notice, p);
    return { ok: p.kind === "window", message: msg };
  }

  private async byToken(token: string): Promise<MaintenanceDispatchV1 | null> {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
    return this.opts.store.find({ tokenHash: hashToken(token) });
  }

  // ---------------------------------------------------------------- 4. timer

  /** Run every minute: unanswered offers go to the next contact; accepted jobs with no time are flagged to the owner. */
  async tick(): Promise<void> {
    // Expired approvals are recorded and their attempts cancelled (database sweeper).
    await this.opts.approvals.expire().catch((err: unknown) => this.log("expiry sweep failed:", err));
    // Sends interrupted mid-way and attempts never put to the owner (audit H2).
    await this.sweepStuck().catch((err: unknown) => this.log("stuck dispatch sweep failed:", err));
    // An offer the owner declined or did not approve in time is never a dead end.
    for (const d of await this.opts.store.lapsed().catch(() => [] as MaintenanceDispatchV1[])) {
      try {
        await this.followUpLapsed(d);
      } catch (err) {
        this.log("dispatch follow-up failed for", d.dispatchId, err);
      }
    }
    const now = this.now().getTime();
    for (const d of await this.opts.store.inPlay()) {
      if (!d.deadlineAt || Date.parse(d.deadlineAt) > now) continue;
      const job = this.jobFromDispatch(d);
      try {
        if (d.status === "sent") {
          await this.opts.store.update(d, { status: "timed_out", event: "timed_out" });
          await this.offerNext(job, await this.opts.store.forRequest(d.requestId));
        } else if (d.status === "accepted") {
          await this.opts.store.update(d, { event: "owner_notified", detail: { reason: "no_time_yet" }, deadlineAt: null });
          await this.toOwner(job, "maintenance_time", `${d.contactName} accepted job ${job.ref} but hasn't given a time yet. You may want to call them.`);
        }
      } catch (err) {
        this.log("dispatch tick failed for", job.ref, err);
      }
    }
  }

  /**
   * Runs the follow-up for jobs the owner just declined (or let lapse), now
   * rather than on the next timer, so the owner hears what happens next straight away.
   */
  async followUpDeclined(): Promise<void> {
    for (const d of await this.opts.store.lapsed()) {
      try {
        await this.followUpLapsed(d);
      } catch (err) {
        this.log("dispatch follow-up failed for", d.dispatchId, err);
      }
    }
  }

  /** The owner said no and nobody else is being offered: the tenant hears the owner is handling it. */
  private async ownerHandling(job: Job, declinedName: string, declines: number): Promise<void> {
    const es = job.language === "es";
    const emergency = job.urgency === "emergency";
    const text = es
      ? `Novedad sobre tu reparación (${job.summary}): el propietario se encarga directamente y se pondrá en contacto contigo.${emergency ? " Si alguien está en peligro, llama a emergencias." : ""}`
      : `Update on your repair (${job.summary}): your landlord is handling this one directly and will be in touch.${emergency ? " If anyone is in danger, call the emergency services." : ""}`;
    const sent = await this.opts.sms(job.tenantAddress, text, "transactional").catch((e: unknown) => ({ sent: false, reason: String(e) }));
    if (!sent.sent) this.log("tenant update not sent:", sent.reason);
    const why = declines >= 2 ? "" : " There's nobody else on your list for it.";
    await this.toOwner(
      job,
      "maintenance_owner_handling",
      sent.sent
        ? `OK, job ${job.ref} (${job.summary}) won't go to ${declinedName}.${why} I've told the tenant you're handling it directly and will be in touch.`
        : `OK, job ${job.ref} (${job.summary}) won't go to ${declinedName}.${why} I couldn't text the tenant, so please let them know you're handling it.`,
    );
  }

  /**
   * Audit H2: the database sweeper found sends the runtime stopped in the
   * middle of, and attempts that were never put to the owner. The owner hears
   * about each once; an attempt never put to the owner moves on to the next
   * contact (a new approval request, or the standing rule).
   */
  private async sweepStuck(): Promise<void> {
    const stuck = await this.opts.store.sweepStuck();
    for (const u of stuck.unknownActions) {
      if (!u.dispatch) continue;
      try {
        await this.unknownOutcome(this.jobFromDispatch(u.dispatch), u.dispatch.contactName);
      } catch (err) {
        this.log("unknown-outcome alert failed for", u.dispatch.dispatchId, err);
      }
    }
    for (const d of stuck.orphaned) {
      const job = this.jobFromDispatch(d);
      try {
        this.log("dispatch", job.ref, `attempt ${d.attemptNo} was never put to the owner; moving on`);
        await this.offerNext(job, await this.opts.store.forRequest(d.requestId));
      } catch (err) {
        this.log("orphaned attempt follow-up failed for", job.ref, err);
      }
    }
  }

  /** The send's outcome is unknown: only the owner can say whether the contact got the job. */
  private async unknownOutcome(job: Job, contactName: string): Promise<void> {
    const emergency = job.urgency === "emergency";
    await this.toOwner(
      job,
      "maintenance_send_unknown",
      `${emergency ? "EMERGENCY: " : ""}I couldn't confirm that job ${job.ref} (${urgencyWord(job.urgency)}${job.summary}) reached ${contactName}. Please check with them, then mark it received or not received in Property OS so I can carry on.${emergency ? " If it can't wait, arrange help now." : ""}`,
    );
  }

  /**
   * Declined by the owner: move on to the next contact (a new approval
   * request), or ask the owner to arrange it when nobody is left.
   * Not approved in time: tell the owner it is still unassigned; for urgent
   * and emergency jobs, tell the tenant the landlord is arranging it.
   * The follow-up time is recorded in deadlineAt so it happens once.
   */
  private async followUpLapsed(d: MaintenanceDispatchV1): Promise<void> {
    const job = this.jobFromDispatch(d);
    const declined = d.status === "owner_declined";
    await this.opts.store.update(d, { event: "owner_notified", deadlineAt: this.now().toISOString(), detail: { reason: declined ? "owner_declined_follow_up" : "approval_expired" } });
    if (declined) {
      // One more contact is offered after a NO. A second NO, or nobody else
      // on file, means the owner is handling it: the tenant is told so.
      const tried = await this.opts.store.forRequest(d.requestId);
      const declines = tried.filter((x) => x.status === "owner_declined").length;
      const { next } = tried.length < MAX_ATTEMPTS && declines < 2 ? await this.nextContact(job, tried) : { next: null };
      if (!next) {
        await this.ownerHandling(job, d.contactName, declines);
        return;
      }
      this.log("dispatch", job.ref, `owner declined ${d.contactName}; offering ${next.c.name} instead`);
      await this.offerNext(job, tried);
      return;
    }
    const emergency = job.urgency === "emergency";
    await this.toOwner(
      job,
      "maintenance_unassigned",
      `${emergency ? "EMERGENCY: " : ""}Job ${job.ref} (${urgencyWord(job.urgency)}${job.summary}) was not sent to ${d.contactName}: the approval was not given in time. ${emergency ? "Arrange help now and" : "Approve another contact in Property OS or arrange it yourself, and"} let the tenant know.`,
    );
    if (job.urgency !== "routine") {
      const text = `About your repair (${job.summary}): we haven't confirmed a tradesperson yet. Your landlord has been asked to arrange it.${emergency ? " If anyone is in danger, call the emergency services." : ""}`;
      const sent = await this.opts.sms(job.tenantAddress, text, "transactional");
      if (!sent.sent) this.log("tenant update not sent:", sent.reason);
    }
  }

  // ---------------------------------------------------------------- helpers

  private notice(job: Pick<Job, "urgency" | "urgencySource">): EntryNotice {
    // Zero notice only for an emergency that code or the owner backs (audit H1).
    const urgency = job.urgency === "emergency" && job.urgencySource === "model" ? "urgent" : job.urgency;
    return entryNotice(this.opts.leaseRules, urgency);
  }

  private link(token: string): string | null {
    const base = this.opts.publicBaseUrl?.replace(/\/+$/, "");
    return base ? `${base}/j/${token}` : null;
  }

  private propertyAddress(): string {
    const p = this.opts.property.property;
    // Without a street line, the region alone ("CA") is no address: use the property's name.
    if (!p.addressLine1) return p.label;
    return [p.addressLine1, p.addressLine2, p.locality, p.region, p.postalCode].filter(Boolean).join(", ");
  }

  private async toOwner(job: Job, kind: string, text: string): Promise<void> {
    const r = await this.opts.owner.notify({ kind, caseId: job.requestId, text }).catch((err: unknown) => ({ sent: false as const, reason: String(err) }));
    if (!r.sent) this.log("owner copy not sent:", r.reason);
  }

  /** A maintenance person's text the agent doesn't act on: the owner sees it. */
  private async forwardToOwner(job: Job, d: MaintenanceDispatchV1, text: string): Promise<void> {
    await this.opts.store.update(d, { event: "owner_notified", detail: { reason: "contact_message" } }).catch(() => undefined);
    await this.toOwner(job, "maintenance_message", `${d.contactName} about job ${job.ref}: "${text.slice(0, 300)}"`);
  }

  private jobFromIntake(i: MaintenanceIntake, tenantAddress: string): Job {
    return {
      requestId: i.requestId,
      ref: refOf(i.requestId),
      summary: contractorSummary(i.summary),
      category: i.category,
      urgency: i.urgency,
      urgencySource: urgencySourceOf(i),
      language: i.language,
      tenantAddress,
      where: this.where(i.spaceIds, i.assetIds, i.locationText),
      entryPermission: i.entryPermission,
      pets: i.pets,
      tenantTimes: i.preferredTimes,
      photoCount: i.photoRefs.length,
    };
  }

  private jobFromDispatch(d: MaintenanceDispatchV1): Job {
    const r = d.request;
    const det = r.details as Record<string, unknown>;
    const s = (k: string) => (typeof det[k] === "string" ? (det[k] as string) : "");
    return {
      requestId: d.requestId,
      ref: refOf(d.requestId),
      summary: contractorSummary(r.summary),
      category: r.category as Category,
      urgency: r.urgency,
      urgencySource: r.urgencySource ?? urgencySourceOf({ urgency: r.urgency, signals: Array.isArray(det.signals) ? (det.signals as unknown[]).filter((x): x is string => typeof x === "string") : [] }),
      language: r.language,
      tenantAddress: r.tenantAddress,
      where: this.where(r.spaceIds, r.assetIds, s("locationText")),
      entryPermission: s("entryPermission"),
      pets: s("pets"),
      tenantTimes: s("preferredTimes"),
      photoCount: Array.isArray(det.photoRefs) ? det.photoRefs.length : 0,
    };
  }

  private where(spaceIds: string[], assetIds: string[], text: string): string {
    const places = placesOf(this.opts.property);
    const labels = [...spaceIds, ...assetIds].map((id) => places.find((p) => p.id === id)?.label).filter(Boolean);
    return labels.length ? labels.join(", ") : text;
  }
}

// ------------------------------------------------------------------ small helpers

/** YES or NO from a maintenance person's text; null for anything else (it goes to the owner). */
export function readAnswer(text: string, codedWord?: string): "yes" | "no" | null {
  if (codedWord) return /^(no|n)$/i.test(codedWord) ? "no" : "yes";
  if (/^\s*(no|nope|n|no thanks|no thank you|can'?t|cannot|sorry,? (i )?can'?t)\s*[.!]*\s*$/i.test(text)) return "no";
  if (/^\s*(yes|yep|yeah|y|ok|okay|sure|si|sí)\b/i.test(text) && !/\b(can'?t|cannot|not)\b/i.test(text)) return "yes";
  return null;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function replyCode(): string {
  let s = "";
  for (let i = 0; i < 4; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

/** Same short ref the tenant was given (shortRef in intake.ts). */
function refOf(requestId: string): string {
  return requestId.replace(/-/g, "").slice(0, 6).toUpperCase();
}

/** Longest model-written summary a maintenance person sees (audit M13). */
export const CONTRACTOR_SUMMARY_MAX = 200;

/**
 * The model's summary is shaped by the tenant's words and, under the standing
 * rule, no person reads it before it goes out (audit M13): contact and payment
 * details and links are removed, and it is cut short.
 */
export function contractorSummary(summary: string): string {
  const noLinks = summary.replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[link removed]").replace(/\s+/g, " ").trim();
  const m = minimize(noLinks, CONTRACTOR_SUMMARY_MAX);
  return m.truncated ? `${m.text.replace(/\s+\S*$/, "")}...` : m.text;
}

function urgencyWord(u: Urgency): string {
  return u === "emergency" ? "EMERGENCY: " : u === "urgent" ? "Urgent: " : "";
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

export function noticeWords(hours: number): string {
  if (hours % 24 === 0 && hours >= 48) return `${hours / 24} days'`;
  return `${hours} hours'`;
}

function noticeWordsEs(hours: number): string {
  if (hours % 24 === 0 && hours >= 48) return `${hours / 24} días`;
  return `${hours} horas`;
}

/** "2026-12-05T09:00" in the property's zone, for a datetime-local input. */
function localInput(at: Date, timeZone: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
