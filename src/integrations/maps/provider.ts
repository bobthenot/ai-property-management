import type { ResolvedAddress } from "@/modules/locale";

/**
 * Address search behind the "Add a property" form. The owner types, picks a
 * suggestion, and the resolved address decides the property's country,
 * currency, date format and time zone (which the owner can still change).
 *
 * Providers: Google Places (live, needs GOOGLE_MAPS_API_KEY) and a fake with
 * synthetic addresses for local runs and tests. The key stays on the server;
 * the browser only talks to our own API.
 */
export interface AddressSuggestion {
  placeId: string;
  /** Full one-line description. */
  text: string;
  /** Street or place name, for the first line of a suggestion. */
  mainText: string;
  /** Locality, region, country. */
  secondaryText: string | null;
}

export interface AddressLookup {
  readonly provider: "google" | "fake";
  /**
   * Suggestions for what the owner has typed. `sessionToken` groups one
   * search and its final pick (Google bills them as one session).
   */
  suggest(input: string, opts: { sessionToken: string; languageCode?: string }): Promise<AddressSuggestion[]>;
  /** Full address details for a picked suggestion. */
  resolve(placeId: string, opts: { sessionToken: string; languageCode?: string }): Promise<ResolvedAddress>;
}

export class AddressLookupError extends Error {
  override name = "AddressLookupError";
  constructor(
    readonly code: "not_found" | "provider_error" | "invalid_response",
    message: string,
  ) {
    super(message);
  }
}
