import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { approveBroadcast } from "@/modules/notices";

const sha = z.string().regex(/^[0-9a-f]{64}$/);
const body = z.object({ textSha256: z.object({ en: sha.optional(), es: sha.optional() }).strict() }).strict();

/** The owner approves the exact texts shown; each tenant's text is then queued once. */
export const POST = apiRoute({ params: ["workspaceId", "broadcastId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await approveBroadcast(supabase, params.broadcastId, input.textSha256, { correlationId });
  return { body: { ok: true } };
});
