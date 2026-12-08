import type { LeaseRulesV1, LeaseTopic } from "../../integrations/contracts/lease-rules.js";
import { TOPIC_REQUEST_TYPE, type RequestType } from "./types.js";

/**
 * When the lease agent answers with a rule that needs the landlord's consent,
 * the conversation remembers the offer, so the tenant's "yes" goes straight to
 * the landlord as a request (no model decides that).
 */

export interface ConsentOffer {
  requestType: RequestType;
  /** The tenant's question, for the owner. */
  question: string;
  language: "en" | "es";
  at: string;
}

/** An offer is answered within this long, or it lapses. */
export const OFFER_TTL_MS = 24 * 60 * 60 * 1000;

export function consentOfferFor(rules: LeaseRulesV1 | undefined, topic: LeaseTopic, ruleIds: string[] | undefined, question: string, now: Date): ConsentOffer | null {
  const requestType = TOPIC_REQUEST_TYPE[topic];
  if (!requestType || !rules || !ruleIds?.length) return null;
  const needsConsent = rules.rules.some((r) => ruleIds.includes(r.id) && r.effect === "needs_consent");
  if (!needsConsent) return null;
  return { requestType, question: question.slice(0, 300), language: looksSpanish(question) ? "es" : "en", at: now.toISOString() };
}

const SPANISH = /[ñ¿¡áéíóú]|\b(puedo|podemos|tener|perro|gato|mascota|subarrendar|invitad[oa]|pintar|quiero|hola|gracias|est[aá]|para|con|el|la|los|las|mi|una?)\b/i;
export function looksSpanish(text: string): boolean {
  return SPANISH.test(text);
}

const YES = /^\s*(yes|yeah|yea|yep|yup|ya|sure|ok|okay|please|pls|y|absolutely|definitely|go ahead|please do|do it|that would be (great|good)|s[ií]|claro|vale|por favor|dale|de acuerdo|perfecto)(?=$|[\s,.!?¡¿])/i;
const NO = /^\s*(no|nope|nah|not (now|yet|really)|never ?mind|no gracias|todav[ií]a no)(?=$|[\s,.!?])/i;

/** A short affirmative answer to the offer. */
export function isYes(text: string): boolean {
  return text.length <= 80 && YES.test(text) && !NO.test(text);
}

/** The question to add when the lease answer didn't offer to ask. */
export function offerQuestion(language: "en" | "es"): string {
  return language === "es" ? "¿Quieres que se lo pida al propietario?" : "Want me to ask the landlord for you?";
}
