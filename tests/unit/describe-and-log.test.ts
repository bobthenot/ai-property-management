import { describe, expect, it } from "vitest";

import { log } from "@/lib/log";
import { describeActivity } from "@/modules/governance";

describe("activity descriptions", () => {
  it("describes actor, action, target and changed fields", () => {
    const d = describeActivity({
      actorKind: "user",
      actorDisplayName: "Founder B",
      eventType: "space.updated",
      entityLabel: "Shared kitchen",
      metadata: { changed_fields: ["label", "access_class"] },
    });
    expect(d.summary).toBe("Founder B updated the space “Shared kitchen”");
    expect(d.detail).toBe("Changed name, access");
  });

  it("labels system and admin actors and departed members", () => {
    expect(describeActivity({ actorKind: "system", actorDisplayName: null, eventType: "property.created", entityLabel: "T35", metadata: {} }).summary).toBe(
      "System created the property “T35”",
    );
    expect(describeActivity({ actorKind: "user", actorDisplayName: null, eventType: "asset.moved", entityLabel: null, metadata: {} }).summary).toBe(
      "A former member moved the asset a record",
    );
  });
});

describe("structured logging", () => {
  it("keeps only allowlisted fields", () => {
    expect(log.sanitize({ correlationId: "c", code: "x", email: "a@b.c", body: "secret", token: "t" })).toEqual({
      correlationId: "c",
      code: "x",
    });
  });
});
