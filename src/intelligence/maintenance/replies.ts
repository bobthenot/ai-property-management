import type { MaintenanceIntake, Missing } from "./intake.js";
import { shortRef } from "./intake.js";

/**
 * Fixed texts for the moments code decides (logged, updated, status), so the
 * model can never claim a request is logged when it isn't, or promise a date.
 * English and Spanish; other languages fall back to English.
 */

type Lang = "en" | "es";
const lang = (i: MaintenanceIntake): Lang => (i.language === "es" ? "es" : "en");

export function loggedText(i: MaintenanceIntake): string {
  const ref = shortRef(i);
  if (lang(i) === "es") {
    return [
      `Gracias, he registrado la incidencia para el propietario (ref ${ref}).`,
      i.urgency !== "routine" ? "La he marcado como urgente." : "",
      "Ahora organizo la reparación y te enviaré un mensaje con la hora de la visita cuando esté reservada.",
      i.photoRefs.length ? "" : "Si puedes, envía una foto por aquí.",
    ].filter(Boolean).join(" ");
  }
  return [
    `Thanks, I've logged this for the landlord (ref ${ref}).`,
    i.urgency !== "routine" ? "I've marked it urgent." : "",
    "I'm arranging the repair now and will text you the visit time once it's booked.",
    i.photoRefs.length ? "" : "If you can, text a photo of it here.",
  ].filter(Boolean).join(" ");
}

export function updatedText(i: MaintenanceIntake): string {
  const ref = shortRef(i);
  return lang(i) === "es"
    ? `Gracias, lo he añadido a tu incidencia (ref ${ref}).`
    : `Thanks, I've added that to your request (ref ${ref}).`;
}

/**
 * After logging, the tenant is asked nothing more: the visit is arranged with
 * the maintenance person, and the tenant is told the time once it's booked.
 */
export function statusText(i: MaintenanceIntake): string {
  const ref = shortRef(i);
  if (i.visit) {
    return lang(i) === "es"
      ? `Tu incidencia (ref ${ref}) está reservada: ${i.visit.who} vendrá ${i.visit.when}.`
      : `Your request (ref ${ref}) is booked: ${i.visit.who} is coming ${i.visit.when}.`;
  }
  return lang(i) === "es"
    ? `Estoy organizando tu incidencia (ref ${ref}) con el técnico. Te enviaré un mensaje con la hora de la visita cuando esté reservada.`
    : `I'm arranging your request (ref ${ref}) with the maintenance person. I'll text you the visit time once it's booked.`;
}

/** Used when the model's reply can't be sent (it claimed the request was logged early, or was empty). */
export function askFor(m: Missing, i: MaintenanceIntake): string {
  const es = lang(i) === "es";
  switch (m) {
    case "problem":
      return es ? "¿Qué es lo que no funciona o está roto?" : "What's broken or not working?";
    case "location":
      return es ? "¿En qué habitación o zona está?" : "Which room or area is it in?";
    case "entry":
      return es
        ? "¿Puede entrar alguien si no estás en casa? ¿Hay mascotas?"
        : "Can someone go in if you're not home? Any pets?";
    case "times":
      return es ? "¿Qué días y horas te vienen bien para la visita?" : "What days and times suit you for a visit?";
  }
}

export const FALLBACK = "Thanks, got your message. The landlord will follow up.";
export const REFUSED = "Sorry, I can't help with that by text. The landlord will follow up.";
