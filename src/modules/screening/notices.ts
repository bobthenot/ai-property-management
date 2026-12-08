import type { Condition } from "./criteria";
import type { Evaluation } from "./engine";

/**
 * Plain-language summary and applicant notices. Written by code from the
 * engine's output, never by a model: same results, same words. Landlords
 * who need different wording get it set up for them (per-landlord setup).
 */

export type Lang = "en" | "es";

const money = (minor: number, currency: string, lang: Lang) =>
  new Intl.NumberFormat(lang === "es" ? "es-ES" : "en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(minor / 100);

/** The owner's one-paragraph summary of an evaluation. Restates the engine only. */
export function summarize(e: Evaluation, currency: string): string {
  const parts: string[] = [];
  for (const r of e.results) {
    const verdict = r.result === "pass" ? "met" : r.result === "fail" ? "not met" : r.result === "needs_review" ? "needs a confirmed fact" : "does not apply";
    let detail = "";
    if (typeof r.inputs.household_monthly_income === "number" && typeof r.inputs.monthly_rent === "number") {
      detail = ` (income ${money(r.inputs.household_monthly_income, currency, "en")} a month, rent ${money(r.inputs.monthly_rent, currency, "en")})`;
    }
    parts.push(`${r.label}: ${verdict}${detail}.`);
  }
  const rec = { approve: "Every criterion is met.", approve_with_conditions: "Only criteria that allow conditions are not met.", deny: "A criterion that leads to a decline is not met.", hold: "Something needs your review before deciding." }[e.recommendation];
  return `${parts.join(" ")} ${rec}`.slice(0, 2000);
}

export type NoticeKind = "approved" | "approved_with_conditions" | "declined";

export function noticeBody(
  kind: NoticeKind,
  lang: Lang,
  ctx: { homeLabel: string; conditions?: Condition[]; reasons?: string[]; nonScreening?: boolean },
): string {
  const es = lang === "es";
  if (kind === "approved") {
    return es
      ? `¡Buenas noticias! Tu solicitud para ${ctx.homeLabel} ha sido aprobada. El propietario se pondrá en contacto contigo para los siguientes pasos.`
      : `Good news! Your application for ${ctx.homeLabel} has been approved. The landlord will be in touch about next steps.`;
  }
  if (kind === "approved_with_conditions") {
    const list = (ctx.conditions ?? []).map((c) => `- ${c.label}`).join("\n");
    return es
      ? `Tu solicitud para ${ctx.homeLabel} puede aprobarse con estas condiciones:\n${list}\nEl propietario se pondrá en contacto contigo para confirmarlas.`
      : `Your application for ${ctx.homeLabel} can be approved with these conditions:\n${list}\nThe landlord will be in touch to confirm them.`;
  }
  if (ctx.nonScreening) {
    return es
      ? `Gracias por tu solicitud para ${ctx.homeLabel}. Esta vivienda ya no está disponible, así que no podemos seguir adelante.`
      : `Thanks for applying for ${ctx.homeLabel}. This home is no longer available, so we can't go ahead.`;
  }
  const reasons = (ctx.reasons ?? []).map((r) => `- ${r}`).join("\n");
  return es
    ? `Gracias por tu solicitud para ${ctx.homeLabel}. No podemos aprobarla porque no se cumplen estos criterios publicados:\n${reasons}\nSi crees que algún dato es incorrecto, o necesitas un ajuste por discapacidad o salud, responde en tu página de solicitud y una persona lo revisará.`
    : `Thanks for applying for ${ctx.homeLabel}. We can't approve it because these published criteria are not met:\n${reasons}\nIf you think any information is wrong, or you need an adjustment because of a disability or health condition, say so on your application page and a person will look at it again.`;
}

/** The consent text applicants agree to; its SHA-256 is stored with the consent. */
export function consentText(lang: Lang, homeLabel: string): string {
  return lang === "es"
    ? `Doy mi consentimiento para que el propietario de ${homeLabel} revise la información y los documentos de esta solicitud, y contacte a las referencias que he indicado, solo para decidir sobre esta solicitud. Puedo retirar la solicitud en cualquier momento.`
    : `I agree that the landlord of ${homeLabel} may review the information and documents in this application, and contact the references I have given, only to decide on this application. I can withdraw the application at any time.`;
}
