import type { LeaseRulesV1 } from "../../integrations/contracts/lease-rules.js";
import type { AgentReply, Turn } from "../agents.js";
import type { LlmClient } from "../llm.js";
import { looksSpanish } from "../safety/index.js";
import { complaintClosing, complaintStatusText, complaintStep, complaintSummary, type ComplaintDraft } from "./complaints.js";
import { earliestMoveOut, formatDay, moveOutNotice, parseDay, todayIn, type Day } from "./dates.js";
import { cancelIntent, moveOutIntent, renewalIntent, rentQuestion, termWanted, updateQuestion } from "./intents.js";
import type { TenantCaseStore } from "./store.js";

/**
 * Complaints, move-outs and renewal requests in the SMS agent (plans 10-12).
 *
 * Move-outs and renewals are code flows (no model): code spots them, asks at
 * most one or two short questions, works out dates, opens the record and
 * hands it to the owner. Complaints use one small model call per turn to read
 * the details; code decides when they are complete and writes the closing.
 *
 * The agent never accepts a tenant's notice, quotes rent, says whether the
 * owner will renew, negotiates, or promises action against anyone.
 */

export type CaseKind = "complaint" | "move_out" | "renewal";
export type Lang = "en" | "es";

/** A case still collecting details, kept in the conversation. */
export type CaseState =
  | { kind: "complaint"; draft: ComplaintDraft; lang: Lang }
  | { kind: "move_out"; id?: string; asks: number; lang: Lang; updatedAt: string }
  | { kind: "renewal"; id?: string; lang: Lang; updatedAt: string };

/** The cases this number opened, for "any update?" and "never mind". */
export interface CaseRefs {
  complaint?: string;
  moveOut?: string;
  renewal?: string;
  last?: CaseKind;
}

export interface CaseSession {
  tenantCase?: CaseState;
  cases?: CaseRefs;
}

export interface CaseTurn {
  reply: AgentReply;
  responder: CaseKind;
  /** The complaint turned out to be about danger: the safety desk answers instead. */
  unsafe?: boolean;
}

export interface TenantCaseDeskOptions {
  llm: LlmClient;
  /** Small model for reading complaint details (the director's model). */
  model: string;
  timezone: string;
  /** US-style dates (3/4 = March 4). */
  monthFirst?: boolean;
  leaseRules?: LeaseRulesV1;
  store?: TenantCaseStore;
  log?: (...parts: unknown[]) => void;
  now?: () => Date;
}

/** A case that collected nothing for this long is dropped. */
export const CASE_IDLE_MS = 48 * 3600 * 1000;
export const MAX_DATE_ASKS = 2;

export class TenantCaseDesk {
  constructor(private readonly opts: TenantCaseDeskOptions) {}

  private get now(): Date {
    return this.opts.now?.() ?? new Date();
  }

  private log(...parts: unknown[]) {
    (this.opts.log ?? (() => undefined))(...parts);
  }

  /**
   * Handles the text if it belongs to a tenant case; null otherwise. Runs
   * after the safety screen and the legal route, so danger and legal words
   * never reach it.
   */
  async handle(
    session: CaseSession,
    from: string,
    text: string,
    turns: Turn[],
    agent: string,
    conversationId?: string,
  ): Promise<CaseTurn | null> {
    this.expire(session);
    const st = session.tenantCase;
    const lang: Lang = st?.lang ?? (looksSpanish(text) || looksEs(text) ? "es" : "en");

    // A case is collecting details: a reply about a repair leaves it.
    if (st && agent !== "maintenance") {
      if (st.kind === "move_out") return this.moveOutReply(session, st, from, text, conversationId);
      if (st.kind === "renewal") return this.renewalAnswer(session, st, from, text, conversationId);
      if (st.kind === "complaint" && agent !== "lease") return this.complaint(session, from, turns, st.draft, st.lang, conversationId);
    }
    if (st) delete session.tenantCase;

    if (moveOutIntent(text)) return this.startMoveOut(session, from, text, lang, conversationId);
    if (renewalIntent(text)) return this.startRenewal(session, from, text, lang, conversationId);
    if (session.cases?.moveOut && cancelIntent(text)) return this.cancelMoveOut(session, from, lang);
    if (session.cases?.last && updateQuestion(text)) {
      const r = await this.status(session.cases, from, lang);
      if (r) return r;
    }
    if (agent === "complaint") return this.complaint(session, from, turns, undefined, lang, conversationId);
    return null;
  }

  private expire(session: CaseSession) {
    const st = session.tenantCase;
    if (!st) return;
    const at = st.kind === "complaint" ? st.draft.updatedAt : st.updatedAt;
    if (this.now.getTime() - Date.parse(at) > CASE_IDLE_MS) delete session.tenantCase;
  }

  private remember(session: CaseSession, kind: CaseKind, id: string | undefined) {
    const refs = (session.cases ??= {});
    if (id) {
      if (kind === "complaint") refs.complaint = id;
      if (kind === "move_out") refs.moveOut = id;
      if (kind === "renewal") refs.renewal = id;
    }
    refs.last = kind;
  }

  // ----------------------------------------------------------- complaints

  private async complaint(session: CaseSession, from: string, turns: Turn[], draft: ComplaintDraft | undefined, lang: Lang, conversationId?: string): Promise<CaseTurn> {
    const step = await complaintStep(this.opts.llm, this.opts.model, turns, draft, this.now);
    if (step.kind === "unsafe") {
      delete session.tenantCase;
      return { reply: { text: "" }, responder: "complaint", unsafe: true };
    }
    if (step.kind === "ask") {
      session.tenantCase = { kind: "complaint", draft: step.draft, lang };
      return { reply: { text: step.text }, responder: "complaint" };
    }
    delete session.tenantCase;
    const d = step.draft;
    let id: string | undefined;
    let reportCount = 1;
    let otherReporters = 0;
    let tenancyId: string | undefined;
    if (this.opts.store) {
      try {
        const r = await this.opts.store.openComplaint({
          contactAddress: from,
          category: d.category,
          summary: d.summary,
          happeningNow: d.timing === "now",
          ...(d.location ? { location: d.location } : {}),
          ...(conversationId ? { conversationId } : {}),
        });
        id = r.complaint.id;
        reportCount = r.complaint.reportCount;
        otherReporters = r.otherReporters;
        tenancyId = r.complaint.tenancyId ?? undefined;
      } catch (err) {
        this.log("complaint not saved:", err instanceof Error ? err.message.slice(0, 120) : "error");
      }
    }
    this.remember(session, "complaint", id);
    const summary = complaintSummary(d, reportCount, otherReporters);
    return {
      responder: "complaint",
      reply: {
        text: complaintClosing(lang),
        needsLandlord: true,
        landlordNote: summary,
        handoff: {
          kind: "complaint",
          urgency: d.timing === "now" ? "today" : "routine",
          summary,
          ...(id ? { subjectKind: "tenant_complaint", subjectId: id } : {}),
          ...(tenancyId ? { tenancyId } : {}),
        },
      },
    };
  }

  // ------------------------------------------------------------ move-outs

  private async startMoveOut(session: CaseSession, from: string, text: string, lang: Lang, conversationId?: string): Promise<CaseTurn> {
    const day = parseDay(text, this.today, this.opts.monthFirst);
    if (day) return this.finishMoveOut(session, from, day, lang, conversationId);
    session.tenantCase = { kind: "move_out", asks: 1, lang, updatedAt: this.now.toISOString() };
    return {
      responder: "move_out",
      reply: {
        text: lang === "es" ? "Vaya, siento que te vayas. ¿Qué fecha tienes pensada para mudarte?" : "Sorry to see you go. What date are you thinking of moving out?",
      },
    };
  }

  private async moveOutReply(session: CaseSession, st: Extract<CaseState, { kind: "move_out" }>, from: string, text: string, conversationId?: string): Promise<CaseTurn> {
    if (cancelIntent(text)) {
      delete session.tenantCase;
      return {
        responder: "move_out",
        reply: { text: st.lang === "es" ? "Entendido, no pasa nada. Me alegro de que te quedes." : "No problem, glad you're staying." },
      };
    }
    const day = parseDay(text, this.today, this.opts.monthFirst);
    if (day) return this.finishMoveOut(session, from, day, st.lang, conversationId);
    if (st.asks < MAX_DATE_ASKS) {
      session.tenantCase = { ...st, asks: st.asks + 1, updatedAt: this.now.toISOString() };
      return {
        responder: "move_out",
        reply: { text: st.lang === "es" ? "¿Qué día sería tu último día? Por ejemplo, el 30 de marzo." : "What would your last day be? For example, 30 March." },
      };
    }
    return this.finishMoveOut(session, from, null, st.lang, conversationId);
  }

  private get today(): Day {
    return todayIn(this.opts.timezone, this.now);
  }

  private async finishMoveOut(session: CaseSession, from: string, day: Day | null, lang: Lang, conversationId?: string): Promise<CaseTurn> {
    delete session.tenantCase;
    const notice = moveOutNotice(this.opts.leaseRules);
    const earliest = earliestMoveOut(this.today, notice);
    const early = !!(day && earliest && day < earliest);
    let id: string | undefined;
    let tenancyId: string | undefined;
    if (this.opts.store) {
      try {
        const r = await this.opts.store.openMoveOut({
          contactAddress: from,
          ...(day ? { requestedDate: day } : {}),
          ...(earliest ? { earliestValidDate: earliest } : {}),
          early,
          ...(conversationId ? { conversationId } : {}),
        });
        id = r.moveOut.id;
        tenancyId = r.moveOut.tenancyId ?? undefined;
      } catch (err) {
        this.log("move-out not saved:", err instanceof Error ? err.message.slice(0, 120) : "error");
      }
    }
    this.remember(session, "move_out", id);
    const en = (d: Day) => formatDay(d, "en");
    const es = (d: Day) => formatDay(d, "es");
    let text: string;
    if (!day) {
      text = lang === "es"
        ? "Gracias. Se lo he pasado al propietario, que te dirá cómo dar el preaviso y los siguientes pasos."
        : "Thanks. I've passed this on to the landlord, who'll be in touch about your notice and next steps.";
    } else if (early) {
      text = lang === "es"
        ? `Tu preaviso es de ${noticeEs(notice.label)}, así que la fecha más pronta sería el ${es(earliest!)}. He pasado tu petición para el ${es(day)} al propietario, que te contestará.`
        : `Your notice period is ${notice.label}, so the earliest date would be ${en(earliest!)}. I've passed your request for ${en(day)} on to the landlord, who'll get back to you.`;
    } else {
      text = lang === "es"
        ? `Entendido, el ${es(day)}. El propietario necesita tu preaviso por escrito para que sea oficial, así que se lo he pasado y te dirá algo.`
        : `Got it, ${en(day)}. The landlord needs your notice in writing to make it official, so I've passed this on and they'll be in touch.`;
    }
    const summary = !day
      ? "Tenant says they want to move out but didn't give a date. Ask them for written notice and their last day."
      : early
        ? `Tenant wants to move out on ${en(day)}, earlier than the ${notice.label} notice allows (earliest ${en(earliest!)}). They're asking to leave early; you decide. Ask for written notice.`
        : `Tenant wants to move out on ${en(day)}.${earliest ? ` That fits the ${notice.label} notice.` : " No notice period was found in the lease."} Ask them for written notice, then confirm it in the app.`;
    return {
      responder: "move_out",
      reply: {
        text,
        needsLandlord: true,
        landlordNote: summary,
        handoff: {
          kind: "move_out_notice",
          summary,
          ...(id ? { subjectKind: "move_out", subjectId: id } : {}),
          ...(tenancyId ? { tenancyId } : {}),
        },
      },
    };
  }

  private async cancelMoveOut(session: CaseSession, from: string, lang: Lang): Promise<CaseTurn | null> {
    const id = session.cases!.moveOut!;
    if (this.opts.store) {
      try {
        const r = await this.opts.store.cancelMoveOut(id, from);
        if (r.status !== "cancelled") return null;
      } catch (err) {
        // Already confirmed by the owner or closed: the owner sorts it out.
        this.log("move-out not cancelled:", err instanceof Error ? err.message.slice(0, 120) : "error");
      }
    }
    delete session.cases!.moveOut;
    const summary = "Tenant now says they're not moving out after all. If you already confirmed their notice, withdraw it in the app.";
    return {
      responder: "move_out",
      reply: {
        text: lang === "es" ? "Entendido, se lo he dicho al propietario." : "OK, I've let the landlord know.",
        needsLandlord: true,
        landlordNote: summary,
        handoff: { kind: "move_out_notice", summary, subjectKind: "move_out", subjectId: id },
      },
    };
  }

  // ------------------------------------------------------------- renewals

  private async startRenewal(session: CaseSession, from: string, text: string, lang: Lang, conversationId?: string): Promise<CaseTurn> {
    const term = termWanted(text);
    const question = rentQuestion(text) ? clip(text, 500) : undefined;
    const rec = await this.saveRenewal(from, { ...(term ? { termWanted: term } : {}), ...(question ? { question } : {}) }, conversationId);
    this.remember(session, "renewal", rec?.id);
    const rent = question ? (lang === "es" ? "Eso lo decide el propietario, así que he añadido tu pregunta a la solicitud. " : "That's up to the landlord, so I've added your question to the request. ") : "";
    let reply: string;
    if (term) {
      delete session.tenantCase;
      reply = rent + (lang === "es" ? "He pasado tu solicitud de renovación al propietario, que te contestará." : "I've passed your renewal request on to the landlord, who'll get back to you.");
    } else {
      session.tenantCase = { kind: "renewal", ...(rec?.id ? { id: rec.id } : {}), lang, updatedAt: this.now.toISOString() };
      reply = (rent || (lang === "es" ? "Se lo pregunto al propietario. " : "I'll ask the landlord. "))
        + (lang === "es" ? "¿Te gustaría renovar por otros 12 meses, o algo distinto?" : "Are you hoping for another 12 months, or something different?");
    }
    return this.renewalHandoff(reply, rec, term, question);
  }

  private async renewalAnswer(session: CaseSession, st: Extract<CaseState, { kind: "renewal" }>, from: string, text: string, conversationId?: string): Promise<CaseTurn> {
    delete session.tenantCase;
    const term = termWanted(text) ?? clip(text, 200);
    const question = rentQuestion(text) ? clip(text, 500) : undefined;
    const rec = await this.saveRenewal(from, { termWanted: term, ...(question ? { question } : {}) }, conversationId);
    const reply = question
      ? (st.lang === "es" ? "Eso lo decide el propietario. He añadido tu respuesta y tu pregunta a la solicitud." : "That's up to the landlord. I've added your answer and question to the request.")
      : (st.lang === "es" ? "Gracias, lo he añadido a tu solicitud." : "Thanks, I've added that to your request.");
    return this.renewalHandoff(reply, rec, term, question);
  }

  private async saveRenewal(from: string, input: { termWanted?: string; question?: string }, conversationId?: string) {
    if (!this.opts.store) return undefined;
    try {
      return (await this.opts.store.openRenewal({ contactAddress: from, ...input, ...(conversationId ? { conversationId } : {}) })).request;
    } catch (err) {
      this.log("renewal request not saved:", err instanceof Error ? err.message.slice(0, 120) : "error");
      return undefined;
    }
  }

  private renewalHandoff(text: string, rec: { id: string; termWanted: string | null; leaseEndsOn: string | null; tenancyId?: string | null } | undefined, term: string | null, question?: string): CaseTurn {
    const wanted = term ?? rec?.termWanted ?? null;
    const summary = [
      `Tenant would like to renew their lease${wanted ? ` (${wanted})` : ""}.`,
      question ? `They asked: "${clip(question, 200)}".` : "",
      rec?.leaseEndsOn ? `Current lease ends ${formatDay(rec.leaseEndsOn, "en")}.` : "",
      "Reply YES to offer a renewal (you'll set the terms), or NO.",
    ].filter(Boolean).join(" ");
    return {
      responder: "renewal",
      reply: {
        text,
        needsLandlord: true,
        landlordNote: summary,
        handoff: {
          kind: "renewal_request",
          summary,
          ...(rec?.id ? { subjectKind: "renewal_request", subjectId: rec.id } : {}),
          ...(rec?.tenancyId ? { tenancyId: rec.tenancyId } : {}),
        },
      },
    };
  }

  // --------------------------------------------------------------- status

  private async status(refs: CaseRefs, from: string, lang: Lang): Promise<CaseTurn | null> {
    const store = this.opts.store;
    if (!store) return null;
    try {
      if (refs.last === "complaint" && refs.complaint) {
        const c = await store.complaintStatus(refs.complaint, from);
        return { responder: "complaint", reply: { text: complaintStatusText(c.status, lang) } };
      }
      if (refs.last === "move_out" && refs.moveOut) {
        const m = await store.moveOutStatus(refs.moveOut, from);
        const text = m.status === "notice_confirmed" || m.status === "completed"
          ? lang === "es" ? "El propietario ha confirmado tu preaviso y te escribirá con los siguientes pasos." : "The landlord has confirmed your notice and will be in touch about next steps."
          : m.status === "cancelled"
            ? lang === "es" ? "Tu mudanza está cancelada." : "Your move-out is cancelled."
            : lang === "es" ? "El propietario tiene tu petición y te dirá algo." : "The landlord has your request and will be in touch.";
        return { responder: "move_out", reply: { text } };
      }
      if (refs.last === "renewal" && refs.renewal) {
        const r = await store.renewalStatus(refs.renewal, from);
        const text = r.status === "requested"
          ? lang === "es" ? "El propietario tiene tu solicitud de renovación y te contestará." : "The landlord has your renewal request and will get back to you."
          : r.status === "not_renewing"
            ? lang === "es" ? "El propietario ha respondido a tu solicitud. Te escribirá con los detalles." : "The landlord has answered your request and will be in touch with the details."
            : lang === "es" ? "El propietario está con tu renovación y te escribirá." : "The landlord is working on your renewal and will be in touch.";
        return { responder: "renewal", reply: { text } };
      }
    } catch (err) {
      this.log("case status:", err instanceof Error ? err.message.slice(0, 120) : "error");
    }
    return null;
  }
}

function clip(s: string, n: number): string {
  return s.replace(/\s+/g, " ").trim().slice(0, n);
}

function noticeEs(label: string): string {
  return label.replace(/(\d+) months?/, (_, n: string) => `${n} ${n === "1" ? "mes" : "meses"}`).replace(/(\d+) days/, "$1 días");
}

/** Spanish when the text has Spanish words (a short "30 de marzo" counts). */
function looksEs(text: string): boolean {
  return /\b(?:hola|gracias|quiero|piso|mudar|mudo|me voy|alquiler|contrato|renovar|quedarme|vecino|ruido|por favor|de (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre))\b/i.test(text);
}
