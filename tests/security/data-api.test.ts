import { beforeAll, describe, expect, it } from "vitest";

import {
  admin,
  anonClient,
  createTestUser,
  createWorkspace,
  grant,
  signIn,
  stack,
  type TestUser,
  type UserClient,
} from "../support/local";

/**
 * Isolation through the real Supabase Data API with real GoTrue sessions
 * (contract §8, brief §34, §66, §68). This is the path an attacker who
 * bypasses Next.js would use: PostgREST plus a user's own JWT or the public
 * key. No mocks.
 */

interface World {
  users: Record<"a" | "b" | "viewer" | "revoked" | "outsider", TestUser>;
  clients: Record<"a" | "b" | "viewer" | "revoked" | "outsider", UserClient>;
  wsA: string;
  wsB: string;
  propertyA: string;
  propertyA2: string;
  kitchen: string;
  otherRoom: string;
}

let w: World;

beforeAll(async () => {
  const [a, b, viewer, revoked, outsider] = await Promise.all([
    createTestUser("sec-founder-a"),
    createTestUser("sec-founder-b"),
    createTestUser("sec-viewer"),
    createTestUser("sec-revoked"),
    createTestUser("sec-outsider"),
  ]);
  const wsA = await createWorkspace("Security A");
  const wsB = await createWorkspace("Security B");
  await grant(wsA.id, a, "owner", "Founder A (test)");
  await grant(wsA.id, b, "editor", "Founder B (test)");
  await grant(wsA.id, viewer, "viewer", "Viewer (test)");
  await grant(wsA.id, revoked, "editor", "Revoked (test)");
  await grant(wsB.id, outsider, "owner", "Outsider (test)");
  await admin().rpc("admin_revoke_membership", { p_workspace_id: wsA.id, p_user_id: revoked.id });

  const clients = {
    a: await signIn(a),
    b: await signIn(b),
    viewer: await signIn(viewer),
    revoked: await signIn(revoked),
    outsider: await signIn(outsider),
  };

  const p1 = await clients.a.rpc("create_property", {
    p_workspace_id: wsA.id,
    p_label: "Security fixture co-living (fictional)",
    p_jurisdiction_code: "ES-MD",
    p_timezone: "Europe/Madrid",
    p_currency: "EUR",
  });
  const p2 = await clients.a.rpc("create_property", {
    p_workspace_id: wsA.id,
    p_label: "Second security fixture (fictional)",
    p_jurisdiction_code: "AU-NSW",
    p_timezone: "Australia/Sydney",
    p_currency: "AUD",
  });
  if (p1.error || p2.error) throw new Error(`fixture: ${p1.error?.message ?? p2.error?.message}`);
  const kitchen = await clients.a.rpc("create_space", {
    p_property_id: p1.data.id,
    p_label: "Shared kitchen",
    p_kind: "kitchen",
    p_access_class: "shared",
  });
  const otherRoom = await clients.a.rpc("create_space", {
    p_property_id: p2.data.id,
    p_label: "Living room",
    p_kind: "living_room",
    p_access_class: "shared",
  });
  if (kitchen.error || otherRoom.error) throw new Error("fixture spaces");

  w = {
    users: { a, b, viewer, revoked, outsider },
    clients,
    wsA: wsA.id,
    wsB: wsB.id,
    propertyA: p1.data.id,
    propertyA2: p2.data.id,
    kitchen: kitchen.data.id,
    otherRoom: otherRoom.data.id,
  };
});

describe("guards on the test harness itself", () => {
  it("only ever targets a loopback Supabase stack", () => {
    expect(["127.0.0.1", "localhost"]).toContain(new URL(stack().apiUrl).hostname);
  });
});

describe("unauthenticated visitor (publishable key only)", () => {
  it("cannot read any property data", async () => {
    const anon = anonClient();
    for (const table of ["workspaces", "properties", "spaces", "assets", "audit_events", "workspace_memberships"] as const) {
      const { data, error } = await anon.from(table).select("id").limit(1);
      expect(error, table).not.toBeNull();
      expect(data, table).toBeNull();
    }
  });

  it("cannot execute commands", async () => {
    const { error } = await anonClient().rpc("create_space", {
      p_property_id: w.propertyA,
      p_label: "Anonymous room",
      p_kind: "bedroom",
    });
    expect(error).not.toBeNull();
  });

  it("cannot reach the private schema or GraphQL", async () => {
    const res = await fetch(`${stack().apiUrl}/rest/v1/outbox`, {
      headers: { apikey: stack().publishableKey, "Accept-Profile": "private" },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const gql = await fetch(`${stack().apiUrl}/graphql/v1`, {
      method: "POST",
      headers: { apikey: stack().publishableKey, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "{ __typename }" }),
    });
    const text = await gql.text();
    expect(gql.status >= 400 || /error/i.test(text)).toBe(true);
  });
});

describe("two founders in the same workspace", () => {
  it("both read the same persisted records", async () => {
    const a = await w.clients.a.from("properties").select("id, label").order("label");
    const b = await w.clients.b.from("properties").select("id, label").order("label");
    expect(a.error).toBeNull();
    expect(a.data).toEqual(b.data);
    expect(a.data?.map((p) => p.id).sort()).toEqual([w.propertyA, w.propertyA2].sort());
  });

  it("a room created by B is visible to A and attributed to B", async () => {
    const created = await w.clients.b.rpc("create_space", {
      p_property_id: w.propertyA,
      p_label: "Bedroom B (fictional)",
      p_kind: "bedroom",
      p_access_class: "private",
    });
    expect(created.error).toBeNull();
    const seen = await w.clients.a.from("spaces").select("id, label, created_by").eq("id", created.data!.id).single();
    expect(seen.data?.label).toBe("Bedroom B (fictional)");
    expect(seen.data?.created_by).toBe(w.users.b.id);
    const audit = await w.clients.a
      .from("activity_events")
      .select("actor_user_id, actor_display_name, event_type")
      .eq("entity_id", created.data!.id)
      .single();
    expect(audit.data).toMatchObject({
      actor_user_id: w.users.b.id,
      actor_display_name: "Founder B (test)",
      event_type: "space.created",
    });
  });

  it("a stale update is rejected with 409 and the current version, not silently applied", async () => {
    const before = await w.clients.a.from("spaces").select("version").eq("id", w.kitchen).single();
    const v = before.data!.version;
    const bUpdate = await w.clients.b.rpc("update_space", {
      p_space_id: w.kitchen,
      p_expected_version: v,
      p_label: "Shared kitchen (renamed by B)",
      p_kind: "kitchen",
      p_access_class: "shared",
      p_parent_space_id: null as unknown as string,
      p_description: null as unknown as string,
      p_sort_order: 0,
      p_status: "active",
    });
    expect(bUpdate.error).toBeNull();
    const aStale = await w.clients.a.rpc("update_space", {
      p_space_id: w.kitchen,
      p_expected_version: v,
      p_label: "Shared kitchen (stale edit by A)",
      p_kind: "kitchen",
      p_access_class: "shared",
      p_parent_space_id: null as unknown as string,
      p_description: null as unknown as string,
      p_sort_order: 0,
      p_status: "active",
    });
    expect(aStale.error?.code).toBe("PT409");
    expect(aStale.error?.message).toBe("version_conflict");
    expect(JSON.parse(aStale.error?.details ?? "{}").current_version).toBe(v + 1);
    const after = await w.clients.a.from("spaces").select("label").eq("id", w.kitchen).single();
    expect(after.data?.label).toBe("Shared kitchen (renamed by B)");
  });
});

describe("direct writes bypassing the commands", () => {
  it("are denied for tables, audit events and memberships", async () => {
    const insert = await w.clients.a
      .from("spaces")
      .insert({ workspace_id: w.wsA, property_id: w.propertyA, label: "Direct insert", kind: "bedroom" });
    expect(insert.error?.code).toBe("42501");
    const update = await w.clients.a.from("spaces").update({ label: "Direct update" }).eq("id", w.kitchen);
    expect(update.error?.code).toBe("42501");
    const del = await w.clients.a.from("properties").delete().eq("id", w.propertyA);
    expect(del.error?.code).toBe("42501");
    const audit = await w.clients.a.from("audit_events").update({ event_type: "space.deleted" }).eq("workspace_id", w.wsA);
    expect(audit.error?.code).toBe("42501");
    const forged = await w.clients.a.from("audit_events").insert({
      workspace_id: w.wsA,
      actor_kind: "user",
      actor_user_id: w.users.b.id,
      event_type: "space.created",
      entity_type: "space",
      entity_id: w.kitchen,
      correlation_id: w.kitchen,
    });
    expect(forged.error?.code).toBe("42501");
    const promote = await w.clients.b.from("workspace_memberships").update({ role: "owner" }).eq("user_id", w.users.b.id);
    expect(promote.error?.code).toBe("42501");
  });

  it("cannot reach internal helpers or admin operations with a user session", async () => {
    const admin = await w.clients.a.rpc("admin_grant_membership", {
      p_workspace_id: w.wsB,
      p_user_id: w.users.a.id,
      p_role: "owner",
      p_display_name: "Intruder",
    });
    expect(admin.error).not.toBeNull();
    const priv = await w.clients.a.schema("private" as never).rpc("record_change" as never, {} as never);
    expect(priv.error).not.toBeNull();
  });

  it("the service key has no blanket table access (named operations only)", async () => {
    const { error } = await admin().from("properties").select("id").limit(1);
    expect(error?.code).toBe("42501");
  });
});

describe("roles", () => {
  it("a viewer can read but not write", async () => {
    const read = await w.clients.viewer.from("spaces").select("id").eq("property_id", w.propertyA);
    expect(read.data?.length).toBeGreaterThan(0);
    const write = await w.clients.viewer.rpc("create_space", {
      p_property_id: w.propertyA,
      p_label: "Viewer room",
      p_kind: "bedroom",
    });
    expect(write.error?.code).toBe("PT403");
  });

  it("an editor cannot promote themselves", async () => {
    const own = await w.clients.b.from("workspace_memberships").select("id, version").eq("user_id", w.users.b.id).single();
    const { error } = await w.clients.b.rpc("change_membership_role", {
      p_membership_id: own.data!.id,
      p_expected_version: own.data!.version,
      p_role: "owner",
    });
    expect(error?.code).toBe("PT403");
  });
});

describe("other workspaces and properties", () => {
  it("an outsider sees nothing of workspace A, even by ID", async () => {
    for (const [table, id] of [
      ["properties", w.propertyA],
      ["spaces", w.kitchen],
      ["workspaces", w.wsA],
    ] as const) {
      const { data, error } = await w.clients.outsider.from(table).select("id").eq("id", id);
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
    const members = await w.clients.outsider.from("workspace_memberships").select("id").eq("workspace_id", w.wsA);
    expect(members.data).toEqual([]);
  });

  it("an outsider's commands against workspace A return 404, not 403", async () => {
    const create = await w.clients.outsider.rpc("create_space", {
      p_property_id: w.propertyA,
      p_label: "Intruder room",
      p_kind: "bedroom",
    });
    expect(create.error?.code).toBe("PT404");
    const prop = await w.clients.outsider.rpc("create_property", {
      p_workspace_id: w.wsA,
      p_label: "Intruder property",
      p_jurisdiction_code: "AU-NSW",
      p_timezone: "Australia/Sydney",
      p_currency: "AUD",
    });
    expect(prop.error?.code).toBe("PT404");
  });

  it("cross-property references inside one workspace are rejected", async () => {
    const { error } = await w.clients.a.rpc("create_asset", {
      p_property_id: w.propertyA,
      p_label: "Fridge in the wrong property",
      p_category: "appliance",
      p_space_id: w.otherRoom,
    });
    expect(error?.code).toBe("PT422");
    expect(error?.message).toBe("invalid_reference");
  });
});

describe("revocation", () => {
  it("a revoked member sees nothing", async () => {
    const { data } = await w.clients.revoked.from("properties").select("id");
    expect(data).toEqual([]);
  });

  it("revoking an active session's membership takes effect on the next request", async () => {
    const before = await w.clients.b.from("properties").select("id");
    expect(before.data?.length).toBe(2);
    await admin().rpc("admin_revoke_membership", { p_workspace_id: w.wsA, p_user_id: w.users.b.id });
    const after = await w.clients.b.from("properties").select("id");
    expect(after.data).toEqual([]);
    const write = await w.clients.b.rpc("create_space", { p_property_id: w.propertyA, p_label: "Late room", p_kind: "bedroom" });
    expect(write.error?.code).toBe("PT404");
  });
});
