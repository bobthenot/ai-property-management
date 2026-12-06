import { tenancy as t } from "@/modules/records";

/** Builds the synthetic NSW tenancy (or the co-living room agreement) through the real onboarding path. */
export function onboardedTenancy(which: "nsw" | "room", jurisdictionCode = which === "nsw" ? "AU-NSW" : "ES-MD"): t.TenancyRecord {
  const terms = which === "nsw" ? t.nswLeaseExtraction() : t.coLivingRoomExtraction();
  const compiled = t.compileTerms(t.confirmAllFound(t.buildReview({ documentId: `doc-${which}`, extractedAt: "2026-12-03T09:00:00Z", terms })), "2026-12-03T09:00:00Z");
  if (!compiled.ok) throw new Error("fixture terms did not compile");
  return t.establishTenancy({
    id: `ten-${which}`,
    propertyId: `prop-${which}`,
    jurisdictionCode,
    versionId: `v1-${which}`,
    terms: compiled.terms,
    sourceDocumentId: `doc-${which}`,
    participants: compiled.terms.tenantNames.value.map((name, i) => ({ partyId: `party-${which}-${i}`, name, role: i === 0 ? "leaseholder" : "co_tenant" })),
    establishedOn: "2026-12-03",
  });
}
