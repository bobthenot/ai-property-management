import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { getProperty } from "@/modules/records";
import { openVacancy } from "@/modules/screening";

const body = z.object({
  label: z.string().trim().min(1).max(120),
  spaceId: z.uuid().nullable().optional(),
  monthlyRent: z.number().int().positive().max(99_999_999),
  availableFrom: z.iso.date(),
}).strict();

/** Opens a vacancy and returns its application link once (only a hash is stored). */
export const POST = apiRoute({ params: ["workspaceId", "propertyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await getProperty(supabase, params.workspaceId, params.propertyId);
  const r = await openVacancy(supabase, {
    propertyId: params.propertyId, spaceId: input.spaceId ?? null, label: input.label,
    monthlyRentMinor: input.monthlyRent, availableFrom: input.availableFrom,
  }, { correlationId });
  return { status: 201, body: { vacancyId: r.vacancyId, link: `/apply/${r.token}` } };
});
