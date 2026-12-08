import type { ResolvedAddress } from "@/modules/locale";
import { singleTimezoneFor } from "@/modules/locale";

import { AddressLookupError, type AddressLookup, type AddressSuggestion } from "./provider";

/**
 * Google Places API (New): Autocomplete + Place Details, sharing one session
 * token so a search and its pick are billed as one session. For countries
 * with more than one time zone (US, AU, ES, ...) the Time Zone API turns the
 * place's coordinates into an IANA zone. Coordinates are used only for that
 * call and are not stored (Google's terms limit caching them); the place id
 * may be stored.
 *
 * Enable "Places API (New)" and "Time Zone API" on the key, and restrict the
 * key to those two APIs. The key is server-only (GOOGLE_MAPS_API_KEY).
 */

type Fetch = typeof fetch;

interface Component {
  longText?: string;
  shortText?: string;
  types?: string[];
}

interface PlaceDetails {
  id?: string;
  formattedAddress?: string;
  addressComponents?: Component[];
  location?: { latitude?: number; longitude?: number };
}

const PLACES = "https://places.googleapis.com/v1";
const TIMEZONE = "https://maps.googleapis.com/maps/api/timezone/json";
const TIMEOUT_MS = 5000;

/** Countries that write the house number before the street. */
const NUMBER_FIRST = new Set(["AU", "NZ", "US", "CA", "GB", "IE", "FR", "ZA", "IN", "SG", "PH", "MY", "HK", "IL", "SA", "AE", "TH", "LU", "MC"]);
/** Countries that write "Street, number". */
const COMMA_NUMBER = new Set(["ES", "IT", "PT", "BR", "MX", "AR", "CO", "CL", "PE", "UY", "VE", "EC", "BO", "PY"]);

export function streetLine(countryCode: string, number: string | null, route: string | null, premise: string | null): string | null {
  let street: string | null;
  if (!route) street = number;
  else if (!number) street = route;
  else if (NUMBER_FIRST.has(countryCode)) street = `${number} ${route}`;
  else if (COMMA_NUMBER.has(countryCode)) street = `${route}, ${number}`;
  else street = `${route} ${number}`;
  if (premise && street) return `${premise}, ${street}`;
  return premise ?? street;
}

export function addressFromPlace(place: PlaceDetails, timezone: string | null): ResolvedAddress {
  const components = place.addressComponents ?? [];
  const find = (type: string) => components.find((c) => c.types?.includes(type));
  const country = find("country");
  const countryCode = country?.shortText?.toUpperCase();
  if (!place.id || !countryCode || !/^[A-Z]{2}$/.test(countryCode)) {
    throw new AddressLookupError("invalid_response", "The place has no country");
  }
  const region = find("administrative_area_level_1");
  const unit = find("subpremise")?.longText ?? null;
  const premise = find("premise")?.longText ?? null;
  const line = streetLine(countryCode, find("street_number")?.longText ?? null, find("route")?.longText ?? null, premise);
  return {
    placeId: place.id,
    formattedAddress: place.formattedAddress ?? "",
    addressLine1: unit && line ? `${unit}/${line}` : line,
    locality: (find("locality") ?? find("postal_town") ?? find("sublocality") ?? find("administrative_area_level_2"))?.longText ?? null,
    region: region?.longText ?? null,
    regionCode: region?.shortText ?? null,
    postalCode: find("postal_code")?.longText ?? null,
    countryCode,
    countryName: country?.longText ?? null,
    timezone,
  };
}

export class GooglePlacesLookup implements AddressLookup {
  readonly provider = "google" as const;

  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: Fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (!apiKey.trim()) throw new Error("GooglePlacesLookup needs an API key");
  }

  private async call(url: string, init: RequestInit): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    } catch {
      throw new AddressLookupError("provider_error", "Maps provider unreachable");
    }
    if (res.status === 404) throw new AddressLookupError("not_found", "Place not found");
    if (!res.ok) throw new AddressLookupError("provider_error", `Maps provider answered ${res.status}`);
    try {
      return await res.json();
    } catch {
      throw new AddressLookupError("invalid_response", "Maps provider sent invalid JSON");
    }
  }

  async suggest(input: string, opts: { sessionToken: string; languageCode?: string }): Promise<AddressSuggestion[]> {
    const body = await this.call(`${PLACES}/places:autocomplete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": this.apiKey,
        "X-Goog-FieldMask": "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat",
      },
      body: JSON.stringify({
        input,
        sessionToken: opts.sessionToken,
        // Street addresses and buildings, not businesses or regions.
        includedPrimaryTypes: ["street_address", "premise", "subpremise", "route"],
        ...(opts.languageCode ? { languageCode: opts.languageCode } : {}),
      }),
    });
    const suggestions = (body as { suggestions?: { placePrediction?: Record<string, unknown> }[] }).suggestions ?? [];
    return suggestions.flatMap((s) => {
      const p = s.placePrediction as
        | { placeId?: string; text?: { text?: string }; structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } } }
        | undefined;
      if (!p?.placeId || !p.text?.text) return [];
      return [
        {
          placeId: p.placeId,
          text: p.text.text,
          mainText: p.structuredFormat?.mainText?.text ?? p.text.text,
          secondaryText: p.structuredFormat?.secondaryText?.text ?? null,
        },
      ];
    });
  }

  async resolve(placeId: string, opts: { sessionToken: string; languageCode?: string }): Promise<ResolvedAddress> {
    if (!/^[A-Za-z0-9_-]{1,512}$/.test(placeId)) throw new AddressLookupError("not_found", "Invalid place id");
    const qs = new URLSearchParams({ sessionToken: opts.sessionToken, ...(opts.languageCode ? { languageCode: opts.languageCode } : {}) });
    const place = (await this.call(`${PLACES}/places/${placeId}?${qs}`, {
      method: "GET",
      headers: { "X-Goog-Api-Key": this.apiKey, "X-Goog-FieldMask": "id,formattedAddress,addressComponents,location" },
    })) as PlaceDetails;
    const countryCode = place.addressComponents?.find((c) => c.types?.includes("country"))?.shortText ?? "";
    const timezone = singleTimezoneFor(countryCode) ?? (await this.timezoneAt(place.location));
    return addressFromPlace(place, timezone);
  }

  /** IANA zone at a point, or null if unknown (the owner then picks it). */
  private async timezoneAt(location: PlaceDetails["location"]): Promise<string | null> {
    if (typeof location?.latitude !== "number" || typeof location.longitude !== "number") return null;
    const qs = new URLSearchParams({
      location: `${location.latitude},${location.longitude}`,
      timestamp: String(Math.floor(this.now().getTime() / 1000)),
      key: this.apiKey,
    });
    try {
      const body = (await this.call(`${TIMEZONE}?${qs}`, { method: "GET" })) as { status?: string; timeZoneId?: string };
      return body.status === "OK" && body.timeZoneId ? body.timeZoneId : null;
    } catch {
      return null;
    }
  }
}
