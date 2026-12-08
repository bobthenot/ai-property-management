import type { Metadata } from "next";

import { createAnonClient } from "@/lib/supabase/anon";
import { applicantQuestions, consentText, docLabel, viewApplication } from "@/modules/screening";
import { Card, Notice } from "@/ui/primitives";

import { CriteriaList, formatRent } from "./parts";

export const metadata: Metadata = { title: "Your application", referrer: "no-referrer" };

const T = {
  en: {
    notFound: "This link isn't valid. Please use the link you got when you started your application.",
    status: { started: "Not sent yet", submitted: "Sent. The landlord is reviewing applications in the order they were completed.", decided: "Decided", incomplete_closed: "Closed", withdrawn: "Withdrawn" },
    answers: "Your answers", save: "Save answers", people: "People on this application", addPerson: "Add a person",
    coApplicant: "Someone who will live with you", guarantor: "A guarantor", name: "Full name", add: "Add",
    docs: "Documents", upload: "Upload", docType: "What is it?", file: "File (PDF or photo, up to 10 MB)",
    consent: "Consent", typeName: "Type your full name to agree", agree: "I agree", consented: "You have agreed.",
    submit: "Send my application", withdraw: "Withdraw my application",
    accommodation: "Need an adjustment?", accommodationHint: "If you need a change because of a disability or health condition, tell us here. A person will handle it before any decision.",
    send: "Send", accommodationSent: "Your request has been sent. A person will handle it before any decision.",
    messages: "Messages", criteria: "How applications are decided", yes: "Yes", no: "No",
  },
  es: {
    notFound: "Este enlace no es válido. Usa el enlace que recibiste al empezar tu solicitud.",
    status: { started: "Aún no enviada", submitted: "Enviada. El propietario revisa las solicitudes en el orden en que se completaron.", decided: "Decidida", incomplete_closed: "Cerrada", withdrawn: "Retirada" },
    answers: "Tus respuestas", save: "Guardar respuestas", people: "Personas en esta solicitud", addPerson: "Añadir una persona",
    coApplicant: "Alguien que vivirá contigo", guarantor: "Un avalista", name: "Nombre completo", add: "Añadir",
    docs: "Documentos", upload: "Subir", docType: "¿Qué es?", file: "Archivo (PDF o foto, hasta 10 MB)",
    consent: "Consentimiento", typeName: "Escribe tu nombre completo para aceptar", agree: "Acepto", consented: "Has aceptado.",
    submit: "Enviar mi solicitud", withdraw: "Retirar mi solicitud",
    accommodation: "¿Necesitas un ajuste?", accommodationHint: "Si necesitas un cambio por una discapacidad o un problema de salud, dínoslo aquí. Una persona lo atenderá antes de cualquier decisión.",
    send: "Enviar", accommodationSent: "Tu petición se ha enviado. Una persona la atenderá antes de cualquier decisión.",
    messages: "Mensajes", criteria: "Cómo se deciden las solicitudes", yes: "Sí", no: "No",
  },
} as const;

const MESSAGES: Record<string, { en: string; es: string; tone: "info" | "danger" }> = {
  saved: { en: "Saved.", es: "Guardado.", tone: "info" },
  uploaded: { en: "Document added.", es: "Documento añadido.", tone: "info" },
  submitted: { en: "Your application has been sent.", es: "Tu solicitud se ha enviado.", tone: "info" },
  application_incomplete: { en: "Something is still missing: check the documents and the consent.", es: "Aún falta algo: revisa los documentos y el consentimiento.", tone: "danger" },
  unsupported_file_type: { en: "Please upload a PDF or a photo.", es: "Sube un PDF o una foto.", tone: "danger" },
  file_too_large: { en: "That file is too big (10 MB maximum).", es: "Ese archivo es demasiado grande (máximo 10 MB).", tone: "danger" },
  invalid: { en: "Please check what you entered.", es: "Revisa lo que has escrito.", tone: "danger" },
  error: { en: "Something went wrong. Please try again.", es: "Algo ha fallado. Inténtalo de nuevo.", tone: "danger" },
};

export default async function ApplicationPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ m?: string }> }) {
  const { token } = await params;
  const { m } = await searchParams;
  const v = await viewApplication(createAnonClient(), token).catch(() => null);
  if (!v) {
    return (
      <main id="main" className="auth-shell">
        <div className="auth-card stack">
          <Card title="Application">
            <p>{T.en.notFound}</p>
          </Card>
        </div>
      </main>
    );
  }
  const lang = v.language;
  const t = T[lang];
  const open = v.status === "started";
  const action = (a: string) => `/a/${encodeURIComponent(token)}/${a}`;
  const questions = applicantQuestions(v.vacancy.criteria, lang);
  const docTypes = [...new Set([...v.vacancy.criteria.requiredDocuments, "other"])];
  const msg = m ? MESSAGES[m] ?? MESSAGES.error : null;

  return (
    <main id="main" className="auth-shell">
      <div className="auth-card stack">
        <Card title={v.vacancy.label}>
          <p className="muted">
            {v.vacancy.propertyLabel} · {formatRent(v.vacancy.monthlyRentMinor, v.vacancy.currency, lang)} · {v.vacancy.availableFrom}
          </p>
          <p>
            <strong>{t.status[v.status]}</strong>
          </p>
          {msg && <Notice tone={msg.tone}>{msg[lang]}</Notice>}
        </Card>

        {v.notices.length > 0 && (
          <Card title={t.messages}>
            {v.notices.map((n, i) => (
              <p key={i} style={{ whiteSpace: "pre-line" }}>
                {n.body}
              </p>
            ))}
          </Card>
        )}

        {open && (
          <>
            <Card title={t.answers}>
              <form method="post" action={action("answers")} className="stack">
                {questions.map((q) => {
                  const cur = v.answers[q.fact];
                  const value = q.kind === "money" && typeof cur === "number" ? String(cur / 100) : Array.isArray(cur) ? cur.join(", ") : typeof cur === "number" ? String(cur) : "";
                  return (
                    <label key={q.fact}>
                      {q.label}
                      {q.kind === "yes_no" ? (
                        <select className="select" name={q.fact} defaultValue={cur === true ? "yes" : cur === false ? "no" : ""}>
                          <option value="" />
                          <option value="yes">{t.yes}</option>
                          <option value="no">{t.no}</option>
                        </select>
                      ) : (
                        <input className="input" name={q.fact} defaultValue={value} inputMode={q.kind === "dates" ? "text" : "decimal"} maxLength={q.kind === "dates" ? 240 : 14} />
                      )}
                      {q.hint && <span className="hint">{q.hint}</span>}
                    </label>
                  );
                })}
                <button type="submit" className="btn btn-secondary">{t.save}</button>
              </form>
            </Card>

            <Card title={t.people}>
              <ul>
                {v.applicants.map((p) => (
                  <li key={p.id}>
                    {p.fullName} <span className="faint">({p.role === "primary" ? "" : p.role === "guarantor" ? t.guarantor : t.coApplicant})</span>
                  </li>
                ))}
              </ul>
              <form method="post" action={action("person")} className="stack">
                <label>
                  {t.addPerson}
                  <select className="select" name="role" defaultValue="co_applicant">
                    <option value="co_applicant">{t.coApplicant}</option>
                    <option value="guarantor">{t.guarantor}</option>
                  </select>
                </label>
                <label>
                  {t.name}
                  <input className="input" name="fullName" required maxLength={120} />
                </label>
                <button type="submit" className="btn btn-secondary">{t.add}</button>
              </form>
            </Card>

            <Card title={t.docs}>
              <ul>
                {v.documents.map((d) => (
                  <li key={d.id}>
                    {docLabel(d.docType, lang)}: {d.fileName}
                  </li>
                ))}
              </ul>
              <form method="post" action={action("upload")} encType="multipart/form-data" className="stack">
                <label>
                  {t.docType}
                  <select className="select" name="docType">
                    {docTypes.map((d) => (
                      <option key={d} value={d}>
                        {docLabel(d, lang)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t.file}
                  <input className="input" type="file" name="file" required accept="application/pdf,image/jpeg,image/png,image/heic,image/webp" />
                </label>
                <button type="submit" className="btn btn-secondary">{t.upload}</button>
              </form>
            </Card>

            <Card title={t.consent}>
              <p>{consentText(lang, v.vacancy.label)}</p>
              {v.consented ? (
                <p>
                  <strong>{t.consented}</strong>
                </p>
              ) : (
                <form method="post" action={action("consent")} className="stack">
                  <label>
                    {t.typeName}
                    <input className="input" name="typedName" required maxLength={120} />
                  </label>
                  <label>
                    <input type="checkbox" name="agree" value="yes" required /> {t.agree}
                  </label>
                  <button type="submit" className="btn btn-secondary">{t.agree}</button>
                </form>
              )}
            </Card>

            <Card title={t.criteria}>
              <CriteriaList set={v.vacancy.criteria} lang={lang} />
              <form method="post" action={action("submit")}>
                <button type="submit" className="btn btn-primary">{t.submit}</button>
              </form>
            </Card>
          </>
        )}

        {(v.status === "started" || v.status === "submitted") && (
          <Card title={t.accommodation}>
            {v.accommodationRequested ? (
              <p>{t.accommodationSent}</p>
            ) : (
              <form method="post" action={action("accommodation")} className="stack">
                <label>
                  {t.accommodationHint}
                  <textarea className="input" name="note" required maxLength={2000} rows={3} />
                </label>
                <button type="submit" className="btn btn-secondary">{t.send}</button>
              </form>
            )}
            <form method="post" action={action("withdraw")}>
              <button type="submit" className="btn btn-ghost">{t.withdraw}</button>
            </form>
          </Card>
        )}
      </div>
    </main>
  );
}
