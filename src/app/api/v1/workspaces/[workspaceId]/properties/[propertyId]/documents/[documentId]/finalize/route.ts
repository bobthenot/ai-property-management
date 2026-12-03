import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInPropertyScope, finalizeLeaseUpload, getProperty } from "@/modules/records";

const body = z.object({
  tenancyLabel: z.string().trim().min(1, 'Name the tenancy, for example "Unit 3, 2026".').max(120),
  title: z.string().trim().max(200).optional(),
});

/** Finalise a direct upload: the object must be at the reserved key, written by the caller. Idempotent. */
export const POST = apiRoute({ params: ["workspaceId", "propertyId", "documentId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  await assertInPropertyScope(supabase, "documents", params.documentId, params.workspaceId, params.propertyId);
  const input = await readJson(request, body);
  const result = await finalizeLeaseUpload(
    supabase,
    params.documentId,
    { tenancyLabel: input.tenancyLabel, ...(input.title ? { title: input.title } : {}) },
    { correlationId },
  );
  return { status: 202, body: result };
});
