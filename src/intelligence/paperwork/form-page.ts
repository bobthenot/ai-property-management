import type { ConsentFormView, SignRefusal } from "./store.js";

/**
 * The page a tenant opens from the form link (/f/<token>). Signing is a POST
 * form, never a GET link, because message scanners open every link. Built
 * like the job page (maintenance/job-page.ts): no scripts, no tracking, works
 * on a phone, English or Spanish from the form's language.
 */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const T = {
  en: {
    notFound: "Form not found",
    notFoundBody: "This link isn't valid. Please reply to the message you got.",
    intro: (p: string) => `From the landlord of ${p}. Fill this in, read the agreement, then sign at the bottom.`,
    details: "Your details",
    agreement: "The agreement",
    sign: "Sign",
    name: "Your full name",
    agree: "I have read the agreement above and I agree to it. Typing my name is my signature.",
    submit: "Sign and send to the landlord",
    yes: "Yes",
    no: "No",
    required: "required",
    expired: "This link has expired. Text us if you'd still like to go ahead and we'll send a new one.",
    signed: (n: string, at: string) => `Signed by ${n} on ${at}. The landlord will look at it and let you know.`,
    approved: "The landlord approved this request.",
    declined: "The landlord declined this request.",
    copy: "Download your copy (PDF)",
    refusals: {
      not_found: "This link isn't valid.",
      already_signed: "This form has already been signed.",
      expired: "This link has expired.",
      agreement_changed: "The landlord changed the agreement since you opened it. Please read the new version and sign again.",
      invalid: "Please fill in the required answers, type your full name and tick the box.",
    } satisfies Record<SignRefusal, string>,
    thanks: "Thanks, it's signed and on its way to the landlord.",
  },
  es: {
    notFound: "Formulario no encontrado",
    notFoundBody: "Este enlace no es válido. Responde al mensaje que recibiste.",
    intro: (p: string) => `Del propietario de ${p}. Rellénalo, lee el acuerdo y firma al final.`,
    details: "Tus datos",
    agreement: "El acuerdo",
    sign: "Firma",
    name: "Tu nombre completo",
    agree: "He leído el acuerdo de arriba y lo acepto. Escribir mi nombre es mi firma.",
    submit: "Firmar y enviar al propietario",
    yes: "Sí",
    no: "No",
    required: "obligatorio",
    expired: "Este enlace ha caducado. Escríbenos si aún quieres seguir y te mandamos uno nuevo.",
    signed: (n: string, at: string) => `Firmado por ${n} el ${at}. El propietario lo revisará y te dirá algo.`,
    approved: "El propietario aprobó esta solicitud.",
    declined: "El propietario rechazó esta solicitud.",
    copy: "Descargar tu copia (PDF)",
    refusals: {
      not_found: "Este enlace no es válido.",
      already_signed: "Este formulario ya está firmado.",
      expired: "Este enlace ha caducado.",
      agreement_changed: "El propietario cambió el acuerdo después de que lo abrieras. Lee la nueva versión y firma de nuevo.",
      invalid: "Rellena las respuestas obligatorias, escribe tu nombre completo y marca la casilla.",
    } satisfies Record<SignRefusal, string>,
    thanks: "Gracias, está firmado y enviado al propietario.",
  },
};

function field(q: ConsentFormView["questions"][number], t: (typeof T)["en"]): string {
  const name = `a_${esc(q.key)}`;
  const req = q.required ? " required" : "";
  const label = `<label for="${name}">${esc(q.label)}${q.required ? ` <span class="muted">(${t.required})</span>` : ""}</label>`;
  switch (q.kind) {
    case "long_text":
      return `${label}<textarea id="${name}" name="${name}" rows="3" maxlength="2000"${req}></textarea>`;
    case "number":
      return `${label}<input id="${name}" name="${name}" inputmode="decimal" maxlength="20"${req}>`;
    case "date":
      return `${label}<input id="${name}" name="${name}" type="date"${req}>`;
    case "yes_no":
      return `${label}<select id="${name}" name="${name}"${req}><option value=""></option><option value="yes">${t.yes}</option><option value="no">${t.no}</option></select>`;
    default:
      return `${label}<input id="${name}" name="${name}" maxlength="200"${req}>`;
  }
}

export function renderFormPage(token: string, v: ConsentFormView | null, message?: string, nonce?: string): string {
  const t = T[v?.language ?? "en"];
  const tenant = v?.signatures.find((s) => s.signerKind === "tenant");
  let body: string;
  if (!v) {
    body = `<h1>${T.en.notFound}</h1><p>${T.en.notFoundBody}</p><p lang="es" class="muted">${T.es.notFoundBody}</p>`;
  } else {
    const agreement = v.agreement.split("\n").map((p) => `<p>${esc(p)}</p>`).join("");
    const head = `<h1>${esc(v.title)}</h1><p class="muted">${esc(t.intro(v.propertyLabel))}</p>${message ? `<div class="note">${esc(message)}</div>` : ""}`;
    if (tenant) {
      const status = v.status === "approved" ? t.approved : v.status === "declined" ? t.declined : "";
      const answers = v.questions
        .filter((q) => tenant.answers[q.key])
        .map((q) => `<dt>${esc(q.label)}</dt><dd>${esc(q.kind === "yes_no" ? (tenant.answers[q.key] === "yes" ? t.yes : t.no) : tenant.answers[q.key]!)}</dd>`)
        .join("");
      body = `${head}<div class="note">${esc(t.signed(tenant.signerName, tenant.signedAt.slice(0, 10)))}${status ? ` ${esc(status)}` : ""}</div>
<p><a href="/f/${esc(token)}/pdf">${t.copy}</a></p>
<h2>${t.details}</h2><dl>${answers}</dl><h2>${t.agreement}</h2><div class="agreement">${agreement}</div>`;
    } else if (v.expired) {
      body = `${head}<div class="note">${t.expired}</div>`;
    } else {
      body = `${head}
<form method="post" action="/f/${esc(token)}">
<input type="hidden" name="sha" value="${v.agreementSha256}">
${v.questions.length ? `<h2>${t.details}</h2>${v.questions.map((q) => field(q, t)).join("\n")}` : ""}
<h2>${t.agreement}</h2><div class="agreement">${agreement}</div>
<h2>${t.sign}</h2>
<label for="name">${t.name}</label><input id="name" name="name" autocomplete="name" maxlength="120" required>
<label class="check"><input type="checkbox" name="agree" value="yes" required> ${t.agree}</label>
<button type="submit">${t.submit}</button>
</form>`;
    }
  }
  const n = nonce ? ` nonce="${esc(nonce)}"` : "";
  return `<!doctype html>
<html lang="${v?.language ?? "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${esc(v?.title ?? "Form")}</title>
<style${n}>
:root{--bg:#fff;--fg:#1a1a1a;--muted:#5c5c5c;--line:#ddd;--accent:#1f5fbf;--note:#eef4ff;--paper:#fafafa}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--fg:#eee;--muted:#aaa;--line:#333;--accent:#7fb0ff;--note:#1d2633;--paper:#1b1b1b}}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.5 system-ui,sans-serif}
main{max-width:600px;margin:0 auto;padding:20px 16px 48px}
h1{font-size:1.4em;margin:0 0 4px}h2{font-size:1.1em;margin:24px 0 8px}.muted{color:var(--muted)}
.note{background:var(--note);padding:12px 14px;border-radius:8px;margin:16px 0}
.agreement{background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:4px 14px;font-size:.95em}
label{display:block;margin:12px 0 4px}label.check{display:flex;gap:10px;align-items:flex-start;margin:16px 0}
label.check input{width:auto;margin-top:5px}
input,textarea,select{font:inherit;padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg);width:100%;box-sizing:border-box}
button{font:inherit;padding:12px 18px;border-radius:8px;border:0;background:var(--accent);color:#fff;margin:8px 0 0;cursor:pointer;width:100%}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px}dt{color:var(--muted)}dd{margin:0}a{color:var(--accent)}
</style></head><body><main>
${body}
</main></body></html>`;
}

export function refusalMessage(v: ConsentFormView | null, r: SignRefusal): string {
  return T[v?.language ?? "en"].refusals[r];
}

export function thanksMessage(v: ConsentFormView | null): string {
  return T[v?.language ?? "en"].thanks;
}
