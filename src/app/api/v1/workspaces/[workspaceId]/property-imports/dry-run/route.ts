import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { portability } from "@/modules/records";

const body = z
  .object({
    file: z.unknown(),
    reuseParties: z.record(z.string().max(80), z.uuid()).optional(),
    includeArchived: z.boolean().optional(),
  })
  .strict();

/**
 * Import DRY RUN: validates a portable file and returns the plan an import
 * would run (ordered commands and a ref → new ID map). It writes nothing;
 * POST is used only to carry the file, with the same-origin check that
 * every POST has. Applying a plan is not available.
 */
export const POST = apiRoute({ params: ["workspaceId"], mutation: true }, async ({ request, supabase, user, params }) => {
  const input = await readJson(request, body);
  const plan = await portability.dryRunPropertyImport(supabase, user.id, params.workspaceId, input.file, { reuseParties: input.reuseParties, includeArchived: input.includeArchived });
  return { body: { dryRun: true, applied: false, plan } };
});
