import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { importPayments } from "@/modules/money";
import { assertInWorkspace } from "@/modules/records";

/** 1.5 million characters of CSV; JSON escaping can add up to a third, so the request limit is 2.5 MB. */
const MAX_CSV_CHARS = 1_500_000;
const body = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    /** The file's text: the server parses it and computes its hash. */
    csv: z.string().min(1).max(MAX_CSV_CHARS),
    decisions: z.array(z.object({ row: z.number().int().min(1), resolution: z.enum(["keep", "skip"]) })).max(5000),
  })
  .strict();

/** Record one bank or ledger export, all or nothing. The server parses the file and hashes it. */
export const POST = apiRoute({ params: ["workspaceId", "tenancyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body, { maxBytes: 2_500_000 });
  await assertInWorkspace(supabase, "tenancies", params.tenancyId, params.workspaceId);
  return { body: await importPayments(supabase, params.tenancyId, input, { correlationId }) };
});
