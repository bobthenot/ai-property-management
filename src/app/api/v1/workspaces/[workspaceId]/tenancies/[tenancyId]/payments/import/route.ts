import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { importPayments } from "@/modules/money";
import { assertInWorkspace } from "@/modules/records";

const MAX_CSV_BYTES = 2 * 1024 * 1024;
const body = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    /** The file's text: the server parses it and computes its hash. */
    csv: z.string().min(1).max(MAX_CSV_BYTES),
    decisions: z.array(z.object({ row: z.number().int().min(1), resolution: z.enum(["keep", "skip"]) })).max(5000),
  })
  .strict();

/** Record one bank or ledger export, all or nothing. The server parses the file and hashes it. */
export const POST = apiRoute({ params: ["workspaceId", "tenancyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body, { maxBytes: MAX_CSV_BYTES + 64 * 1024 });
  await assertInWorkspace(supabase, "tenancies", params.tenancyId, params.workspaceId);
  return { body: await importPayments(supabase, params.tenancyId, input, { correlationId }) };
});
