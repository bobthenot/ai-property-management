import { beforeAll, describe, expect, it } from "vitest";

import { FakeAddressLookup } from "@/integrations/maps";
import { suggestPropertySettings, workspaceFormatter } from "@/modules/locale";
import { createProperty, getProperty, updateProperty, workspaceFormatting } from "@/modules/records";

import { createTestUser, createWorkspace, grant, signIn, type UserClient } from "../support/local";

/**
 * Address -> country settings -> stored property -> formatted money and
 * dates, through the real Data API with real sessions (no mocks except the
 * maps provider, which is the fake with synthetic addresses).
 */
let owner: UserClient;
let viewer: UserClient;
let ws: string;

beforeAll(async () => {
  const [o, v] = await Promise.all([createTestUser("locale-owner"), createTestUser("locale-viewer")]);
  ws = (await createWorkspace("Locale")).id;
  await grant(ws, o, "owner", "Owner (test)");
  await grant(ws, v, "viewer", "Viewer (test)");
  owner = await signIn(o);
  viewer = await signIn(v);
});

const meta = () => ({ correlationId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID() });

describe("property locale", () => {
  it("creates a Spanish property from a picked address and formats it the Spanish way", async () => {
    const lookup = new FakeAddressLookup();
    const session = crypto.randomUUID();
    const [hit] = await lookup.suggest("Calle Ejemplo Sevilla", { sessionToken: session });
    const address = await lookup.resolve(hit!.placeId, { sessionToken: session });
    const s = suggestPropertySettings(address);

    const p = await createProperty(
      owner,
      ws,
      {
        label: "Seville flat (synthetic)",
        jurisdictionCode: s.jurisdictionCode!,
        currency: s.currency!,
        timezone: s.timezone!,
        locale: s.locale,
        managementMode: "not_recorded",
        addressLine1: address.addressLine1,
        locality: address.locality,
        region: address.region,
        postalCode: address.postalCode,
        countryCode: s.countryCode,
      },
      meta(),
    );
    expect(p).toMatchObject({ jurisdictionCode: "ES-AN", currency: "EUR", timezone: "Europe/Madrid", locale: "es-ES", countryCode: "ES" });

    const f = await workspaceFormatting(owner, ws);
    expect(f.money(123450, "EUR").replace(/\s/g, " ")).toBe("1234,50 €");
    expect(f.date("2026-12-07", p.id)).toBe("7 dic 2026");
  });

  it("lets the owner change only the format later, and a viewer cannot", async () => {
    const p = await createProperty(
      owner,
      ws,
      { label: "Oakland duplex (synthetic)", jurisdictionCode: "US-CA", currency: "USD", timezone: "America/Los_Angeles", managementMode: "not_recorded", countryCode: "US" },
      meta(),
    );
    expect(p.locale).toBeNull();
    expect(workspaceFormatter([p]).forProperty(p.id).locale).toBe("en-US"); // country default

    const changed = await updateProperty(owner, ws, p.id, { expectedVersion: p.version, locale: "es-US" }, meta());
    expect(changed.locale).toBe("es-US");
    expect(changed.version).toBe(p.version + 1);
    expect(changed.currency).toBe("USD");

    await expect(updateProperty(viewer, ws, p.id, { expectedVersion: changed.version, locale: "en-US" }, meta())).rejects.toMatchObject({ status: 403 });

    const both = await updateProperty(owner, ws, p.id, { expectedVersion: changed.version, label: "Oakland duplex", locale: null }, meta());
    expect(both).toMatchObject({ label: "Oakland duplex", locale: null });
    expect((await getProperty(owner, ws, p.id)).locale).toBeNull();
  });
});
