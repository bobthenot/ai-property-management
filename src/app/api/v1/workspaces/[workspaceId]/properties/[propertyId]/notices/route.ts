import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { draftBroadcast } from "@/modules/notices";
import { getProperty } from "@/modules/records";

const body = z.object({
  template: z.string().min(1).max(40),
  values: z.record(z.string().max(40), z.string().max(400)),
  languages: z.array(z.enum(["en", "es"])).min(1).max(2),
  audience: z.object({ scope: z.enum(["property", "spaces", "tenancies"]), ids: z.array(z.uuid()).max(200).optional() }).strict(),
  urgent: z.boolean(),
}).strict();

/** Drafts a notice to tenants. Nothing is sent until the owner approves the exact texts. */
export const POST = apiRoute({ params: ["workspaceId", "propertyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  const property = await getProperty(supabase, params.workspaceId, params.propertyId);
  const r = await draftBroadcast(supabase, { propertyId: params.propertyId, timezone: property.timezone, ...input }, { correlationId });
  return { status: 201, body: r };
});
