import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { importPayments } from "@/modules/money";
import { assertInWorkspace } from "@/modules/records";

const row = z.object({
  row: z.number().int().min(1),
  receivedOn: z.iso.date(),
  amountMinor: z.number().int().min(1),
  reference: z.string().max(200),
  transactionId: z.string().max(120).nullable(),
  similarity: z.enum(["none", "in_file", "existing"]),
});
const body = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    fileSha256: z.string().regex(/^[0-9a-f]{64}$/),
    rowCount: z.number().int().min(0).max(5000),
    rows: z.array(row).max(5000),
    decisions: z.array(z.object({ row: z.number().int().min(1), resolution: z.enum(["keep", "skip"]) })).max(5000),
  })
  .strict();

/** Record the parsed rows of one bank or ledger export, all or nothing. */
export const POST = apiRoute({ params: ["workspaceId", "tenancyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await assertInWorkspace(supabase, "tenancies", params.tenancyId, params.workspaceId);
  return { body: await importPayments(supabase, params.tenancyId, input, { correlationId }) };
});
