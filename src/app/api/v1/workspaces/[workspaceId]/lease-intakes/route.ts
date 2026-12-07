import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInWorkspace, createPropertyInput, getProperty, propertyLocale, startLeaseIntake, updateProperty } from "@/modules/records";

const body = z
  .object({
    propertyId: z.uuid().nullable(),
    label: z.string().trim().max(120).optional(),
    jurisdictionCode: z.string().regex(/^[A-Z]{2}-[A-Z0-9]{1,3}$/).optional(),
    timezone: z.string().max(64).optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    amendsTenancyId: z.uuid().optional(),
    /** For a new property: the address picked in the maps search, and the money and date format it implies. */
    address: createPropertyInput.pick({ addressLine1: true, locality: true, region: true, postalCode: true, countryCode: true }).strict().optional(),
    locale: propertyLocale,
  })
  .strict();

/** Start bringing in a lease: for an existing property, or creating a minimal one. */
export const POST = apiRoute({ params: ["workspaceId"], mutation: true }, async ({ request, supabase, params, correlationId, idempotencyKey }) => {
  const input = await readJson(request, body);
  // The database checks membership and role, and that the property (and any
  // amended tenancy) belong to this workspace; a foreign id is a 404.
  if (input.amendsTenancyId) await assertInWorkspace(supabase, "tenancies", input.amendsTenancyId, params.workspaceId, input.propertyId ?? undefined);
  const intake = await startLeaseIntake(supabase, params.workspaceId, input, { correlationId, idempotencyKey });
  if (intake.createsProperty && (input.address || input.locale)) {
    // start_lease_intake creates a minimal property; the address and format
    // follow through the ordinary property command (skipped on a replay).
    const property = await getProperty(supabase, params.workspaceId, intake.propertyId);
    const address = input.address ?? {};
    const pending = Object.entries({ ...address, locale: input.locale }).filter(
      ([k, v]) => v !== undefined && v !== (property as unknown as Record<string, unknown>)[k],
    );
    if (pending.length) {
      await updateProperty(supabase, params.workspaceId, property.id, { expectedVersion: property.version, ...address, locale: input.locale }, { correlationId });
    }
  }
  return { status: 201, body: { intake } };
});
