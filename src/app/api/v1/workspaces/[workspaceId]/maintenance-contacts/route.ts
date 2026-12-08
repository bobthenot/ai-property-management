import { apiRoute, readJson } from "@/lib/api/handler";
import { getWorkspace } from "@/modules/records";
import { listVendors, saveVendors, saveVendorsInput } from "@/modules/vendors";

/** The owner's maintenance vendors (the contacts the maintenance agent uses). */
export const GET = apiRoute({ params: ["workspaceId"] }, async ({ supabase, user, params }) => {
  await getWorkspace(supabase, params.workspaceId, user.id);
  return { body: { contacts: await listVendors(supabase, params.workspaceId) } };
});

/** Add or change vendors: one from the form, or a whole upload. All or nothing. */
export const POST = apiRoute(
  { params: ["workspaceId"], mutation: true },
  async ({ request, supabase, params, correlationId }) => {
    // An upload of 200 vendors is well under 256 KB.
    const input = await readJson(request, saveVendorsInput, { maxBytes: 256 * 1024 });
    const contacts = await saveVendors(supabase, params.workspaceId, input, { correlationId });
    return { status: 200, body: { contacts } };
  },
);
