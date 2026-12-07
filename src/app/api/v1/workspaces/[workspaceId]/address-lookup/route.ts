import { z } from "zod";

import { apiRoute } from "@/lib/api/handler";
import { AddressLookupError, addressLookupFromEnv } from "@/integrations/maps";
import { DomainError } from "@/modules/governance";
import { suggestPropertySettings } from "@/modules/locale";
import { getWorkspace } from "@/modules/records";

/**
 * Address search for "Add a property" (members only; the maps key stays on
 * the server).
 *   GET ?q=<typed text>&session=<uuid>        -> { provider, suggestions }
 *   GET ?placeId=<id>&session=<uuid>          -> { provider, address, suggested }
 * `suggested` holds the country, currency, locale, time zone and
 * jurisdiction the form pre-fills; the owner can change them before saving.
 * Without a configured provider the answer is 404 address_lookup_unavailable
 * and the form keeps manual entry.
 */
const query = z.union([
  z.object({ q: z.string().trim().min(3).max(200), session: z.uuid() }),
  z.object({ placeId: z.string().regex(/^[A-Za-z0-9_-]{1,512}$/), session: z.uuid() }),
]);

export const GET = apiRoute({ params: ["workspaceId"] }, async ({ request, supabase, user, params }) => {
  await getWorkspace(supabase, params.workspaceId, user.id);
  const lookup = addressLookupFromEnv();
  if (!lookup) throw new DomainError(404, "address_lookup_unavailable");

  const parsed = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) throw new DomainError(422, "validation_failed");
  const languageCode = request.headers.get("accept-language")?.split(",")[0]?.trim() || undefined;

  try {
    if ("q" in parsed.data) {
      const suggestions = await lookup.suggest(parsed.data.q, { sessionToken: parsed.data.session, languageCode });
      return { body: { provider: lookup.provider, suggestions } };
    }
    const address = await lookup.resolve(parsed.data.placeId, { sessionToken: parsed.data.session, languageCode });
    return { body: { provider: lookup.provider, address, suggested: suggestPropertySettings(address) } };
  } catch (error) {
    if (error instanceof AddressLookupError) {
      throw error.code === "not_found" ? new DomainError(404, "not_found") : new DomainError(503, "address_lookup_failed");
    }
    throw error;
  }
});
