import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { CONDITION_KINDS, NON_SCREENING_REASONS, decideApplication, evaluateApplication, resolveAccommodation, setFact } from "@/modules/screening";

const factValue = z.union([z.number().finite(), z.boolean(), z.array(z.iso.date()).max(20)]);
const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("fact"), name: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/), value: factValue, confirm: z.boolean(), note: z.string().max(500).optional() }).strict(),
  z.object({ action: z.literal("evaluate"), asOf: z.iso.date() }).strict(),
  z.object({ action: z.literal("resolve_accommodation") }).strict(),
  z.object({
    action: z.literal("decide"),
    outcome: z.enum(["approve", "approve_with_conditions", "deny"]),
    reasonKeys: z.array(z.string().max(40)).max(30),
    nonScreeningReason: z.enum(NON_SCREENING_REASONS).optional(),
    conditions: z.array(z.enum(CONDITION_KINDS)).max(4).optional(),
    departureReason: z.string().max(1000).optional(),
  }).strict(),
]);

/** The owner's work on one application: confirm facts, run the rules, handle an adjustment request, decide. */
export const POST = apiRoute({ params: ["workspaceId", "applicationId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  const meta = { correlationId };
  switch (input.action) {
    case "fact":
      await setFact(supabase, params.applicationId, { name: input.name, value: input.value, confirm: input.confirm, ...(input.note ? { note: input.note } : {}) }, meta);
      break;
    case "evaluate":
      await evaluateApplication(supabase, params.applicationId, input.asOf, meta);
      break;
    case "resolve_accommodation":
      await resolveAccommodation(supabase, params.applicationId, meta);
      break;
    case "decide":
      await decideApplication(supabase, params.applicationId, {
        outcome: input.outcome, reasonKeys: input.reasonKeys,
        ...(input.nonScreeningReason ? { nonScreeningReason: input.nonScreeningReason } : {}),
        ...(input.conditions ? { conditions: input.conditions } : {}),
        ...(input.departureReason ? { departureReason: input.departureReason } : {}),
      }, meta);
      break;
  }
  return { body: { ok: true } };
});
