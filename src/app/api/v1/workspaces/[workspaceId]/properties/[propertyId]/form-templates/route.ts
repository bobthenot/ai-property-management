import { z } from "zod";

import { apiRoute, readJson } from "@/lib/api/handler";
import { listFormTemplates, publishFormTemplate, REQUEST_TYPES } from "@/modules/paperwork";
import { getProperty } from "@/modules/records";

const body = z
  .object({
    requestType: z.enum(REQUEST_TYPES),
    language: z.enum(["en", "es"]),
    title: z.string().trim().max(120).optional(),
    agreement: z.string().max(20000).optional(),
  })
  .strict();

/** The forms published for this property, one per request type. */
export const GET = apiRoute({ params: ["workspaceId", "propertyId"] }, async ({ supabase, params }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  return { body: { templates: await listFormTemplates(supabase, params.workspaceId, params.propertyId) } };
});

/** Publishes a new version of a form (the starter text when none is given); the previous one is retired. */
export const POST = apiRoute({ params: ["workspaceId", "propertyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  const input = await readJson(request, body);
  await getProperty(supabase, params.workspaceId, params.propertyId);
  return { status: 201, body: { template: await publishFormTemplate(supabase, params.propertyId, input, { correlationId }) } };
});
