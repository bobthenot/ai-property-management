import { FakeAddressLookup } from "./fake";
import { GooglePlacesLookup } from "./google";
import type { AddressLookup } from "./provider";

export * from "./provider";
export { FakeAddressLookup, FAKE_ADDRESSES } from "./fake";
export { GooglePlacesLookup, addressFromPlace, streetLine } from "./google";

/**
 * Which address search this deployment uses:
 * - GOOGLE_MAPS_API_KEY set: Google Places (the key never reaches the browser);
 * - otherwise, local, ci and preview use the fake with synthetic addresses;
 * - otherwise (staging without a key): none, and the form falls back to
 *   typing the address and choosing country settings by hand.
 */
export function addressLookupFromEnv(env: Record<string, string | undefined> = process.env): AddressLookup | null {
  const key = env.GOOGLE_MAPS_API_KEY?.trim();
  if (key) return new GooglePlacesLookup(key);
  if (env.MAPS_PROVIDER === "fake" || ["local", "ci", "preview"].includes(env.APP_ENV ?? "")) return new FakeAddressLookup();
  return null;
}
