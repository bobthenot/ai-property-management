import { countryDefaults, singleTimezoneFor } from "./countries";
import { FALLBACK_LOCALE } from "./format";

/** An address picked from the maps search, reduced to what a property needs. */
export interface ResolvedAddress {
  /** The provider's id for the place (kept so a later lookup can refer to it). */
  placeId: string;
  formattedAddress: string;
  addressLine1: string | null;
  locality: string | null;
  /** Region name as written locally ("New South Wales", "Andalucía"). */
  region: string | null;
  /** Region code as the provider abbreviates it ("NSW", "AN", "CA"), when it has one. */
  regionCode: string | null;
  postalCode: string | null;
  /** ISO 3166-1 alpha-2. */
  countryCode: string;
  countryName: string | null;
  /** IANA time zone at the address, when the provider gives one. */
  timezone: string | null;
}

/** What the "Add a property" form pre-fills from an address. The owner can change any of it before saving. */
export interface SuggestedPropertySettings {
  countryCode: string;
  currency: string | null;
  locale: string;
  timezone: string | null;
  /** ISO 3166-2 code, or null when the region could not be mapped (the owner picks one). */
  jurisdictionCode: string | null;
}

/** Region names whose provider abbreviation is not an ISO 3166-2 suffix. */
const REGION_ALIASES: Record<string, Record<string, string>> = {
  GB: { England: "ENG", Scotland: "SCT", Wales: "WLS", "Northern Ireland": "NIR" },
};

const ISO_SUBDIVISION = /^[A-Z]{2}-[A-Z0-9]{1,3}$/;

export function jurisdictionFor(address: Pick<ResolvedAddress, "countryCode" | "region" | "regionCode">): string | null {
  const cc = address.countryCode.toUpperCase();
  const alias = address.region ? REGION_ALIASES[cc]?.[address.region] : undefined;
  const code = alias ?? address.regionCode?.toUpperCase().replace(/\s+/g, "") ?? null;
  if (!code) return null;
  const candidate = `${cc}-${code}`;
  return ISO_SUBDIVISION.test(candidate) ? candidate : null;
}

export function suggestPropertySettings(address: ResolvedAddress): SuggestedPropertySettings {
  const country = countryDefaults(address.countryCode);
  return {
    countryCode: address.countryCode.toUpperCase(),
    currency: country?.currency ?? null,
    locale: country?.locale ?? FALLBACK_LOCALE,
    timezone: address.timezone ?? singleTimezoneFor(address.countryCode),
    jurisdictionCode: jurisdictionFor(address),
  };
}
