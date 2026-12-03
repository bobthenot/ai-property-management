import type { TenancyTerms } from "./terms";

/**
 * Onboarding plan (Priority 1, step 5): the ordered, typed commands that
 * establish the property, parties and tenancy from confirmed terms. Each
 * step names the command that will perform it. Steps marked
 * `availability: "m1"` use commands that exist today; `"consolidation"` steps
 * need the tenancy commands from the consolidated schema (Phase 2). Nothing
 * here writes: execution goes through the authorized command layer.
 */

export interface ExistingProperty {
  id: string;
  label: string;
  addressLine1: string | null;
  locality: string | null;
  jurisdictionCode: string;
  currency: string;
}

export interface OnboardingContext {
  workspaceId: string;
  /** Chosen by the owner on the upload screen; never inferred from the document. */
  jurisdictionCode: string | null;
  timezone: string | null;
  currency: string | null;
  sourceDocumentId: string;
  existingProperties: ExistingProperty[];
}

export type PlanStep =
  | { op: "use_existing_property"; propertyId: string; label: string; availability: "m1" }
  | { op: "create_property"; ref: "property"; label: string; jurisdictionCode: string; timezone: string; currency: string; addressLine1: string; availability: "m1"; command: "create_property" }
  | { op: "create_party"; ref: string; kind: "person" | "organization"; displayName: string; availability: "m1"; command: "create_party" }
  | { op: "link_property_party"; partyRef: string; role: "landlord" | "agency"; availability: "m1"; command: "link_property_party" }
  | { op: "create_tenancy"; ref: "tenancy"; label: string; startOn: string; endOn: string | null; availability: "consolidation"; command: "create_tenancy" }
  | { op: "add_tenancy_participant"; partyRef: string; role: "leaseholder" | "co_tenant"; availability: "consolidation"; command: "add_tenancy_participant" }
  | { op: "record_lease_version"; versionNo: 1; status: "verified"; sourceDocumentId: string; terms: TenancyTerms; availability: "consolidation"; command: "record_lease_version" };

export type PlanBlocker = "jurisdiction_required" | "timezone_required" | "currency_required" | "currency_mismatch";

export interface OnboardingPlan {
  steps: PlanStep[];
  blockers: PlanBlocker[];
  matchedPropertyId: string | null;
}

/** Address normalisation for matching an existing property (never fuzzy beyond case, spacing and punctuation). */
export function normalizeAddress(s: string): string {
  return s.toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
}

export function planOnboarding(terms: TenancyTerms, ctx: OnboardingContext): OnboardingPlan {
  const steps: PlanStep[] = [];
  const blockers: PlanBlocker[] = [];
  const address = terms.premisesAddress.value;

  const match = ctx.existingProperties.find((p) => {
    const known = normalizeAddress([p.addressLine1, p.locality].filter(Boolean).join(" "));
    return known.length > 0 && normalizeAddress(address).startsWith(known);
  });

  if (match) {
    steps.push({ op: "use_existing_property", propertyId: match.id, label: match.label, availability: "m1" });
    if (match.currency !== terms.rent.value.amount.currency) blockers.push("currency_mismatch");
  } else {
    if (!ctx.jurisdictionCode) blockers.push("jurisdiction_required");
    if (!ctx.timezone) blockers.push("timezone_required");
    if (!ctx.currency) blockers.push("currency_required");
    else if (ctx.currency !== terms.rent.value.amount.currency) blockers.push("currency_mismatch");
    steps.push({
      op: "create_property",
      ref: "property",
      label: address.split(",")[0]!.trim().slice(0, 120),
      jurisdictionCode: ctx.jurisdictionCode ?? "",
      timezone: ctx.timezone ?? "",
      currency: ctx.currency ?? "",
      addressLine1: address.slice(0, 200),
      availability: "m1",
      command: "create_property",
    });
  }

  for (const [i, name] of (terms.landlordNames?.value ?? []).entries()) {
    steps.push({ op: "create_party", ref: `landlord-${i}`, kind: "person", displayName: name, availability: "m1", command: "create_party" });
    steps.push({ op: "link_property_party", partyRef: `landlord-${i}`, role: "landlord", availability: "m1", command: "link_property_party" });
  }
  if (terms.managingAgent) {
    steps.push({ op: "create_party", ref: "agent", kind: "organization", displayName: terms.managingAgent.value, availability: "m1", command: "create_party" });
    steps.push({ op: "link_property_party", partyRef: "agent", role: "agency", availability: "m1", command: "link_property_party" });
  }

  const tenants = terms.tenantNames.value;
  steps.push({
    op: "create_tenancy",
    ref: "tenancy",
    label: `${tenants.join(" & ")}`.slice(0, 120),
    startOn: terms.startOn.value,
    endOn: terms.endOn?.value ?? null,
    availability: "consolidation",
    command: "create_tenancy",
  });
  for (const [i, name] of tenants.entries()) {
    steps.push({ op: "create_party", ref: `tenant-${i}`, kind: "person", displayName: name, availability: "m1", command: "create_party" });
    steps.push({ op: "add_tenancy_participant", partyRef: `tenant-${i}`, role: i === 0 ? "leaseholder" : "co_tenant", availability: "consolidation", command: "add_tenancy_participant" });
  }
  steps.push({ op: "record_lease_version", versionNo: 1, status: "verified", sourceDocumentId: ctx.sourceDocumentId, terms, availability: "consolidation", command: "record_lease_version" });

  return { steps, blockers, matchedPropertyId: match?.id ?? null };
}
