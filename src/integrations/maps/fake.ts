import type { ResolvedAddress } from "@/modules/locale";

import { AddressLookupError, type AddressLookup, type AddressSuggestion } from "./provider";

/**
 * Synthetic addresses for local runs, previews and tests. No network. The
 * streets are made up; the countries, regions and time zones are real so the
 * defaults they produce are realistic.
 */
export const FAKE_ADDRESSES: ResolvedAddress[] = [
  {
    placeId: "fake-au-nsw-1",
    formattedAddress: "12 Example Street, Newtown NSW 2042, Australia",
    addressLine1: "12 Example Street",
    locality: "Newtown",
    region: "New South Wales",
    regionCode: "NSW",
    postalCode: "2042",
    countryCode: "AU",
    countryName: "Australia",
    timezone: "Australia/Sydney",
  },
  {
    placeId: "fake-es-an-1",
    formattedAddress: "Calle Ejemplo, 7, 41010 Sevilla, España",
    addressLine1: "Calle Ejemplo, 7",
    locality: "Sevilla",
    region: "Andalucía",
    regionCode: "AN",
    postalCode: "41010",
    countryCode: "ES",
    countryName: "España",
    timezone: "Europe/Madrid",
  },
  {
    placeId: "fake-es-md-1",
    formattedAddress: "Calle de Muestra, 21, 28012 Madrid, España",
    addressLine1: "Calle de Muestra, 21",
    locality: "Madrid",
    region: "Comunidad de Madrid",
    regionCode: "MD",
    postalCode: "28012",
    countryCode: "ES",
    countryName: "España",
    timezone: "Europe/Madrid",
  },
  {
    placeId: "fake-us-ca-1",
    formattedAddress: "500 Sample Ave, Oakland, CA 94610, USA",
    addressLine1: "500 Sample Ave",
    locality: "Oakland",
    region: "California",
    regionCode: "CA",
    postalCode: "94610",
    countryCode: "US",
    countryName: "United States",
    timezone: "America/Los_Angeles",
  },
  {
    placeId: "fake-gb-eng-1",
    formattedAddress: "3 Test Road, Bristol BS1 4AA, UK",
    addressLine1: "3 Test Road",
    locality: "Bristol",
    region: "England",
    regionCode: "England",
    postalCode: "BS1 4AA",
    countryCode: "GB",
    countryName: "United Kingdom",
    timezone: "Europe/London",
  },
  {
    placeId: "fake-de-be-1",
    formattedAddress: "Beispielstraße 9, 10115 Berlin, Deutschland",
    addressLine1: "Beispielstraße 9",
    locality: "Berlin",
    region: "Berlin",
    regionCode: "BE",
    postalCode: "10115",
    countryCode: "DE",
    countryName: "Deutschland",
    timezone: "Europe/Berlin",
  },
];

const normalise = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export class FakeAddressLookup implements AddressLookup {
  readonly provider = "fake" as const;
  readonly calls: { op: "suggest" | "resolve"; arg: string; sessionToken: string }[] = [];

  constructor(private readonly addresses: ResolvedAddress[] = FAKE_ADDRESSES) {}

  async suggest(input: string, opts: { sessionToken: string }): Promise<AddressSuggestion[]> {
    this.calls.push({ op: "suggest", arg: input, sessionToken: opts.sessionToken });
    const words = normalise(input).split(/[\s,]+/).filter(Boolean);
    return this.addresses
      .filter((a) => words.every((w) => normalise(a.formattedAddress).includes(w)))
      .slice(0, 5)
      .map((a) => {
        const [main, ...rest] = a.formattedAddress.split(", ");
        return { placeId: a.placeId, text: a.formattedAddress, mainText: main ?? a.formattedAddress, secondaryText: rest.join(", ") || null };
      });
  }

  async resolve(placeId: string, opts: { sessionToken: string }): Promise<ResolvedAddress> {
    this.calls.push({ op: "resolve", arg: placeId, sessionToken: opts.sessionToken });
    const found = this.addresses.find((a) => a.placeId === placeId);
    if (!found) throw new AddressLookupError("not_found", "Place not found");
    return { ...found };
  }
}
