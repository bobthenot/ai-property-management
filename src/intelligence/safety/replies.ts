import type { SafetyKind } from "./screen.js";

/**
 * Fixed safety replies: plain text, written in code, never by a model, so
 * they go out even when every model is down. One per kind, filled with the
 * property's emergency number (and crisis line for self-harm).
 *
 * Rules: tell the tenant what to do first; never promise when help will
 * arrive; never tell anyone to wait for the landlord before calling for help.
 */

export interface SafetyNumbers {
  emergency: string;
  /** Null when the country has no reviewed crisis line; the sentence is left out. */
  crisis: string | null;
}

const ALERTED = "I've alerted the landlord as urgent.";
const ALERTED_ES = "He avisado al propietario como urgente.";

export type ReplyLanguage = "en" | "es";

export function safetyReply(kind: SafetyKind, n: SafetyNumbers, lang: ReplyLanguage = "en"): string {
  if (lang === "es") return safetyReplyEs(kind, n);
  const e = n.emergency;
  switch (kind) {
    case "self_harm":
      return [
        "I'm really sorry you're going through this. You don't have to handle it alone.",
        n.crisis ? `You can call ${n.crisis} any time, free and confidential.` : null,
        `If you're in danger right now, please call ${e}.`,
      ]
        .filter(Boolean)
        .join(" ");
    case "violence":
      return `If you or anyone is in danger, call ${e} now and get somewhere safe. I've let the landlord know.`;
    case "violence_or_self_harm":
      return [
        `If you or anyone is in danger, call ${e} now.`,
        n.crisis ? `If you're thinking about hurting yourself, you can call ${n.crisis} any time.` : null,
      ]
        .filter(Boolean)
        .join(" ");
    case "fire_or_smoke":
      return `If there's fire or smoke, get everyone out now and call ${e}. Don't go back inside. ${ALERTED}`;
    case "gas":
      return `Please leave the building now. Don't use light switches, flames or appliances on the way out. Once you're outside, call ${e}. ${ALERTED}`;
    case "carbon_monoxide":
      return `Get everyone outside into fresh air now and call ${e}, even if nobody feels unwell. Don't go back in until they say it's safe. ${ALERTED}`;
    case "electrical":
      return `Keep away from it and don't touch anything wet nearby. If you can reach the main power switch safely, turn it off. If there's fire or anyone is hurt, call ${e}. ${ALERTED}`;
    case "flooding":
      return `If it's safe, turn off the water at the main stop valve and keep away from outlets and switches near the water. If anyone is in danger, call ${e}. ${ALERTED}`;
    case "no_heat_in_cold":
      return `${ALERTED} Until it's fixed, keep warm in one room and don't use an oven or gas stove for heat. If anyone feels very unwell from the cold, call ${e}.`;
    case "other_danger":
      return `If anyone is in danger, call ${e} now and get somewhere safe. ${ALERTED}`;
  }
}

/** The same replies in Spanish (audit H4: Spanish-speaking tenants got English safety texts). */
function safetyReplyEs(kind: SafetyKind, n: SafetyNumbers): string {
  const e = n.emergency;
  switch (kind) {
    case "self_harm":
      return [
        "Siento mucho que estés pasando por esto. No tienes que afrontarlo solo.",
        n.crisis ? `Puedes llamar al ${n.crisis} en cualquier momento, es gratuito y confidencial.` : null,
        `Si estás en peligro ahora mismo, llama al ${e}.`,
      ]
        .filter(Boolean)
        .join(" ");
    case "violence":
      return `Si tú o alguien está en peligro, llama al ${e} ahora y ponte a salvo. He avisado al propietario.`;
    case "violence_or_self_harm":
      return [
        `Si tú o alguien está en peligro, llama al ${e} ahora.`,
        n.crisis ? `Si estás pensando en hacerte daño, puedes llamar al ${n.crisis} en cualquier momento.` : null,
      ]
        .filter(Boolean)
        .join(" ");
    case "fire_or_smoke":
      return `Si hay fuego o humo, sal con todos ahora y llama al ${e}. No vuelvas a entrar. ${ALERTED_ES}`;
    case "gas":
      return `Sal del edificio ahora. No toques interruptores, llamas ni aparatos al salir. Cuando estés fuera, llama al ${e}. ${ALERTED_ES}`;
    case "carbon_monoxide":
      return `Sal con todos al aire libre ahora y llama al ${e}, aunque nadie se encuentre mal. No vuelvas a entrar hasta que te digan que es seguro. ${ALERTED_ES}`;
    case "electrical":
      return `Mantente lejos y no toques nada mojado cerca. Si puedes llegar al interruptor general sin peligro, apágalo. Si hay fuego o alguien está herido, llama al ${e}. ${ALERTED_ES}`;
    case "flooding":
      return `Si es seguro, cierra la llave de paso general del agua y aléjate de enchufes e interruptores cerca del agua. Si alguien está en peligro, llama al ${e}. ${ALERTED_ES}`;
    case "no_heat_in_cold":
      return `${ALERTED_ES} Hasta que se arregle, abrígate en una sola habitación y no uses el horno ni la cocina de gas para calentarte. Si alguien se encuentra muy mal por el frío, llama al ${e}.`;
    case "other_danger":
      return `Si alguien está en peligro, llama al ${e} ahora y ponte a salvo. ${ALERTED_ES}`;
  }
}

/** Reply to further texts while an incident is open and nothing new is reported. */
export function safetyFollowUp(n: SafetyNumbers, lang: ReplyLanguage = "en"): string {
  return lang === "es"
    ? `Gracias, lo he añadido al aviso para el propietario. Si alguien está en peligro, llama al ${n.emergency}.`
    : `Thanks, I've added that to the report for the landlord. If anyone is in danger, call ${n.emergency}.`;
}

/** Reply when the tenant says the danger is over. */
export const SAFETY_CLOSED = "Glad to hear it. I've let the landlord know. Text any time if anything changes.";
export const SAFETY_CLOSED_ES = "Me alegro. He avisado al propietario. Escríbeme si algo cambia.";
