import { describe, expect, it, vi } from "vitest";

import { addressLookupFromEnv, FAKE_ADDRESSES, FakeAddressLookup, GooglePlacesLookup, streetLine } from "@/integrations/maps";
import { jurisdictionFor, suggestPropertySettings } from "@/modules/locale";

const SESSION = "11111111-2222-4333-8444-555555555555";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A Place Details answer for a made-up address in Seville. */
const SEVILLE = {
  id: "ChIJfake-seville",
  formattedAddress: "Calle Ejemplo, 7, 41010 Sevilla, España",
  location: { latitude: 37.38, longitude: -6.0 },
  addressComponents: [
    { longText: "7", shortText: "7", types: ["street_number"] },
    { longText: "Calle Ejemplo", shortText: "C. Ejemplo", types: ["route"] },
    { longText: "Sevilla", shortText: "Sevilla", types: ["locality", "political"] },
    { longText: "Sevilla", shortText: "SE", types: ["administrative_area_level_2", "political"] },
    { longText: "Andalucía", shortText: "AN", types: ["administrative_area_level_1", "political"] },
    { longText: "España", shortText: "ES", types: ["country", "political"] },
    { longText: "41010", shortText: "41010", types: ["postal_code"] },
  ],
};

describe("property settings from an address", () => {
  it.each([
    ["fake-au-nsw-1", { countryCode: "AU", currency: "AUD", locale: "en-AU", timezone: "Australia/Sydney", jurisdictionCode: "AU-NSW" }],
    ["fake-es-an-1", { countryCode: "ES", currency: "EUR", locale: "es-ES", timezone: "Europe/Madrid", jurisdictionCode: "ES-AN" }],
    ["fake-es-md-1", { countryCode: "ES", currency: "EUR", locale: "es-ES", timezone: "Europe/Madrid", jurisdictionCode: "ES-MD" }],
    ["fake-us-ca-1", { countryCode: "US", currency: "USD", locale: "en-US", timezone: "America/Los_Angeles", jurisdictionCode: "US-CA" }],
    ["fake-gb-eng-1", { countryCode: "GB", currency: "GBP", locale: "en-GB", timezone: "Europe/London", jurisdictionCode: "GB-ENG" }],
    ["fake-de-be-1", { countryCode: "DE", currency: "EUR", locale: "de-DE", timezone: "Europe/Berlin", jurisdictionCode: "DE-BE" }],
  ])("%s", (placeId, expected) => {
    const address = FAKE_ADDRESSES.find((a) => a.placeId === placeId)!;
    expect(suggestPropertySettings(address)).toEqual(expected);
  });

  it("leaves the jurisdiction to the owner when the region has no usable code", () => {
    expect(jurisdictionFor({ countryCode: "FR", region: "Île-de-France", regionCode: "Île-de-France" })).toBeNull();
    expect(jurisdictionFor({ countryCode: "AU", region: null, regionCode: null })).toBeNull();
  });

  it("fills the time zone from the country when the provider gives none and there is only one", () => {
    const s = suggestPropertySettings({ ...FAKE_ADDRESSES[0]!, countryCode: "FR", region: null, regionCode: null, timezone: null });
    expect(s.timezone).toBe("Europe/Paris");
    expect(s.jurisdictionCode).toBeNull();
  });
});

describe("street line", () => {
  it("follows the country's order", () => {
    expect(streetLine("AU", "12", "Example Street", null)).toBe("12 Example Street");
    expect(streetLine("ES", "7", "Calle Ejemplo", null)).toBe("Calle Ejemplo, 7");
    expect(streetLine("DE", "9", "Beispielstraße", null)).toBe("Beispielstraße 9");
    expect(streetLine("US", null, "Main St", null)).toBe("Main St");
    expect(streetLine("GB", "3", "Test Road", "Rose Court")).toBe("Rose Court, 3 Test Road");
  });
});

describe("FakeAddressLookup", () => {
  it("matches typed words, ignoring accents and case", async () => {
    const f = new FakeAddressLookup();
    const s = await f.suggest("calle ejemplo SEVILLA", { sessionToken: SESSION });
    expect(s.map((x) => x.placeId)).toEqual(["fake-es-an-1"]);
    expect(s[0]!.mainText).toBe("Calle Ejemplo");
    expect((await f.suggest("beispielstrasse", { sessionToken: SESSION })).length).toBe(0);
    expect((await f.suggest("beispielstraße", { sessionToken: SESSION })).length).toBe(1);
  });

  it("resolves a picked place and refuses unknown ones", async () => {
    const f = new FakeAddressLookup();
    expect((await f.resolve("fake-us-ca-1", { sessionToken: SESSION })).countryCode).toBe("US");
    await expect(f.resolve("nope", { sessionToken: SESSION })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("GooglePlacesLookup", () => {
  it("sends autocomplete with the key in a header, a field mask and the session token", async () => {
    const fetchMock = vi.fn(async () =>
      json({
        suggestions: [
          { placePrediction: { placeId: "p1", text: { text: "Calle Ejemplo, 7, Sevilla, España" }, structuredFormat: { mainText: { text: "Calle Ejemplo, 7" }, secondaryText: { text: "Sevilla, España" } } } },
          { queryPrediction: { text: { text: "ignored" } } },
        ],
      }),
    );
    const g = new GooglePlacesLookup("test-key", fetchMock as unknown as typeof fetch);
    const out = await g.suggest("calle ejemplo 7", { sessionToken: SESSION, languageCode: "es" });
    expect(out).toEqual([{ placeId: "p1", text: "Calle Ejemplo, 7, Sevilla, España", mainText: "Calle Ejemplo, 7", secondaryText: "Sevilla, España" }]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://places.googleapis.com/v1/places:autocomplete");
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Goog-Api-Key"]).toBe("test-key");
    expect(headers["X-Goog-FieldMask"]).toContain("suggestions.placePrediction.placeId");
    expect(url).not.toContain("test-key");
    expect(JSON.parse(init.body as string)).toMatchObject({ input: "calle ejemplo 7", sessionToken: SESSION, languageCode: "es" });
  });

  it("resolves details and asks the Time Zone API only for countries with several zones", async () => {
    const fetchMock = vi.fn(async (url: string) => (url.startsWith("https://maps.googleapis.com/maps/api/timezone/json") ? json({ status: "OK", timeZoneId: "Europe/Madrid" }) : json(SEVILLE)));
    const g = new GooglePlacesLookup("test-key", fetchMock as unknown as typeof fetch, () => new Date("2026-12-07T00:00:00Z"));
    const a = await g.resolve("ChIJfake-seville", { sessionToken: SESSION });
    expect(a).toEqual({
      placeId: "ChIJfake-seville",
      formattedAddress: "Calle Ejemplo, 7, 41010 Sevilla, España",
      addressLine1: "Calle Ejemplo, 7",
      locality: "Sevilla",
      region: "Andalucía",
      regionCode: "AN",
      postalCode: "41010",
      countryCode: "ES",
      countryName: "España",
      timezone: "Europe/Madrid",
    });
    const urls = fetchMock.mock.calls.map((c) => c[0] as string);
    expect(urls[0]).toBe(`https://places.googleapis.com/v1/places/ChIJfake-seville?sessionToken=${SESSION}`);
    expect(urls[1]).toContain("location=37.38%2C-6&timestamp=1796601600");
    expect(suggestPropertySettings(a)).toMatchObject({ currency: "EUR", locale: "es-ES", jurisdictionCode: "ES-AN" });

    const france = { ...SEVILLE, addressComponents: SEVILLE.addressComponents.map((c) => (c.types.includes("country") ? { longText: "France", shortText: "FR", types: ["country"] } : c)) };
    const one = vi.fn(async () => json(france));
    const b = await new GooglePlacesLookup("k", one as unknown as typeof fetch).resolve("x", { sessionToken: SESSION });
    expect(b.timezone).toBe("Europe/Paris");
    expect(one).toHaveBeenCalledTimes(1);
  });

  it("keeps going without a time zone if that lookup fails", async () => {
    const fetchMock = vi.fn(async (url: string) => (url.includes("timezone") ? json({}, 500) : json(SEVILLE)));
    const a = await new GooglePlacesLookup("k", fetchMock as unknown as typeof fetch).resolve("ChIJfake-seville", { sessionToken: SESSION });
    expect(a.timezone).toBeNull();
  });

  it("maps provider failures to typed errors", async () => {
    const g = (res: Response | Error) =>
      new GooglePlacesLookup("k", (async () => {
        if (res instanceof Error) throw res;
        return res;
      }) as unknown as typeof fetch);
    await expect(g(json({}, 404)).resolve("x", { sessionToken: SESSION })).rejects.toMatchObject({ code: "not_found" });
    await expect(g(json({}, 403)).suggest("abc", { sessionToken: SESSION })).rejects.toMatchObject({ code: "provider_error" });
    await expect(g(new Error("offline")).suggest("abc", { sessionToken: SESSION })).rejects.toMatchObject({ code: "provider_error" });
    await expect(g(json({ id: "x", addressComponents: [] })).resolve("x", { sessionToken: SESSION })).rejects.toMatchObject({ code: "invalid_response" });
    await expect(g(json({})).resolve("../etc", { sessionToken: SESSION })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("addressLookupFromEnv", () => {
  it("uses Google with a key, the fake in local/ci/preview, and nothing in staging without a key", () => {
    expect(addressLookupFromEnv({ GOOGLE_MAPS_API_KEY: "k", APP_ENV: "staging" })?.provider).toBe("google");
    expect(addressLookupFromEnv({ APP_ENV: "local" })?.provider).toBe("fake");
    expect(addressLookupFromEnv({ APP_ENV: "ci" })?.provider).toBe("fake");
    expect(addressLookupFromEnv({ APP_ENV: "staging" })).toBeNull();
    expect(addressLookupFromEnv({ APP_ENV: "staging", MAPS_PROVIDER: "fake" })?.provider).toBe("fake");
    expect(addressLookupFromEnv({ APP_ENV: "staging", GOOGLE_MAPS_API_KEY: "  " })).toBeNull();
  });
});
