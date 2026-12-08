import type { MediaRef } from "../integrations/channels/types.js";
import type { MaintenanceProposalV1 } from "../integrations/contracts/maintenance-proposal.js";
import { generalAgent, leaseAgent, maintenanceAgent, type AgentDeps, type AgentReply, type Turn } from "./agents.js";
import { direct, type Direction, type SubAgent } from "./director.js";
import { InMemoryLegalCaseStore, type LegalCaseStore } from "./legal/case-store.js";
import { LegalAgent } from "./legal/legal-agent.js";
import { NO_OWNER_NOTIFIER, type OwnerNotifier } from "./owner-notifier.js";
import type { HandoffInput } from "./owner/store.js";
import { landlordFollowUpReason, LANDLORD_FOLLOW_UP_PREFIX } from "../integrations/contracts/landlord-follow-up.js";
import type { LeaseRulesV1 } from "../integrations/contracts/lease-rules.js";
import type { LeaseSection } from "../integrations/contracts/lease-sections.js";
import type { Evidence, LlmClient } from "./llm.js";
import { buildProposal, raise, type MaintenanceIntake } from "./maintenance/intake.js";
import { downloadPhotos, visionImages, type DownloadedPhoto, type MediaFetcher, type PhotoStore } from "./maintenance/photos.js";
import type { VisitBooked } from "./maintenance/dispatch.js";
import { consentOfferFor, isYes, OFFER_TTL_MS, offerQuestion, requestedReply, type ConsentOffer, type PaperworkDesk } from "./paperwork/index.js";
import type { PropertyContextV1 } from "./property-context.js";
import { TenantCaseDesk, type CaseRefs, type CaseState, type TenantCaseStore } from "./tenant-cases/index.js";
import { SafetyDesk, crisisLineFor, ownerNotifierSink, emergencyNumberFor, hazardSignals, looksSpanish, type Incident, type SafetyAlertSink, type SafetyContacts, type SafetyIncidentStore, type SafetyPolicy } from "./safety/index.js";

/**
 * Replies for the SMS test line:
 *
 *   1. Hazard screen (code), or an open safety incident -> safety desk, no model call
 *   2. Director (small model)     -> picks one sub-agent; never replies itself
 *   3. Open legal case            -> stays with the legal agent until the owner closes it
 *   4. Sub-agent                  -> safety or legal (fixed replies in code, no model),
 *                                    or maintenance, lease or general (agent model)
 *
 * The property comes from Property context v1 (M1). This stands in for the
 * shared inbound pipeline and the Intake agent until they are built.
 */

export type Responder = SubAgent | "move_out" | "renewal";

export interface TestLineResponderOptions {
  /** Model for the sub-agents. */
  model: string;
  /** Model for the director; small and cheap. */
  directorModel: string;
  property: PropertyContextV1;
  /** Lease rules (leaseRulesV1) for this property; must carry the property's id. */
  leaseRules?: LeaseRulesV1;
  /** The live lease's topic-tagged sections (from the web upload's extraction). */
  leaseSections?: LeaseSection[];
  llm?: LlmClient;
  /** Safety desk settings for this property. Without contacts, alerts are only recorded. */
  safety?: { contacts?: SafetyContacts; policy?: Partial<SafetyPolicy>; sink?: SafetyAlertSink; store?: SafetyIncidentStore; now?: () => Date; log?: (...parts: unknown[]) => void };
  /** Where legal and accommodation cases are recorded. Defaults to memory only. */
  legalCases?: LegalCaseStore;
  /** How the owner is alerted. Defaults to none (tenants are then told only that a person will contact them). */
  ownerNotifier?: OwnerNotifier;
  /**
   * Where "the landlord will follow up" items are saved for the owner's Inbox
   * (review flags in Supabase). Without it, tenants are never told their
   * message was passed on unless the owner text actually went out.
   */
  followUps?: LandlordFollowUpStore;
  /**
   * The owner's inbox (plan 08, owner/desk.ts): saves a typed item and texts
   * the owner. When given, every hand-off goes here first; the follow-up
   * store and notifier are the fallback if the item could not be saved.
   */
  ownerHandoffs?: OwnerHandoffs;
  /** Where complaints, move-outs and renewal requests are recorded (plans 10-12). Without it they are still handed to the owner. */
  tenantCases?: TenantCaseStore;
  /** Where each conversation's working state is kept. Defaults to memory only (tests). */
  conversations?: ConversationStore;
  /** Where maintenance requests and their proposals are recorded. Defaults to none (tests). */
  maintenanceRecords?: MaintenanceRecordStore;
  /** Downloads photos tenants text in, so the maintenance agent can see them. */
  mediaFetcher?: MediaFetcher;
  /** Where those photos are kept, once the request is recorded. */
  photoStore?: PhotoStore;
  /**
   * Records requests that need the landlord's OK (pets, sublets, long-stay
   * guests, alterations) and prepares their forms for the owner to approve.
   * Without it, the tenant's "yes" goes back through the director.
   */
  paperwork?: Pick<PaperworkDesk, "request">;
  /** Sends a newly logged request to a maintenance person (maintenance/dispatch.ts). */
  dispatcher?: { onLogged(intake: MaintenanceIntake, tenantAddress: string): Promise<void> };
  /** Problems that must not stop a reply (photo download, dispatch). */
  log?: (...parts: unknown[]) => void;
  now?: () => Date;
}

export interface ResponderResult {
  text: string;
  responder: Responder;
  direction?: Direction;
  safetySignals: string[];
  proposal?: MaintenanceProposalV1;
  /** Safety only: the incident this text opened or joined. */
  incident?: Incident;
  intake?: Record<string, unknown>;
  /** The maintenance request in this conversation, if any. */
  maintenance?: MaintenanceIntake;
  evidence?: Evidence[];
  ruleIds?: string[];
  /** The landlord must act or answer (general agent); the test line logs it. */
  needsLandlord?: boolean;
  landlordNote?: string;
  /** The legal case this text was added to. */
  legalCaseId?: string;
  /** The landlord's-OK request this text opened or joined (paperwork). */
  consentRequestId?: string;
  /** For needsLandlord replies: whether the follow-up was saved for the owner and whether the owner was texted. */
  handOff?: { saved: boolean; notified: boolean; itemId?: string; kind?: string };
}

/** The owner desk's hand-off (OwnerDesk.handoff). */
export interface OwnerHandoffs {
  handoff(input: HandoffInput): Promise<{ saved: boolean; sent: boolean; itemId?: string }>;
}

/** Records hand-offs in memory (unit tests only; the runtime uses the owner desk). */
export class RecordingOwnerHandoffs implements OwnerHandoffs {
  readonly items: HandoffInput[] = [];
  constructor(private readonly result: { saved: boolean; sent: boolean } = { saved: true, sent: true }) {}
  async handoff(input: HandoffInput) {
    this.items.push(input);
    return { ...this.result, ...(this.result.saved ? { itemId: `item-${this.items.length}` } : {}) };
  }
}

/** Saves a landlord follow-up where the owner will see it. Throws when it was not saved. */
export interface LandlordFollowUpStore {
  record(contact: string, reason: string): Promise<void>;
}

/** Records follow-ups in memory (unit tests only; the runtime uses review flags in Supabase). */
export class RecordingFollowUpStore implements LandlordFollowUpStore {
  readonly items: { contact: string; reason: string }[] = [];
  async record(contact: string, reason: string) {
    this.items.push({ contact, reason });
  }
}

export interface Session {
  turns: Turn[];
  lastResponder?: Responder;
  /** A maintenance request still collecting details. */
  repairOpen?: boolean;
  /** The maintenance request in this conversation (collecting or logged). */
  maintenance?: MaintenanceIntake;
  /** An open legal or accommodation case: later texts go to it until the owner closes it. */
  legalCaseId?: string;
  /** A complaint, move-out or renewal request still collecting details. */
  tenantCase?: CaseState;
  /** The complaint, move-out and renewal records this number opened. */
  cases?: CaseRefs;
  /** The lease agent offered to ask the landlord; a "yes" sends the request. */
  consentOffer?: ConsentOffer;
}

/**
 * Keeps each conversation's Session between texts. The Supabase store saves
 * it with the version it was loaded at, so two texts can't overwrite each
 * other; the responder also handles one text per sender at a time.
 */
export interface ConversationStore {
  load(contact: string): Promise<{ session: Session; ref: ConversationRef }>;
  /** Returns the ref to use for the next save. */
  save(contact: string, session: Session, ref: ConversationRef): Promise<ConversationRef>;
}

export interface ConversationRef {
  conversationId?: string;
  version?: number;
}

export class InMemoryConversationStore implements ConversationStore {
  readonly sessions = new Map<string, Session>();
  async load(contact: string) {
    const session = this.sessions.get(contact) ?? { turns: [] };
    return { session, ref: {} };
  }
  async save(contact: string, session: Session, ref: ConversationRef) {
    this.sessions.set(contact, session);
    return ref;
  }
}

/** The queryable record of maintenance requests (the session holds the working copy). */
export interface MaintenanceRecordStore {
  save(contact: string, intake: MaintenanceIntake, conversationId?: string): Promise<void>;
  recordProposal(intake: MaintenanceIntake, proposal: MaintenanceProposalV1): Promise<void>;
}

/** The tenant says the booked visit time doesn't work. */
const CANT_DO_VISIT = /\b(can'?t|cannot|won'?t be|not be (home|in|there)|doesn'?t work|does not work|reschedule|another (time|day)|different (time|day)|no puedo|no estar[ée]|cambiar (la )?(hora|cita|fecha)|otro d[ií]a|otra hora)\b/i;

/** Hazard signals about a person, not the property: never copied onto a repair. */
const PERSONAL_SIGNALS = /self_harm|violence/;

/** A request still collecting details is dropped after this long without a text. */
const INTAKE_IDLE_MS = 24 * 60 * 60 * 1000;
/** Follow-ups ("any update?") stay with a logged request for this long. */
const LOGGED_FOLLOW_UP_MS = 14 * 24 * 60 * 60 * 1000;

export class TestLineResponder {
  private readonly llm: LlmClient;
  private readonly conversations: ConversationStore;
  /** One text per sender at a time, so a conversation's state is never saved out of order. */
  private readonly queues = new Map<string, Promise<unknown>>();
  readonly safety: SafetyDesk;
  private readonly emergencyNumber: string;
  /** The legal sub-agent; call legal.tick() on a timer for owner reminders. */
  readonly legal: LegalAgent;
  /** Complaints, move-outs and renewal requests (plans 10-12). */
  private readonly cases: TenantCaseDesk;

  constructor(private readonly opts: TestLineResponderOptions) {
    // Phase 2: no implicit paid client. Callers pass a governed LlmClient
    // (governedLlm) or a fake; without one, any model call fails clearly.
    this.llm = opts.llm ?? {
      complete: async () => {
        throw new Error("No model client: pass a governed LlmClient (src/intelligence/governed-llm.ts) or a fake.");
      },
    };
    this.conversations = opts.conversations ?? new InMemoryConversationStore();
    const n = emergencyNumberFor(opts.property.property.jurisdictionCode);
    if (!n) {
      throw new Error(`No emergency number for jurisdiction ${opts.property.property.jurisdictionCode}; refusing to start`);
    }
    this.emergencyNumber = n;
    const p = opts.property.property;
    this.safety = new SafetyDesk({
      numbers: { emergency: n, crisis: crisisLineFor(p.jurisdictionCode) },
      propertyLabel: p.label,
      ...opts.safety,
      // Safety alerts go through the owner notifier unless a sink is given.
      ...(opts.ownerNotifier && !opts.safety?.sink ? { sink: ownerNotifierSink(opts.ownerNotifier) } : {}),
    });
    this.legal = new LegalAgent({
      store: opts.legalCases ?? new InMemoryLegalCaseStore(),
      notifier: opts.ownerNotifier ?? NO_OWNER_NOTIFIER,
      propertyId: opts.property.property.id,
      propertyLabel: opts.property.property.label,
      timezone: opts.property.property.timezone,
      ...(opts.now ? { now: opts.now } : {}),
    });
    if (opts.leaseRules && opts.leaseRules.propertyId !== opts.property.property.id) {
      throw new Error("Lease rules belong to a different property; refusing to start");
    }
    this.cases = new TenantCaseDesk({
      llm: this.llm,
      model: opts.directorModel,
      timezone: p.timezone,
      monthFirst: p.countryCode === "US",
      ...(opts.leaseRules ? { leaseRules: opts.leaseRules } : {}),
      ...(opts.tenantCases ? { store: opts.tenantCases } : {}),
      ...(opts.log ? { log: opts.log } : {}),
      ...(opts.now ? { now: opts.now } : {}),
    });
  }

  async respond(from: string, text: string, media: MediaRef[] = []): Promise<ResponderResult> {
    const prior = this.queues.get(from) ?? Promise.resolve();
    const run = prior.catch(() => undefined).then(() => this.respondNow(from, text, media));
    this.queues.set(from, run);
    try {
      return await run;
    } finally {
      if (this.queues.get(from) === run) this.queues.delete(from);
    }
  }

  private async respondNow(from: string, text: string, media: MediaRef[]): Promise<ResponderResult> {
    const log = this.opts.log ?? (() => undefined);
    // Photos are downloaded as soon as the text arrives (provider links expire).
    let photos: DownloadedPhoto[] = [];
    if (this.opts.mediaFetcher && media.some((m) => m.contentType.startsWith("image/"))) {
      const got = await downloadPhotos(media, this.opts.mediaFetcher);
      photos = got.photos;
      if (got.failures.length) log("photo download:", got.failures.join("; "));
    }
    const { session, ref } = await this.conversations.load(from);
    const before = JSON.stringify(session.maintenance ?? null);
    const loggedBefore = session.maintenance?.status === "logged" ? session.maintenance.requestId : null;
    const result = await this.respondWith(session, from, text, media, photos, ref);
    await this.conversations.save(from, session, ref);
    const records = this.opts.maintenanceRecords;
    const m = session.maintenance;
    if (records && m) {
      if (JSON.stringify(m) !== before) await records.save(from, m, ref.conversationId);
      if (result.proposal) await records.recordProposal(m, result.proposal);
      // The request row exists now, so its photos can be stored against it.
      for (const p of photos.filter((x) => m.photoRefs.includes(x.evidenceRef))) {
        await this.opts.photoStore?.save(m.requestId, p).catch((err: unknown) => log("photo not stored:", err));
      }
    }
    if (m?.status === "logged" && m.requestId !== loggedBefore && this.opts.dispatcher) {
      await this.opts.dispatcher.onLogged(m, from).catch((err: unknown) => log("dispatch failed:", err));
    }
    return result;
  }

  /**
   * The maintenance person and the agent agreed a time: the tenant's
   * conversation keeps it, so "when are they coming?" gets the answer.
   */
  async noteVisit(contact: string, requestId: string, visit: VisitBooked): Promise<void> {
    const prior = this.queues.get(contact) ?? Promise.resolve();
    const run = prior.catch(() => undefined).then(async () => {
      const { session, ref } = await this.conversations.load(contact);
      if (session.maintenance?.requestId !== requestId) return;
      session.maintenance = { ...session.maintenance, visit, updatedAt: new Date().toISOString() };
      await this.conversations.save(contact, session, ref);
      await this.opts.maintenanceRecords?.save(contact, session.maintenance, ref.conversationId);
    });
    this.queues.set(contact, run);
    try {
      await run;
    } finally {
      if (this.queues.get(contact) === run) this.queues.delete(contact);
    }
  }

  private async respondWith(session: Session, from: string, text: string, media: MediaRef[], downloaded: DownloadedPhoto[] = [], ref: ConversationRef = {}): Promise<ResponderResult> {
    const conversationId = ref.conversationId;
    this.expireMaintenance(session);
    // A photo is part of the message the agents see.
    const photos = media.filter((m) => m.contentType.startsWith("image/")).length;
    const content = photos ? `${text}${text ? "\n" : ""}[Tenant sent ${photos} photo${photos > 1 ? "s" : ""}]` : text;

    // 1. Code hazard screen first, and an open incident keeps follow-ups with
    //    the safety desk. Neither reaches a model.
    const signals = hazardSignals(text);
    if (signals.length > 0 || (await this.safety.openIncident(from))) {
      const flagged = signals.length ? this.flagHazardOnRepair(session, signals) : {};
      return this.safetyReply(session, from, text, content, signals, flagged);
    }

    // The tenant answers the lease agent's offer to ask the landlord: a "yes"
    // records the request in code (no model), anything else lets it lapse.
    const offer = session.consentOffer;
    delete session.consentOffer;
    const now = this.opts.now?.() ?? new Date();
    if (offer && this.opts.paperwork && !session.legalCaseId && now.getTime() - Date.parse(offer.at) < OFFER_TTL_MS && isYes(text)) {
      try {
        const outcome = await this.opts.paperwork.request(from, offer.requestType, offer.question, offer.language, conversationId);
        return { ...this.finish(session, content, { text: requestedReply(offer.requestType, offer.language, outcome) }, "lease", []), consentRequestId: outcome.requestId };
      } catch (err) {
        (this.opts.log ?? (() => undefined))("consent request failed:", err);
        return {
          ...this.finish(session, content, { text: offer.language === "es" ? "Perdona, no he podido enviarlo ahora. El propietario se pondrá en contacto contigo." : "Sorry, I couldn't send that just now. The landlord will follow up with you." , needsLandlord: true, landlordNote: `Tenant asked for the landlord's OK (${offer.requestType}); the request could not be recorded` }, "lease", []),
        };
      }
    }

    // A notice the owner texted in the last 3 days (plan 9) is context for
    // this message only; questions it doesn't answer go back to the owner.
    const notice = (await this.opts.tenantCases?.recentNotice?.(from).catch(() => null)) ?? null;
    const asked = notice ? `${content}\n[Context, not from the tenant: the landlord texted them this notice recently: "${notice.text.slice(0, 640)}"]` : content;

    // 2. Director picks the sub-agent.
    const direction = await direct(this.llm, this.opts.directorModel, asked, session.turns);
    let agent: SubAgent = direction.agent;

    // 3. Safety first, even inside an open legal case.
    if (agent === "safety") {
      return { ...(await this.safetyReply(session, from, text, content, [`director_${direction.hazard}`])), direction };
    }

    // 4. An open legal case keeps the conversation with the owner; legal is a fixed reply, no model.
    if (session.legalCaseId && !(await this.legal.openCase(session.legalCaseId))) delete session.legalCaseId;
    if (agent === "legal" || session.legalCaseId) {
      const turn = await this.legal.handle(from, text, session.legalCaseId);
      session.legalCaseId = turn.caseId;
      return { ...this.finish(session, text, { text: turn.text }, "legal", []), direction, legalCaseId: turn.caseId };
    }

    // An open repair keeps short follow-ups with maintenance, and a photo goes
    // to the repair it belongs to.
    if (session.lastResponder === "maintenance" && session.repairOpen && agent === "general") agent = "maintenance";
    if (photos && session.maintenance && agent === "general") agent = "maintenance";

    // 5. Complaints, move-outs and renewal requests (plans 10-12): code flows,
    //    and a complaint that turns out to be about danger goes to the safety desk.
    const caseTurn = await this.cases.handle(session, from, text, [...session.turns, { role: "user", content }], agent, ref.conversationId);
    if (caseTurn?.unsafe) return { ...(await this.safetyReply(session, from, text, content, ["director_other_danger"])), direction };
    if (caseTurn) {
      let caseReply = caseTurn.reply;
      let caseHandOff: ResponderResult["handOff"];
      if (caseReply.needsLandlord) ({ reply: caseReply, handOff: caseHandOff } = await this.handOff(from, text, caseReply, caseTurn.responder, ref));
      return { ...this.finish(session, content, caseReply, caseTurn.responder, []), direction, ...(caseHandOff ? { handOff: caseHandOff } : {}) };
    }
    // A complaint the case desk could not take (it always takes them) falls back to general.
    if (agent === "complaint") agent = "general";

    const deps: AgentDeps = {
      llm: this.llm,
      model: this.opts.model,
      property: this.opts.property,
      ...(this.opts.leaseRules ? { leaseRules: this.opts.leaseRules } : {}),
      ...(this.opts.leaseSections ? { leaseSections: this.opts.leaseSections } : {}),
    };
    const turns: Turn[] = [...session.turns, { role: "user", content: asked }];
    const visit = session.maintenance?.visit;
    if (agent === "maintenance" && visit && Date.parse(visit.end) > Date.now() && CANT_DO_VISIT.test(text)) {
      return { ...this.finish(session, content, { text: await this.visitClash(session.maintenance!, text) }, "maintenance", []), direction };
    }
    let reply: AgentReply;
    try {
      reply =
        agent === "maintenance"
          ? await maintenanceAgent(deps, turns, {
              ...(session.maintenance ? { intake: session.maintenance } : {}),
              media,
              ...(downloaded.length ? { images: visionImages(downloaded) } : {}),
            })
          : agent === "lease"
            ? await leaseAgent(deps, turns, direction.leaseTopic)
            : await generalAgent(deps, turns, this.emergencyNumber);
    } catch (err) {
      // Model down, timed out or over budget (audit H4): the tenant still gets
      // the emergency number, in their language, and the landlord is flagged.
      reply = {
        text: looksSpanish(text)
          ? `Gracias, he recibido tu mensaje. Ahora mismo tengo problemas para responder. Si alguien está en peligro, llama al ${this.emergencyNumber}. El propietario te contestará.`
          : `Thanks, got your message. I'm having trouble replying right now. If anyone is in danger, call ${this.emergencyNumber}. The landlord will follow up.`,
        needsLandlord: true,
        landlordNote: `Assistant could not reply (${err instanceof Error ? err.name : "error"}); please answer the tenant`,
      };
    }
    if (reply.maintenance) session.maintenance = reply.maintenance;
    if (notice && reply.needsLandlord && !reply.handoff && agent !== "maintenance") {
      reply = { ...reply, handoff: { kind: "notice_reply", summary: `Reply to your notice: ${reply.landlordNote ?? ""} They wrote: "${text.slice(0, 300)}"`.slice(0, 600) } };
    }
    let handOff: ResponderResult["handOff"];
    if (reply.needsLandlord) ({ reply, handOff } = await this.handOff(from, text, reply, agent, ref));
    // A lease answer resting on a "needs the landlord's consent" rule offers to ask.
    if (agent === "lease" && this.opts.paperwork) {
      const next = consentOfferFor(this.opts.leaseRules, direction.leaseTopic, reply.ruleIds, text, now);
      if (next) {
        session.consentOffer = next;
        if (!/\?\s*$/.test(reply.text)) reply = { ...reply, text: `${reply.text.trim()} ${offerQuestion(next.language)}` };
      }
    }
    return { ...this.finish(session, content, reply, agent, []), direction, ...(handOff ? { handOff } : {}) };
  }

  /**
   * The tenant was told (or is about to be told) that the landlord will get
   * back to them (audit H3, plan 08). The owner's inbox item is saved and the
   * owner texted; without the owner desk (or if it could not save), the
   * follow-up store and notifier are used. If nothing worked, the tenant is
   * told plainly to contact the landlord.
   */
  private async handOff(
    from: string,
    text: string,
    reply: AgentReply,
    agent: Responder = "general",
    ref: ConversationRef = {},
  ): Promise<{ reply: AgentReply; handOff: NonNullable<ResponderResult["handOff"]> }> {
    const log = this.opts.log ?? (() => undefined);
    const reason = landlordFollowUpReason(reply.landlordNote ?? "", text);
    const note = reason.slice(LANDLORD_FOLLOW_UP_PREFIX.length).trim();
    let saved = false;
    let notified = false;
    let itemId: string | undefined;
    const t = reply.handoff ?? {};
    const kind = t.kind ?? (agent === "lease" ? "lease_question" : "general");
    if (this.opts.ownerHandoffs) {
      const r = await this.opts.ownerHandoffs
        .handoff({
          kind,
          summary: (t.summary ?? note).slice(0, 600) || "A tenant is waiting for your reply.",
          ...(t.urgency ? { urgency: t.urgency } : {}),
          tenantPromise: reply.text.slice(0, 600),
          contactAddress: from,
          ...(ref.conversationId ? { conversationId: ref.conversationId } : {}),
          ...(t.subjectKind && t.subjectId ? { subjectKind: t.subjectKind, subjectId: t.subjectId } : {}),
          ...(t.tenancyId ? { tenancyId: t.tenancyId } : {}),
        })
        .catch((err: unknown) => {
          log("owner hand-off failed:", err instanceof Error ? err.name : "error");
          return { saved: false, sent: false, itemId: undefined };
        });
      saved = r.saved;
      notified = r.sent;
      itemId = r.itemId;
    }
    if (!saved) {
      if (this.opts.followUps) {
        try {
          await this.opts.followUps.record(from, reason);
          saved = true;
        } catch (err) {
          log("landlord follow-up not saved:", err instanceof Error ? err.name : "error");
        }
      }
      if (!notified) {
        const label = this.opts.property.property.label;
        const r = await (this.opts.ownerNotifier ?? NO_OWNER_NOTIFIER)
          .notify({ kind: "landlord_follow_up", caseId: "follow-up", text: `${label}: a tenant is waiting for your reply. ${note}` })
          .catch(() => ({ sent: false as const, reason: "notify failed" }));
        notified = r.sent;
      }
    }
    const handOff = { saved, notified, kind, ...(itemId ? { itemId } : {}) };
    if (saved || notified) return { reply, handOff };
    const es = looksSpanish(text);
    return {
      reply: {
        ...reply,
        text: es
          ? `Gracias, he recibido tu mensaje, pero ahora mismo no puedo pasárselo al propietario. Por favor, contacta con él directamente. Si alguien está en peligro, llama al ${this.emergencyNumber}.`
          : `Thanks, got your message, but I can't pass it on to the landlord right now. Please contact them directly. If anyone is in danger, call ${this.emergencyNumber}.`,
      },
      handOff,
    };
  }

  /** The tenant can't do the booked visit: the owner sorts out a new time (the agent doesn't re-book on its own). */
  private async visitClash(m: MaintenanceIntake, text: string): Promise<string> {
    const ref = m.requestId.replace(/-/g, "").slice(0, 6).toUpperCase();
    const r = await (this.opts.ownerNotifier ?? NO_OWNER_NOTIFIER)
      .notify({ kind: "maintenance_visit_clash", caseId: m.requestId, text: `Tenant can't do the booked visit for job ${ref} (${m.visit?.when ?? ""}): "${text.slice(0, 300)}". Please agree a new time with them and the maintenance person.` })
      .catch(() => ({ sent: false as const, reason: "notify failed" }));
    const es = m.language === "es";
    if (!r.sent) {
      return es
        ? `Gracias. El propietario se pondrá en contacto contigo para cambiar la hora (ref ${ref}).`
        : `Thanks. The landlord will be in touch to change the time (ref ${ref}).`;
    }
    return es
      ? `Gracias, he avisado al propietario de que esa hora no te viene bien (ref ${ref}). Acordará una nueva contigo.`
      : `Thanks, I've told the landlord that time doesn't work for you (ref ${ref}). They'll arrange a new one with you.`;
  }

  /** Drop a stale request that never finished collecting, or a logged one long past follow-ups. */
  private expireMaintenance(session: Session) {
    const m = session.maintenance;
    if (!m) return;
    const idle = Date.now() - Date.parse(m.updatedAt);
    if ((m.status === "collecting" && idle > INTAKE_IDLE_MS) || idle > LOGGED_FOLLOW_UP_MS) delete session.maintenance;
  }

  /**
   * The hazard screen fired while a repair is open: the safety reply goes out
   * unchanged, and the repair is marked emergency with the screen's signals.
   * A logged repair gets a revised proposal.
   */
  private flagHazardOnRepair(session: Session, signals: string[]): Pick<AgentReply, "proposal"> {
    // Only hazards to the property go on a work order; personal crises never do.
    const propertySignals = signals.filter((s) => !PERSONAL_SIGNALS.test(s));
    if (!session.maintenance || !propertySignals.length) return {};
    let m = raise(session.maintenance, "emergency", propertySignals);
    m = { ...m, updatedAt: new Date().toISOString() };
    if (m.status === "logged" && (m.urgency !== session.maintenance.urgency || m.signals.length !== session.maintenance.signals.length)) {
      m = { ...m, version: m.version + 1 };
      session.maintenance = m;
      const proposal = buildProposal(m, this.opts.property);
      return proposal ? { proposal } : {};
    }
    session.maintenance = m;
    return {};
  }

  private async safetyReply(
    session: Session,
    from: string,
    text: string,
    content: string,
    signals: string[],
    extra: Pick<AgentReply, "proposal"> = {},
  ): Promise<ResponderResult> {
    const r = await this.safety.handle(from, text, signals);
    return { ...this.finish(session, content, { text: r.text, ...extra }, "safety", signals.length > 0 ? signals : r.incident.signals), incident: r.incident };
  }

  private finish(session: Session, text: string, reply: AgentReply, responder: Responder, signals: string[]): ResponderResult {
    session.turns.push({ role: "user", content: text }, { role: "assistant", content: reply.text });
    while (session.turns.length > 12) session.turns.splice(0, 2);
    session.lastResponder = responder;
    session.repairOpen = session.maintenance?.status === "collecting";
    return {
      text: reply.text,
      responder,
      safetySignals: signals,
      ...(reply.proposal ? { proposal: reply.proposal } : {}),
      ...(reply.intake ? { intake: reply.intake } : {}),
      ...(session.maintenance && (responder === "maintenance" || responder === "safety" || reply.proposal) ? { maintenance: session.maintenance } : {}),
      ...(reply.evidence ? { evidence: reply.evidence } : {}),
      ...(reply.ruleIds ? { ruleIds: reply.ruleIds } : {}),
      ...(reply.needsLandlord ? { needsLandlord: true, landlordNote: reply.landlordNote ?? "" } : {}),
    };
  }
}
