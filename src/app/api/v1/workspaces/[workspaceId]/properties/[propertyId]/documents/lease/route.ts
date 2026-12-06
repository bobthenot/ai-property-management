import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { getProperty, reserveLeaseUpload } from "@/modules/records";

const body = z.object({
  originalName: z.string().max(1024),
  mediaType: z.string().max(100),
  byteSize: z.number().int(),
  sha256: z.string().max(64),
  tenancyLabel: z.string().max(500),
});

/**
 * Reserve a lease upload (JSON only; the file itself goes straight to
 * private storage with the returned signed URL, never through this route).
 * Same-origin only. 201 with an upload ticket, or 200 for a duplicate.
 */
export const POST = apiRoute({ params: ["workspaceId", "propertyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  const input = await readJson(request, body);
  const ticket = await reserveLeaseUpload(supabase, params.propertyId, input, { correlationId });
  return { status: ticket.duplicate ? 200 : 201, body: ticket };
});
