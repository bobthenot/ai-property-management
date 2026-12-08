import type { Turn } from "../agents.js";
import type { LlmClient } from "../llm.js";
import { SMS_STYLE } from "../sms-style.js";
import { COMPLAINT_CATEGORIES, type ComplaintCategory } from "./store.js";

/**
 * The complaint sub-agent (plan 10): noise, smoke or smells from another
 * home, a neighbour's behaviour, shared spaces, parking, other people's pets,
 * rubbish.
 *
 * A model reads what the tenant said into fields and may ask one short
 * question. Code decides when the complaint is complete (category and timing
 * known, or two questions asked), and code writes the closing text. Danger
 * always goes to the safety desk.
 */

export const COMPLAINT_TIMINGS = ["now", "recent", "recurring", "unknown"] as const;
export type ComplaintTiming = (typeof COMPLAINT_TIMINGS)[number];

/** Kept in the conversation while the complaint is collecting. */
export interface ComplaintDraft {
  category: ComplaintCategory | "unknown";
  timing: ComplaintTiming;
  location: string | null;
  summary: string;
  questions: number;
  updatedAt: string;
}

export const MAX_COMPLAINT_QUESTIONS = 2;

export const COMPLAINT_PROMPT = `You help a small landlord's tenants report a problem with another person or a shared space by text: noise, smoke or smells from another home, a neighbour's behaviour, guests, other people's pets, mess or misuse of a shared kitchen, bathroom, laundry, yard or parking, rubbish.

Read the conversation and fill in:
- category: one of the list in the schema; "unknown" if you can't tell yet.
- timing: "now" if it is happening right now, "recent" if it happened recently (today, last night, this week), "recurring" if it keeps happening, "unknown" if they haven't said.
- location: where, only in the tenant's own words (for example "upstairs", "the shared kitchen"); an empty string if not said.
- summary: one plain sentence for the landlord, under 40 words, in English, of what the tenant reported. Never add names, unit numbers or details the tenant did not give.
- unsafe: true if anyone is threatened, hurt, scared for their safety, or there is a weapon, violence or a fire.
- question: if category or timing is still unknown, one short, kind question to learn it (for example "Sorry, that sounds rough. Is it happening right now, or has it been going on a while?"). Otherwise an empty string.

Never name or confirm who lives where, never share another tenant's details, never promise action against anyone, never tell the tenant to confront anyone, and never say whether a rule was broken. Reply in the tenant's language.

${SMS_STYLE}`;

export const COMPLAINT_SCHEMA = {
  type: "object",
  properties: {
    category: { type: "string", enum: [...COMPLAINT_CATEGORIES, "unknown"] },
    timing: { type: "string", enum: [...COMPLAINT_TIMINGS] },
    location: { type: "string" },
    summary: { type: "string" },
    unsafe: { type: "boolean" },
    question: { type: "string" },
  },
  required: ["category", "timing", "location", "summary", "unsafe", "question"],
  additionalProperties: false,
};

export type ComplaintStep =
  | { kind: "ask"; text: string; draft: ComplaintDraft }
  | { kind: "complete"; draft: ComplaintDraft & { category: ComplaintCategory } }
  | { kind: "unsafe" };

/** One complaint turn. A model failure completes the complaint with what the tenant wrote. */
export async function complaintStep(llm: LlmClient, model: string, turns: Turn[], draft: ComplaintDraft | undefined, now = new Date()): Promise<ComplaintStep> {
  const prior = draft ?? { category: "unknown", timing: "unknown", location: null, summary: "", questions: 0, updatedAt: now.toISOString() };
  const lastTenant = [...turns].reverse().find((t) => t.role === "user")?.content ?? "";
  let out: { category: ComplaintCategory | "unknown"; timing: ComplaintTiming; location: string; summary: string; unsafe: boolean; question: string };
  try {
    const res = await llm.complete({ model, system: COMPLAINT_PROMPT, messages: turns.slice(-8), jsonSchema: COMPLAINT_SCHEMA, maxTokens: 1500, effort: "low" });
    if (res.refused || res.truncated) throw new Error("no usable reply");
    out = JSON.parse(res.text) as typeof out;
    if (![...COMPLAINT_CATEGORIES, "unknown"].includes(out.category) || !COMPLAINT_TIMINGS.includes(out.timing)) throw new Error("bad output");
  } catch {
    return { kind: "complete", draft: { ...prior, category: prior.category === "unknown" ? "other" : prior.category, summary: prior.summary || clip(lastTenant), updatedAt: now.toISOString() } };
  }
  if (out.unsafe) return { kind: "unsafe" };
  const next: ComplaintDraft = {
    category: out.category !== "unknown" ? out.category : prior.category,
    timing: out.timing !== "unknown" ? out.timing : prior.timing,
    location: out.location.trim().slice(0, 200) || prior.location,
    summary: clip(out.summary) || prior.summary || clip(lastTenant),
    questions: prior.questions,
    updatedAt: now.toISOString(),
  };
  const known = next.category !== "unknown" && next.timing !== "unknown";
  if (known || next.questions >= MAX_COMPLAINT_QUESTIONS || !out.question.trim()) {
    return { kind: "complete", draft: { ...next, category: next.category === "unknown" ? "other" : next.category } };
  }
  return { kind: "ask", text: out.question.trim().slice(0, 320), draft: { ...next, questions: next.questions + 1 } };
}

function clip(s: string): string {
  return s.replace(/\s+/g, " ").trim().slice(0, 600);
}

const LABELS: Record<ComplaintCategory, string> = {
  noise: "noise",
  smoke_smell: "smoke or smell",
  neighbour_behaviour: "a neighbour's behaviour",
  shared_space: "a shared space",
  parking: "parking",
  pets: "someone's pet",
  rubbish: "rubbish",
  other: "a complaint",
};

/** What the owner's inbox item says. Written in code from the record. */
export function complaintSummary(d: ComplaintDraft & { category: ComplaintCategory }, reportCount: number, otherReporters: number): string {
  const when = d.timing === "now" ? ", happening now" : d.timing === "recurring" ? ", keeps happening" : "";
  const parts = [`Complaint about ${LABELS[d.category]}${when}${d.location ? ` (${d.location})` : ""}: ${d.summary}`];
  if (reportCount > 1) parts.push(`Report ${reportCount} from this tenant in 14 days.`);
  if (otherReporters > 0) parts.push(`Also reported by ${otherReporters === 1 ? "another tenant" : `${otherReporters} other tenants`} recently.`);
  return parts.join(" ").slice(0, 600);
}

export function complaintClosing(language: "en" | "es"): string {
  return language === "es" ? "Gracias por avisar. Se lo he pasado al propietario." : "Thanks for letting me know. I've passed this on to the landlord.";
}

export function complaintStatusText(status: string, language: "en" | "es"): string {
  if (language === "es") {
    return status === "resolved"
      ? "El propietario ha marcado tu queja como resuelta. Si vuelve a pasar, escríbeme."
      : status === "no_action"
        ? "El propietario ha revisado tu queja. Si vuelve a pasar, escríbeme."
        : status === "acknowledged"
          ? "El propietario ha visto tu queja y se está ocupando."
          : "El propietario tiene tu queja y te dirá algo.";
  }
  return status === "resolved"
    ? "The landlord has marked your complaint as sorted. If it happens again, just text me."
    : status === "no_action"
      ? "The landlord has looked at your complaint. If it happens again, just text me."
      : status === "acknowledged"
        ? "The landlord has seen your complaint and is looking into it."
        : "The landlord has your complaint and will get back to you.";
}
