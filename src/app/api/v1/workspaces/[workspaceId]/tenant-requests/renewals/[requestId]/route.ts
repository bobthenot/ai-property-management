import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { answerRenewal } from "@/modules/tenant-requests";

const body = z.object({ status: z.enum(["offered", "not_renewing", "withdrawn"]), note: z.string().trim().min(1).max(500).nullable().optional() }).strict();

/** The owner answers a tenant's renewal request. */
export const POST = apiRoute({ params: ["workspaceId", "requestId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await answerRenewal(supabase, params.requestId, input.status, input.note ?? null, { correlationId });
  return { body: { ok: true } };
});
