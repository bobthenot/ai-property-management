import { describe, expect, it } from "vitest";

import { DomainError, fromDatabaseError } from "@/modules/governance";

describe("database errors map onto the API contract", () => {
  it("maps PTnnn codes to status and stable code", () => {
    const e = fromDatabaseError({ code: "PT409", message: "version_conflict", details: '{"current_version":3,"entity":"space"}' });
    expect(e).toBeInstanceOf(DomainError);
    expect(e).toMatchObject({ status: 409, code: "version_conflict", details: { current_version: 3, entity: "space" } });
  });

  it("drops non-allowlisted detail keys and nested values", () => {
    const e = fromDatabaseError({
      code: "PT422",
      message: "invalid_field",
      details: '{"field":"label","secret":"x","nested":{"a":1},"table":"spaces"}',
    });
    expect(e.details).toEqual({ field: "label" });
  });

  it("never echoes free-form database messages", () => {
    const e = fromDatabaseError({ code: "PT404", message: "relation users has tenant Jane" });
    expect(e.code).toBe("request_failed");
    const internal = fromDatabaseError({ code: "XX000", message: "internal stack trace" });
    expect(internal).toMatchObject({ status: 500, code: "internal_error", details: {} });
  });

  it("maps common Postgres and PostgREST codes", () => {
    expect(fromDatabaseError({ code: "42501" }).status).toBe(403);
    expect(fromDatabaseError({ code: "23505" }).status).toBe(409);
    expect(fromDatabaseError({ code: "23503" }).code).toBe("invalid_reference");
    expect(fromDatabaseError({ code: "PGRST116" }).status).toBe(404);
    expect(fromDatabaseError({ code: "PGRST301" }).status).toBe(401);
  });

  it("does not trust unexpected PT statuses", () => {
    expect(fromDatabaseError({ code: "PT302", message: "redirect" }).status).toBe(500);
  });
});
