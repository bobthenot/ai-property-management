import { describe, expect, it } from "vitest";

import {
  createAssetInput,
  createPropertyInput,
  createSpaceInput,
  linkPropertyPartyInput,
  updateMembershipInput,
  updateSpaceInput,
} from "@/modules/records";

describe("input contracts", () => {
  it("normalises property input and defaults to not-recorded management", () => {
    const parsed = createPropertyInput.parse({
      label: "  T35 ",
      jurisdictionCode: "es-md",
      timezone: "Europe/Madrid",
      currency: "eur",
      addressLine1: "",
    });
    expect(parsed).toMatchObject({ label: "T35", jurisdictionCode: "ES-MD", currency: "EUR", managementMode: "not_recorded", addressLine1: null });
  });

  it("rejects invalid codes and control characters", () => {
    expect(createPropertyInput.safeParse({ label: "x", jurisdictionCode: "NSW", timezone: "UTC", currency: "AUD" }).success).toBe(false);
    expect(createPropertyInput.safeParse({ label: "x", jurisdictionCode: "AU-NSW", timezone: "Sydney time", currency: "AUD" }).success).toBe(false);
    expect(createSpaceInput.safeParse({ label: "bad\u0007", kind: "bedroom" }).success).toBe(false);
  });

  it("only accepts known space kinds and access classes", () => {
    expect(createSpaceInput.safeParse({ label: "Room", kind: "dungeon" }).success).toBe(false);
    expect(createSpaceInput.safeParse({ label: "Room", kind: "bedroom", accessClass: "everyone" }).success).toBe(false);
    expect(createSpaceInput.parse({ label: "Room", kind: "bedroom" })).toMatchObject({ accessClass: "unassigned", sortOrder: 0 });
  });

  it("requires an expected version for every update and rejects unknown fields", () => {
    expect(updateSpaceInput.safeParse({ label: "x" }).success).toBe(false);
    expect(updateSpaceInput.safeParse({ expectedVersion: 0, label: "x" }).success).toBe(false);
    expect(updateSpaceInput.safeParse({ expectedVersion: 1, workspaceId: "other" }).success).toBe(false);
    expect(updateSpaceInput.parse({ expectedVersion: 2, parentSpaceId: "" })).toEqual({ expectedVersion: 2, parentSpaceId: null });
  });

  it("validates dates and relationship periods", () => {
    expect(createAssetInput.safeParse({ label: "Fridge", category: "appliance", installedOn: "2026-02-30" }).success).toBe(false);
    expect(
      linkPropertyPartyInput.safeParse({
        partyId: "00000000-0000-4000-8000-000000000001",
        role: "landlord",
        effectiveFrom: "2026-05-01",
        effectiveTo: "2026-04-01",
      }).success,
    ).toBe(false);
  });

  it("models membership changes as explicit actions", () => {
    expect(updateMembershipInput.safeParse({ action: "change_role", expectedVersion: 1, role: "owner" }).success).toBe(true);
    expect(updateMembershipInput.safeParse({ action: "change_role", expectedVersion: 1, role: "superuser" }).success).toBe(false);
    expect(updateMembershipInput.safeParse({ action: "revoke", expectedVersion: 1, role: "owner" }).success).toBe(false);
  });
});
