import { readFileSync } from "node:fs";

import type { PropertyContextV1 } from "../../src/intelligence/property-context.js";

/**
 * The co-living fixture moved to a US (California) address. The MVP is US
 * landlords with 1-10 homes, so most MVP tests run here. Synthetic only: no
 * real address, lease or tenant.
 */
export function usProperty(jurisdictionCode = "US-CA"): PropertyContextV1 {
  const base = JSON.parse(
    readFileSync(new URL("../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
  ) as PropertyContextV1;
  return {
    ...base,
    property: {
      ...base.property,
      label: "100 Example St (synthetic)",
      countryCode: "US",
      jurisdictionCode,
      timezone: "America/Los_Angeles",
    } as PropertyContextV1["property"],
  };
}

export function spainProperty(): PropertyContextV1 {
  return JSON.parse(
    readFileSync(new URL("../fixtures/integrations/property-context.co-living.v1.json", import.meta.url), "utf8"),
  ) as PropertyContextV1;
}
