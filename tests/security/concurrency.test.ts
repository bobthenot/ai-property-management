import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { stack } from "../support/local";

/**
 * Concurrent transactions against the local database (review item C).
 *
 * Each scenario opens two real transactions on separate connections,
 * impersonating users exactly as PostgREST does (SET LOCAL ROLE plus JWT
 * claims), interleaves them deliberately, and then checks aggregate
 * invariants on the committed state, not just which transaction "won".
 */

type Outcome = { ok: true; rows: Record<string, unknown>[] } | { ok: false; code: string; message: string };

class Tx {
  private constructor(private readonly client: pg.Client) {}

  static async open(userId: string | null): Promise<Tx> {
    const client = new pg.Client({ connectionString: stack().dbUrl });
    await client.connect();
    await client.query("begin");
    if (userId) {
      await client.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: userId, role: "authenticated" }),
      ]);
      await client.query("set local role authenticated");
    }
    return new Tx(client);
  }

  async run(sql: string, params: unknown[] = []): Promise<Outcome> {
    try {
      const result = await this.client.query(sql, params);
      return { ok: true, rows: result.rows };
    } catch (error) {
      const e = error as { code?: string; message?: string };
      return { ok: false, code: e.code ?? "", message: e.message ?? "" };
    }
  }

  async finish(): Promise<void> {
    // COMMIT after an error is a rollback in Postgres, which is what we want.
    await this.client.query("commit").catch(() => undefined);
    await this.client.end();
  }
}

/** Resolves to "pending" if the promise has not settled within `ms`. */
async function stateAfter(promise: Promise<unknown>, ms = 400): Promise<"settled" | "pending"> {
  return Promise.race([
    promise.then(
      () => "settled" as const,
      () => "settled" as const,
    ),
    new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), ms)),
  ]);
}

let admin: pg.Client;
const ids: Record<string, string> = {};

async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await admin.query(text, params)).rows as T[];
}

async function asUser<T = Record<string, unknown>>(user: string, text: string, params: unknown[] = []): Promise<T> {
  const tx = await Tx.open(ids[user]!);
  const result = await tx.run(text, params);
  await tx.finish();
  if (!result.ok) throw new Error(`${user}: ${result.code} ${result.message}`);
  return result.rows[0] as T;
}

async function createUser(key: string) {
  const id = randomUUID();
  await sql(
    `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
     values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '', now(), '{}', '{}', now(), now())`,
    [id, `${key}-${id.slice(0, 8)}@example.test`],
  );
  ids[key] = id;
}

async function newSpace(user: string, propertyId: string, label: string, parentId: string | null = null): Promise<string> {
  const row = await asUser<{ id: string }>(
    user,
    "select (public.create_space($1, $2, 'other', 'shared', $3)).id",
    [propertyId, label, parentId],
  );
  return row.id;
}

async function newProperty(user: string, label: string): Promise<string> {
  const row = await asUser<{ id: string }>(
    user,
    "select (public.create_property($1, $2, 'AU-NSW', 'Australia/Sydney', 'AUD')).id",
    [ids.ws, label],
  );
  return row.id;
}

const UPDATE_SPACE =
  "select (public.update_space(s.id, s.version, s.label, s.kind, s.access_class, $2, s.description, s.sort_order, $3)).version from public.spaces s where s.id = $1";

beforeAll(async () => {
  admin = new pg.Client({ connectionString: stack().dbUrl });
  await admin.connect();
  await createUser("ownerA");
  await createUser("ownerB");
  await createUser("editor");
  const run = randomUUID().slice(0, 8);
  const [ws] = await sql<{ id: string }>("select (private.admin_create_workspace($1, $2)).id", [
    `Concurrency ${run} (synthetic)`,
    `concurrency-${run}`,
  ]);
  ids.ws = ws!.id;
  await sql("select private.admin_grant_membership($1, $2, 'owner', 'Owner A')", [ids.ws, ids.ownerA]);
  await sql("select private.admin_grant_membership($1, $2, 'owner', 'Owner B')", [ids.ws, ids.ownerB]);
  await sql("select private.admin_grant_membership($1, $2, 'editor', 'Editor')", [ids.ws, ids.editor]);
});

afterAll(async () => {
  await admin?.end();
});

describe("space tree under concurrency", () => {
  it("two concurrent reparent moves cannot create a cycle", async () => {
    const property = await newProperty("ownerA", "Cycle race (fictional)");
    const a = await newSpace("ownerA", property, "Room A");
    const b = await newSpace("ownerA", property, "Room B");

    const t1 = await Tx.open(ids.ownerA!);
    const t2 = await Tx.open(ids.editor!);
    expect((await t1.run(UPDATE_SPACE, [a, b, "active"])).ok).toBe(true);
    const second = t2.run(UPDATE_SPACE, [b, a, "active"]);
    expect(await stateAfter(second)).toBe("pending"); // serialised by the tree lock
    await t1.finish();
    const r2 = await second;
    await t2.finish();

    expect(r2.ok).toBe(false);
    expect(r2.ok ? "" : r2.message).toBe("space_cycle");
    const cycles = await sql(
      `with recursive walk(id, parent, path) as (
         select id, parent_space_id, array[id] from public.spaces where property_id = $1
         union all
         select w.id, s.parent_space_id, w.path || s.id from walk w join public.spaces s on s.id = w.parent
         where not s.id = any (w.path))
       select 1 from walk w join public.spaces s on s.id = w.parent where s.id = any (w.path)`,
      [property],
    );
    expect(cycles).toEqual([]);
  });

  it.each(["archive first", "create first"] as const)(
    "archiving a space and creating a child in it concurrently never leaves an active child under an archived parent (%s)",
    async (order) => {
      const property = await newProperty("ownerA", `Archive race ${order} (fictional)`);
      const parent = await newSpace("ownerA", property, "Parent");

      const archive = "select (public.update_space(s.id, s.version, s.label, s.kind, s.access_class, s.parent_space_id, s.description, s.sort_order, 'archived')).status from public.spaces s where s.id = $1";
      const create = "select (public.create_space($1, 'Child', 'bedroom', 'private', $2)).id";

      const t1 = await Tx.open(ids.ownerA!);
      const t2 = await Tx.open(ids.editor!);
      const first = order === "archive first" ? t1.run(archive, [parent]) : t1.run(create, [property, parent]);
      expect((await first).ok).toBe(true);
      const second = order === "archive first" ? t2.run(create, [property, parent]) : t2.run(archive, [parent]);
      await stateAfter(second);
      await t1.finish();
      await second;
      await t2.finish();

      const orphans = await sql(
        `select c.id from public.spaces c join public.spaces p on p.id = c.parent_space_id
         where c.property_id = $1 and c.status = 'active' and p.status = 'archived'`,
        [property],
      );
      expect(orphans).toEqual([]);
    },
  );

  it("concurrent creation of the same sibling label yields exactly one space", async () => {
    const property = await newProperty("ownerA", "Label race (fictional)");
    const create = "select (public.create_space($1, 'Bedroom C', 'bedroom', 'private')).id";
    const t1 = await Tx.open(ids.ownerA!);
    const t2 = await Tx.open(ids.editor!);
    expect((await t1.run(create, [property])).ok).toBe(true);
    const second = t2.run(create, [property]);
    await stateAfter(second);
    await t1.finish();
    const r2 = await second;
    await t2.finish();
    expect(r2.ok ? "" : r2.message).toBe("duplicate");
    expect(await sql("select id from public.spaces where property_id = $1 and label = 'Bedroom C'", [property])).toHaveLength(1);
  });
});

describe("assets and space archival under concurrency", () => {
  it.each(["archive first", "place first"] as const)(
    "an asset is never left active in an archived space (%s)",
    async (order) => {
      const property = await newProperty("ownerA", `Asset race ${order} (fictional)`);
      const kitchen = await newSpace("ownerA", property, "Kitchen");

      const archive = "select (public.update_space(s.id, s.version, s.label, s.kind, s.access_class, s.parent_space_id, s.description, s.sort_order, 'archived')).status from public.spaces s where s.id = $1";
      const place = "select (public.create_asset($1, 'Fridge', 'appliance', $2)).id";

      const t1 = await Tx.open(ids.ownerA!);
      const t2 = await Tx.open(ids.editor!);
      const first = order === "archive first" ? t1.run(archive, [kitchen]) : t1.run(place, [property, kitchen]);
      expect((await first).ok).toBe(true);
      const second = order === "archive first" ? t2.run(place, [property, kitchen]) : t2.run(archive, [kitchen]);
      await stateAfter(second);
      await t1.finish();
      await second;
      await t2.finish();

      const misplaced = await sql(
        `select a.id from public.assets a join public.spaces s on s.id = a.space_id
         where a.property_id = $1 and a.status = 'active' and s.status = 'archived'`,
        [property],
      );
      expect(misplaced).toEqual([]);
    },
  );

  it("an asset cannot be moved into a space that is concurrently archived", async () => {
    const property = await newProperty("ownerA", "Asset move race (fictional)");
    const kitchen = await newSpace("ownerA", property, "Kitchen");
    const store = await newSpace("ownerA", property, "Store room");
    const fridge = await asUser<{ id: string }>("ownerA", "select (public.create_asset($1, 'Fridge', 'appliance', $2)).id", [
      property,
      kitchen,
    ]);
    const move =
      "select (public.update_asset(a.id, a.version, a.label, a.category, $2, a.condition, a.description, a.manufacturer, a.model, a.installed_on, a.warranty_expires_on, a.status)).version from public.assets a where a.id = $1";
    const archive = "select (public.update_space(s.id, s.version, s.label, s.kind, s.access_class, s.parent_space_id, s.description, s.sort_order, 'archived')).status from public.spaces s where s.id = $1";

    const t1 = await Tx.open(ids.ownerA!);
    const t2 = await Tx.open(ids.editor!);
    expect((await t1.run(archive, [store])).ok).toBe(true);
    const second = t2.run(move, [fridge.id, store]);
    await stateAfter(second);
    await t1.finish();
    await second;
    await t2.finish();

    const misplaced = await sql(
      `select a.id from public.assets a join public.spaces s on s.id = a.space_id
       where a.property_id = $1 and a.status = 'active' and s.status = 'archived'`,
      [property],
    );
    expect(misplaced).toEqual([]);
  });
});

describe("property archival under concurrency", () => {
  it("no space is recorded after the property's archival in the audit history", async () => {
    const property = await newProperty("ownerA", "Property archive race (fictional)");
    const archive =
      "select (public.update_property(p.id, p.version, p.label, p.management_mode, p.timezone, p.address_line1, p.address_line2, p.locality, p.region, p.postal_code, p.country_code, 'archived')).status from public.properties p where p.id = $1";
    const create = "select (public.create_space($1, 'Late room', 'bedroom', 'private')).id";

    const t1 = await Tx.open(ids.ownerA!);
    const t2 = await Tx.open(ids.editor!);
    expect((await t1.run(archive, [property])).ok).toBe(true);
    const second = t2.run(create, [property]);
    await stateAfter(second);
    await t1.finish();
    const r2 = await second;
    await t2.finish();

    // Serial outcome required: a write that commits after the archival must have been rejected.
    const history = await sql<{ event_type: string }>(
      "select event_type from public.audit_events where property_id = $1 order by seq",
      [property],
    );
    const archivedAt = history.findIndex((e) => e.event_type === "property.archived");
    expect(history.slice(archivedAt + 1).map((e) => e.event_type)).not.toContain("space.created");
    expect(r2.ok ? "" : r2.message).toBe("property_archived");
  });
});

describe("ownership under concurrency", () => {
  async function workspaceWithTwoOwners(label: string) {
    const run = randomUUID().slice(0, 8);
    const [ws] = await sql<{ id: string }>("select (private.admin_create_workspace($1, $2)).id", [
      `${label} ${run} (synthetic)`,
      `${label.toLowerCase().replace(/[^a-z]+/g, "-")}-${run}`,
    ]);
    await sql("select private.admin_grant_membership($1, $2, 'owner', 'Owner A')", [ws!.id, ids.ownerA]);
    await sql("select private.admin_grant_membership($1, $2, 'owner', 'Owner B')", [ws!.id, ids.ownerB]);
    return ws!.id;
  }
  const activeOwners = async (wsId: string) =>
    (await sql<{ n: number }>(
      "select count(*)::int as n from public.workspace_memberships where workspace_id = $1 and role = 'owner' and status = 'active'",
      [wsId],
    ))[0]!.n;
  const revokeByUser =
    "select (public.revoke_membership(m.id, m.version)).status from public.workspace_memberships m where m.workspace_id = $1 and m.user_id = $2";

  it("two owners revoking each other at the same time leave exactly one owner", async () => {
    const wsId = await workspaceWithTwoOwners("Mutual revoke");
    const t1 = await Tx.open(ids.ownerA!);
    const t2 = await Tx.open(ids.ownerB!);
    const r1 = await t1.run(revokeByUser, [wsId, ids.ownerB]);
    expect(r1.ok).toBe(true);
    const second = t2.run(revokeByUser, [wsId, ids.ownerA]);
    expect(await stateAfter(second)).toBe("pending"); // waits on the workspace lock
    await t1.finish();
    const r2 = await second;
    await t2.finish();
    expect(r2.ok).toBe(false);
    expect(await activeOwners(wsId)).toBe(1);
  });

  it("an admin revocation racing a member revocation cannot remove both owners", async () => {
    const wsId = await workspaceWithTwoOwners("Admin race");
    const t1 = await Tx.open(null); // database owner session, as the admin CLI path runs
    const t2 = await Tx.open(ids.ownerB!);
    expect((await t1.run("select private.admin_revoke_membership($1, $2)", [wsId, ids.ownerB])).ok).toBe(true);
    const second = t2.run(revokeByUser, [wsId, ids.ownerA]);
    await stateAfter(second);
    await t1.finish();
    const r2 = await second;
    await t2.finish();
    expect(r2.ok).toBe(false);
    expect(await activeOwners(wsId)).toBe(1);
  });
});
