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
/** The owner text did not go out (no number, live sends off, send failed): the incident is still in the owner's Inbox. */
const LOGGED = "I've logged this as urgent for the landlord.";
const LOGGED_ES = "Lo he registrado como urgente para el propietario.";

export type ReplyLanguage = "en" | "es";

/**
 * `alerted` is true only when the owner alert for this text was actually sent
 * (audit H3): otherwise the tenant is told it was logged, never that the
 * landlord was alerted.
 */
export function safetyReply(kind: SafetyKind, n: SafetyNumbers, lang: ReplyLanguage = "en", alerted = false): string {
  if (lang === "es") return safetyReplyEs(kind, n, alerted);
  const e = n.emergency;
  const said = alerted ? ALERTED : LOGGED;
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
      return `If you or anyone is in danger, call ${e} now and get somewhere safe. ${alerted ? "I've let the landlord know." : "I've logged this for the landlord."}`;
    case "violence_or_self_harm":
      return [
        `If you or anyone is in danger, call ${e} now.`,
        n.crisis ? `If you're thinking about hurting yourself, you can call ${n.crisis} any time.` : null,
      ]
        .filter(Boolean)
        .join(" ");
    case "fire_or_smoke":
      return `If there's fire or smoke, get everyone out now and call ${e}. Don't go back inside. ${said}`;
    case "gas":
      return `Please leave the building now. Don't use light switches, flames or appliances on the way out. Once you're outside, call ${e}. ${said}`;
    case "carbon_monoxide":
      return `Get everyone outside into fresh air now and call ${e}, even if nobody feels unwell. Don't go back in until they say it's safe. ${said}`;
    case "electrical":
      return `Keep away from it and don't touch anything wet nearby. If you can reach the main power switch safely, turn it off. If there's fire or anyone is hurt, call ${e}. ${said}`;
    case "flooding":
      return `If it's safe, turn off the water at the main stop valve and keep away from outlets and switches near the water. If anyone is in danger, call ${e}. ${said}`;
    case "no_heat_in_cold":
      return `${said} Until it's fixed, keep warm in one room and don't use an oven or gas stove for heat. If anyone feels very unwell from the cold, call ${e}.`;
    case "other_danger":
      return `If anyone is in danger, call ${e} now and get somewhere safe. ${said}`;
  }
}

/** The same replies in Spanish (audit H4: Spanish-speaking tenants got English safety texts). */
function safetyReplyEs(kind: SafetyKind, n: SafetyNumbers, alerted: boolean): string {
  const e = n.emergency;
  const said = alerted ? ALERTED_ES : LOGGED_ES;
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
      return `Si tú o alguien está en peligro, llama al ${e} ahora y ponte a salvo. ${alerted ? "He avisado al propietario." : "Lo he registrado para el propietario."}`;
    case "violence_or_self_harm":
      return [
        `Si tú o alguien está en peligro, llama al ${e} ahora.`,
        n.crisis ? `Si estás pensando en hacerte daño, puedes llamar al ${n.crisis} en cualquier momento.` : null,
      ]
        .filter(Boolean)
        .join(" ");
    case "fire_or_smoke":
      return `Si hay fuego o humo, sal con todos ahora y llama al ${e}. No vuelvas a entrar. ${said}`;
    case "gas":
      return `Sal del edificio ahora. No toques interruptores, llamas ni aparatos al salir. Cuando estés fuera, llama al ${e}. ${said}`;
    case "carbon_monoxide":
      return `Sal con todos al aire libre ahora y llama al ${e}, aunque nadie se encuentre mal. No vuelvas a entrar hasta que te digan que es seguro. ${said}`;
    case "electrical":
      return `Mantente lejos y no toques nada mojado cerca. Si puedes llegar al interruptor general sin peligro, apágalo. Si hay fuego o alguien está herido, llama al ${e}. ${said}`;
    case "flooding":
      return `Si es seguro, cierra la llave de paso general del agua y aléjate de enchufes e interruptores cerca del agua. Si alguien está en peligro, llama al ${e}. ${said}`;
    case "no_heat_in_cold":
      return `${said} Hasta que se arregle, abrígate en una sola habitación y no uses el horno ni la cocina de gas para calentarte. Si alguien se encuentra muy mal por el frío, llama al ${e}.`;
    case "other_danger":
      return `Si alguien está en peligro, llama al ${e} ahora y ponte a salvo. ${said}`;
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

/** The close reply, claiming the landlord was told only when the owner alert went out. */
export function safetyClosed(lang: ReplyLanguage, alerted: boolean): string {
  if (alerted) return lang === "es" ? SAFETY_CLOSED_ES : SAFETY_CLOSED;
  return lang === "es" ? "Me alegro. Lo he anotado para el propietario. Escríbeme si algo cambia." : "Glad to hear it. I've noted it for the landlord. Text any time if anything changes.";
}
