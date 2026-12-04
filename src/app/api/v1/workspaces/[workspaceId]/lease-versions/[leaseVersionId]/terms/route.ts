import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { assertInWorkspace, enterLeaseTerm } from "@/modules/records";

const body = z.object({ fieldKey: z.string().regex(/^[a-z_]{3,40}$/), value: z.unknown(), reason: z.string().trim().min(1).max(500) }).strict();

/** The owner's own value for a term the lease does not state clearly (with a reason; marked owner-entered). */
export const POST = apiRoute({ params: ["workspaceId", "leaseVersionId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "lease_versions", params.leaseVersionId, params.workspaceId);
  await enterLeaseTerm(supabase, params.leaseVersionId, input, { correlationId });
  return { status: 201, body: { ok: true } };
});
