import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInWorkspace, recordSpaceRight } from "@/modules/records";

const body = z.object({ spaceId: z.uuid(), kind: z.enum(["exclusive", "shared"]), effectiveFrom: z.iso.date().optional() }).strict();

/** Record that an agreement gives exclusive or shared use of a space (co-living). Decides who a problem affects, never who pays. */
export const POST = apiRoute({ params: ["workspaceId", "tenancyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "tenancies", params.tenancyId, params.workspaceId);
  return { status: 201, body: { right: await recordSpaceRight(supabase, params.tenancyId, input, { correlationId }) } };
});
