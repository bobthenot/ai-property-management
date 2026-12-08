import type { CriteriaSet } from "./criteria";
import type { Lang } from "./notices";

/**
 * The questions an applicant answers, derived from the property's published
 * criteria: only what the criteria read is asked, nothing else.
 */
export interface Question {
  fact: string;
  kind: "money" | "number" | "yes_no" | "dates";
  label: string;
  hint?: string;
}

const BUILT_IN: Record<string, { kind: Question["kind"]; en: string; es: string; hintEn?: string; hintEs?: string }> = {
  household_monthly_income: { kind: "money", en: "Total monthly income of everyone applying, before tax", es: "Ingresos mensuales totales de todas las personas solicitantes, antes de impuestos" },
  rental_history_months: { kind: "number", en: "How many months have you rented before?", es: "¿Cuántos meses has alquilado antes?" },
  positive_references: { kind: "number", en: "How many references can you give (previous landlords or employers)?", es: "¿Cuántas referencias puedes dar (caseros o empleadores anteriores)?" },
  occupants: { kind: "number", en: "How many people will live in the home?", es: "¿Cuántas personas vivirán en la vivienda?" },
  eviction_order_dates: {
    kind: "dates",
    en: "Dates of any eviction orders against you",
    es: "Fechas de cualquier orden de desahucio contra ti",
    hintEn: "As YYYY-MM-DD, separated by commas. Leave empty if none.",
    hintEs: "Como AAAA-MM-DD, separadas por comas. Déjalo vacío si no hay ninguna.",
  },
};

const humanise = (fact: string) => fact.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export function applicantQuestions(set: CriteriaSet, lang: Lang): Question[] {
  const out = new Map<string, Question>();
  for (const c of set.criteria) {
    const facts =
      c.kind === "income_multiple" ? ["household_monthly_income"]
        : c.kind === "rental_history_months" ? ["rental_history_months"]
          : c.kind === "no_eviction_orders" ? ["eviction_order_dates"]
            : c.kind === "references" ? ["positive_references"]
              : c.kind === "max_occupants" ? ["occupants"]
                : [c.fact];
    for (const f of facts) {
      if (out.has(f)) continue;
      const b = BUILT_IN[f];
      if (b) {
        const hint = lang === "es" ? b.hintEs : b.hintEn;
        out.set(f, { fact: f, kind: b.kind, label: lang === "es" ? b.es : b.en, ...(hint ? { hint } : {}) });
      } else if (c.kind === "fact_number" || c.kind === "fact_yes_no") {
        out.set(f, { fact: f, kind: c.kind === "fact_yes_no" ? "yes_no" : "number", label: c.label || humanise(f) });
      }
    }
  }
  return [...out.values()];
}

/** Reads one answer from a form value. Money is typed in whole or decimal units and stored in minor units. */
export function parseAnswer(q: Question, raw: string): number | boolean | string[] | undefined {
  const v = raw.trim();
  if (q.kind === "yes_no") return v === "yes" ? true : v === "no" ? false : undefined;
  if (q.kind === "dates") {
    if (!v) return [];
    const dates = v.split(/[,\s]+/).filter(Boolean);
    return dates.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) ? dates.slice(0, 20) : undefined;
  }
  if (!v) return undefined;
  const n = Number(v.replace(/[^\d.]/g, ""));
  if (!Number.isFinite(n) || n < 0 || n > 1e9) return undefined;
  return q.kind === "money" ? Math.round(n * 100) : Math.round(n);
}

export const DOC_LABELS: Record<string, { en: string; es: string }> = {
  photo_id: { en: "Photo ID", es: "Documento de identidad con foto" },
  proof_of_income: { en: "Proof of income (pay slips, contract or bank statement)", es: "Justificante de ingresos (nóminas, contrato o extracto bancario)" },
  reference_letter: { en: "Reference letter", es: "Carta de referencia" },
  other: { en: "Other document", es: "Otro documento" },
};

export function docLabel(type: string, lang: Lang): string {
  return DOC_LABELS[type]?.[lang] ?? humanise(type);
}
