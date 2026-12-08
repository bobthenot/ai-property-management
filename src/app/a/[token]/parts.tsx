import type { CriteriaSet, Lang } from "@/modules/screening";
import { docLabel } from "@/modules/screening";

export function formatRent(minor: number, currency: string, lang: Lang): string {
  return new Intl.NumberFormat(lang === "es" ? "es-ES" : "en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(minor / 100);
}

/** The published criteria, as every applicant sees them. */
export function CriteriaList({ set, lang }: { set: CriteriaSet; lang: Lang }) {
  const es = lang === "es";
  return (
    <div className="stack">
      <ul>
        {set.criteria.map((c) => (
          <li key={c.key}>{c.label}</li>
        ))}
      </ul>
      {set.requiredDocuments.length > 0 && (
        <p className="muted">
          {es ? "Documentos necesarios: " : "Documents needed: "}
          {set.requiredDocuments.map((d) => docLabel(d, lang)).join(", ")}.
        </p>
      )}
      {set.conditions.length > 0 && (
        <p className="muted">
          {es ? "Si algún criterio no se cumple, el propietario puede ofrecer: " : "If a criterion isn't met, the landlord may offer: "}
          {set.conditions.map((c) => c.label).join("; ")}.
        </p>
      )}
      {set.notes && <p className="muted">{set.notes}</p>}
    </div>
  );
}
