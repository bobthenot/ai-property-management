import type { UserClient } from "./local";

/**
 * Settles every essential term of a proposed lease version with owner-entered
 * values (enter_lease_term) and activates the tenancy. For tests whose
 * subject is not the review itself. Synthetic values only.
 */
export interface EssentialTerms {
  tenantNames: string[];
  premises: string;
  termType: "fixed" | "periodic";
  start: string;
  end?: string;
  rentMinor: number;
  currency: string;
  frequency: "weekly" | "fortnightly" | "monthly";
  dueDay: string;
}

export async function enterTerms(client: UserClient, leaseVersionId: string, t: EssentialTerms, skip: string[] = []): Promise<void> {
  const values: Record<string, unknown> = {
    tenant_names: t.tenantNames,
    premises_address: t.premises,
    term_type: t.termType,
    lease_start: t.start,
    ...(t.end ? { lease_end: t.end } : {}),
    rent_amount: { amount_minor: t.rentMinor, currency: t.currency },
    rent_frequency: t.frequency,
    rent_due_day: t.dueDay,
  };
  for (const [key, value] of Object.entries(values)) {
    if (skip.includes(key)) continue;
    const r = await client.rpc("enter_lease_term", { p_lease_version_id: leaseVersionId, p_field_key: key, p_value: value as never, p_reason: "Synthetic test value" });
    if (r.error) throw new Error(`enter_lease_term ${key}: ${r.error.message}`);
  }
}

export async function activate(client: UserClient, leaseVersionId: string, scope?: "whole_property" | "part") {
  const { data: lv, error } = await client.from("lease_versions").select("tenancy_id").eq("id", leaseVersionId).single();
  if (error || !lv) throw new Error(`lease version ${leaseVersionId}: ${error?.message}`);
  const { data: t } = await client.from("tenancies").select("version").eq("id", lv.tenancy_id).single();
  return client.rpc("activate_tenancy", {
    p_lease_version_id: leaseVersionId,
    p_expected_tenancy_version: t!.version,
    ...(scope ? { p_scope: scope } : {}),
  });
}
