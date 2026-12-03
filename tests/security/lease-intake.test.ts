import { beforeAll, describe, expect, it } from "vitest";

import { DOCUMENT_BUCKET, processNextLeaseExtraction } from "../../src/intelligence/lease-intake-worker";
import { LEASE, fakeLlm, sha } from "../support/fake-lease";
import pg from "pg";

import { admin, anonClient, createTestUser, createWorkspace, grant, signIn, stack, type UserClient } from "../support/local";

/**
 * M3 lease intake through the real Data API, Storage and the worker, with a
 * fake model. Synthetic lease text only.
 */

let owner: UserClient;
let viewer: UserClient;
let outsider: UserClient;
let editor: UserClient;
let propertyId: string;

async function upload(client: UserClient, body: string, name = "lease.txt") {
  const bytes = Buffer.from(body);
  const reserved = await client.rpc("reserve_lease_document", {
    p_property_id: propertyId,
    p_original_name: name,
    p_media_type: "text/plain",
    p_byte_size: bytes.length,
    p_sha256: sha(bytes),
    p_tenancy_label: "Unit 3 tenancy",
  });
  if (reserved.error) return { error: reserved.error };
  const doc = (reserved.data as { document: { id: string; object_key: string }; duplicate: boolean }).document;
  const put = await client.storage.from(DOCUMENT_BUCKET).upload(doc.object_key, bytes, { contentType: "text/plain", upsert: false });
  if (put.error) return { error: put.error, doc };
  const fin = await client.rpc("finalize_lease_document", { p_document_id: doc.id, p_tenancy_label: "Unit 3 tenancy" });
  return { error: fin.error, doc, data: fin.data as { lease_version: { id: string } } | null };
}

beforeAll(async () => {
  const [o, v, x, e] = await Promise.all([createTestUser("lease-owner"), createTestUser("lease-viewer"), createTestUser("lease-outsider"), createTestUser("lease-editor")]);
  const ws = await createWorkspace("Lease intake");
  const other = await createWorkspace("Lease outsider");
  await grant(ws.id, o, "owner", "Owner (test)");
  await grant(ws.id, v, "viewer", "Viewer (test)");
  await grant(other.id, x, "owner", "Outsider (test)");
  await grant(ws.id, e, "editor", "Editor (test)");
  [owner, viewer, outsider, editor] = await Promise.all([signIn(o), signIn(v), signIn(x), signIn(e)]);
  const p = await owner.rpc("create_property", {
    p_workspace_id: ws.id,
    p_label: "Lease intake fixture (fictional)",
    p_jurisdiction_code: "US-CA",
    p_timezone: "America/Los_Angeles",
    p_currency: "USD",
  });
  if (p.error) throw new Error(p.error.message);
  propertyId = p.data.id;
  // Drain runs left by other test files so this file's runs are processed in order.
  while ((await processNextLeaseExtraction({ db: admin(), llm: fakeLlm(), model: "fake" })).status !== "idle");
});

describe("lease upload (M3 document lifecycle)", () => {
  let documentId: string;
  let leaseVersionId: string;

  it("a viewer cannot reserve or upload", async () => {
    const res = await upload(viewer, LEASE);
    expect(res.error).toBeTruthy();
  });

  it("an owner reserves, uploads to the reserved key and finalises; nothing is ready until the worker verifies it", async () => {
    const res = await upload(owner, LEASE);
    expect(res.error).toBeNull();
    documentId = res.doc!.id;
    leaseVersionId = res.data!.lease_version.id;
    const { data: doc } = await owner.from("documents").select("ingestion_state, object_key").eq("id", documentId).single();
    expect(doc?.ingestion_state).toBe("verifying");
    expect(doc?.object_key).toMatch(new RegExp(`/${documentId}/original$`));
    const { data: lv } = await owner.from("lease_versions").select("source_document_id").eq("id", leaseVersionId).single();
    expect(lv).toEqual({ source_document_id: documentId });
  });

  it("cannot overwrite the stored bytes, and an outsider can neither read nor list them", async () => {
    const { data: doc } = await owner.from("documents").select("object_key").eq("id", documentId).single();
    const again = await owner.storage.from(DOCUMENT_BUCKET).upload(doc!.object_key, Buffer.from("tampered"), { upsert: true });
    expect(again.error).toBeTruthy();
    const read = await outsider.storage.from(DOCUMENT_BUCKET).download(doc!.object_key);
    expect(read.error).toBeTruthy();
    const rows = await outsider.from("documents").select("id").eq("id", documentId);
    expect(rows.data).toEqual([]);
  });

  it("the worker verifies the bytes, extracts, and saves proposals with evidence; nothing is verified automatically", async () => {
    const out = await processNextLeaseExtraction({ db: admin(), llm: fakeLlm(), model: "fake" });
    expect(out).toMatchObject({ status: "succeeded", found: 10, rules: 1, sections: 1 });
    const sections = await admin().rpc("agent_lease_sections", { p_property_id: propertyId, p_topic: "deposit" });
    expect(sections.data).toMatchObject({ sections: [{ key: "S1", topics: ["rent_and_payments", "deposit"] }] });
    expect((sections.data as { sections: { text: string }[] }).sections[0]?.text).toContain("a late charge of $75 applies");
    const none = await admin().rpc("agent_lease_sections", { p_property_id: propertyId, p_topic: "pets" });
    expect(none.data).toMatchObject({ sections: [] });
    expect((await owner.rpc("agent_lease_sections" as never, { p_property_id: propertyId } as never)).error).toBeTruthy();
    const { data: doc } = await owner.from("documents").select("ingestion_state").eq("id", documentId).single();
    expect(doc?.ingestion_state).toBe("ready");
    const { data: proposals } = await owner
      .from("fact_proposals")
      .select("field_key, value_json, status, extraction_status, fact_proposal_evidence(evidence(excerpt, locator_kind, text_start))")
      .eq("lease_version_id", leaseVersionId);
    const rent = proposals?.find((p) => p.field_key === "rent_amount");
    expect(rent).toMatchObject({ value_json: { amount_minor: 240000, currency: "USD" }, status: "pending", extraction_status: "found" });
    expect(rent?.fact_proposal_evidence[0]?.evidence).toMatchObject({ excerpt: "Rent: $2,400 per month", locator_kind: "text_offset" });
    expect(proposals?.find((p) => p.field_key === "managing_agent")).toMatchObject({ value_json: null, extraction_status: "not_stated" });
    expect(proposals?.find((p) => p.field_key === "late_fee")).toMatchObject({ value_json: null, extraction_status: "unclear" });
    const { count } = await owner.from("verified_facts").select("id", { count: "exact", head: true }).eq("lease_version_id", leaseVersionId);
    expect(count).toBe(0);
    // A ready document can be read back by a member.
    const { data: d } = await owner.from("documents").select("object_key").eq("id", documentId).single();
    const signed = await viewer.storage.from(DOCUMENT_BUCKET).createSignedUrl(d!.object_key, 60);
    expect(signed.error).toBeNull();
  });

  it("the same bytes again are deduplicated", async () => {
    const bytes = Buffer.from(LEASE);
    const again = await owner.rpc("reserve_lease_document", {
      p_property_id: propertyId,
      p_original_name: "copy.txt",
      p_media_type: "text/plain",
      p_byte_size: bytes.length,
      p_sha256: sha(bytes),
      p_tenancy_label: "Unit 3 tenancy",
    });
    expect(again.data).toMatchObject({ duplicate: true, document: { id: documentId } });
  });

  it("the owner verifies, corrects and confirms absence; facts are immutable revisions with a review trail", async () => {
    const pick = async (field: string) =>
      (await owner.from("fact_proposals").select("id, version").eq("lease_version_id", leaseVersionId).eq("field_key", field).eq("status", "pending").single()).data!;

    const rent = await pick("rent_amount");
    const stale = await owner.rpc("review_fact_proposal", { p_proposal_id: rent.id, p_expected_version: rent.version + 1, p_decision: "verify" });
    expect(stale.error?.message).toBe("version_conflict");
    expect((await viewer.rpc("review_fact_proposal", { p_proposal_id: rent.id, p_expected_version: rent.version, p_decision: "verify" })).error).toBeTruthy();
    const ok = await owner.rpc("review_fact_proposal", { p_proposal_id: rent.id, p_expected_version: rent.version, p_decision: "verify" });
    expect(ok.error).toBeNull();

    const deposit = await pick("security_deposit");
    const bad = await owner.rpc("review_fact_proposal", {
      p_proposal_id: deposit.id, p_expected_version: deposit.version, p_decision: "correct", p_value: "2400",
    });
    expect(bad.error?.message).toBe("invalid_field");
    const corrected = await owner.rpc("review_fact_proposal", {
      p_proposal_id: deposit.id, p_expected_version: deposit.version, p_decision: "correct",
      p_value: { amount_minor: 250000, currency: "USD" }, p_reason: "Addendum raised it",
    });
    expect(corrected.error).toBeNull();

    const agent = await pick("managing_agent");
    expect((await owner.rpc("review_fact_proposal", { p_proposal_id: agent.id, p_expected_version: agent.version, p_decision: "verify" })).error?.message).toBe("value_required");
    expect((await owner.rpc("review_fact_proposal", { p_proposal_id: agent.id, p_expected_version: agent.version, p_decision: "confirm_absent" })).error).toBeNull();

    const { data: facts } = await owner.from("verified_facts").select("field_key, value_json, status").eq("lease_version_id", leaseVersionId);
    expect(facts).toEqual(
      expect.arrayContaining([
        { field_key: "rent_amount", value_json: { amount_minor: 240000, currency: "USD" }, status: "current" },
        { field_key: "security_deposit", value_json: { amount_minor: 250000, currency: "USD" }, status: "current" },
      ]),
    );
    const { data: events } = await owner.from("fact_review_events").select("decision").eq("workspace_id", (await owner.from("documents").select("workspace_id").eq("id", documentId).single()).data!.workspace_id);
    expect(events?.map((e) => e.decision).sort()).toEqual(["confirmed_absent", "corrected", "verified"]);

    // No direct writes, no edits of a verified value.
    const direct = await owner.from("verified_facts").update({ value_json: { amount_minor: 1, currency: "USD" } }).eq("lease_version_id", leaseVersionId).select();
    expect(direct.data ?? []).toEqual([]);
  });

  it("re-extraction never overwrites a verified fact: matches agree, differences go back to review", async () => {
    const run = await owner.rpc("request_lease_extraction", { p_document_id: documentId });
    expect(run.error).toBeNull();
    const out = await processNextLeaseExtraction({ db: admin(), llm: fakeLlm("2600.00"), model: "fake" });
    expect(out.status).toBe("succeeded");
    const { data: rent } = await owner.from("fact_proposals").select("status, expected_current_fact_id").eq("lease_version_id", leaseVersionId).eq("field_key", "rent_amount").order("created_at", { ascending: false }).limit(1).single();
    expect(rent?.status).toBe("pending");
    expect(rent?.expected_current_fact_id).toBeTruthy();
    const { data: fact } = await owner.from("verified_facts").select("value_json").eq("lease_version_id", leaseVersionId).eq("field_key", "rent_amount").eq("status", "current").single();
    expect(fact?.value_json).toEqual({ amount_minor: 240000, currency: "USD" });
    const { data: start } = await owner.from("fact_proposals").select("status").eq("lease_version_id", leaseVersionId).eq("field_key", "lease_start").order("created_at", { ascending: false }).limit(1).single();
    expect(start?.status).toBe("pending");
    const terms = await admin().rpc("agent_lease_terms", { p_property_id: propertyId });
    expect(terms.data).toMatchObject({ verified: { rent_amount: { amount_minor: 240000 } } });
  });

  it("a file whose bytes do not match the reservation is rejected and never read", async () => {
    const real = Buffer.from(`${LEASE}\nAddendum A.`);
    const reserved = await owner.rpc("reserve_lease_document", {
      p_property_id: propertyId, p_original_name: "addendum.txt", p_media_type: "text/plain",
      p_byte_size: real.length, p_sha256: sha("something else"), p_tenancy_label: "Unit 3 tenancy",
    });
    const doc = (reserved.data as { document: { id: string; object_key: string } }).document;
    expect((await owner.storage.from(DOCUMENT_BUCKET).upload(doc.object_key, real, { contentType: "text/plain" })).error).toBeNull();
    expect((await owner.rpc("finalize_lease_document", { p_document_id: doc.id, p_tenancy_label: "Unit 3 tenancy" })).error).toBeNull();
    let calls = 0;
    const out = await processNextLeaseExtraction({ db: admin(), llm: { complete: async () => (calls++, { refused: false, text: "" }) }, model: "fake" });
    expect(out).toMatchObject({ status: "failed", errorCode: "document_rejected" });
    expect(calls).toBe(0);
    const { data } = await owner.from("documents").select("ingestion_state, rejection_code").eq("id", doc.id).single();
    expect(data).toEqual({ ingestion_state: "rejected", rejection_code: "hash_mismatch" });
  });
});

/** Runs SQL as the database owner (test-only: backdating timestamps to simulate an expired window). */
async function asOwner(sql: string, params: unknown[]): Promise<void> {
  const client = new pg.Client({ connectionString: stack().dbUrl });
  await client.connect();
  try {
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(sql, params);
    await client.query("commit");
  } finally {
    await client.end();
  }
}

async function reserve(client: UserClient, body: string) {
  const bytes = Buffer.from(body);
  const r = await client.rpc("reserve_lease_document", {
    p_property_id: propertyId, p_original_name: "direct.txt", p_media_type: "text/plain",
    p_byte_size: bytes.length, p_sha256: sha(bytes), p_tenancy_label: "Direct tenancy",
  });
  if (r.error) throw new Error(r.error.message);
  return { bytes, doc: (r.data as { document: { id: string; object_key: string } }).document };
}

describe("direct-to-storage upload (signed URL bound to the reservation)", () => {
  it("the reserving member signs, uploads with only the publishable key, and finalises", async () => {
    const { bytes, doc } = await reserve(owner, `${LEASE}\nDirect ${Date.now()}`);
    const signed = await owner.storage.from(DOCUMENT_BUCKET).createSignedUploadUrl(doc.object_key);
    expect(signed.error).toBeNull();
    // The browser has no session token here: only the signed URL.
    const put = await anonClient().storage.from(DOCUMENT_BUCKET).uploadToSignedUrl(doc.object_key, signed.data!.token, bytes, { contentType: "text/plain" });
    expect(put.error).toBeNull();
    // The same token cannot overwrite the stored bytes.
    const again = await anonClient().storage.from(DOCUMENT_BUCKET).uploadToSignedUrl(doc.object_key, signed.data!.token, Buffer.from("tampered"), { contentType: "text/plain" });
    expect(again.error).toBeTruthy();
    // Another editor cannot finalise someone else's reservation.
    expect((await editor.rpc("finalize_lease_document", { p_document_id: doc.id, p_tenancy_label: "Direct tenancy" })).error).toBeTruthy();
    const fin = await owner.rpc("finalize_lease_document", { p_document_id: doc.id, p_tenancy_label: "Direct tenancy" });
    expect(fin.error).toBeNull();
    // Finalising twice is a clean 409 (the app treats verifying/ready as done).
    const twice = await owner.rpc("finalize_lease_document", { p_document_id: doc.id, p_tenancy_label: "Direct tenancy" });
    expect(twice.error?.message).toMatch(/document_not_pending/);
  });

  it("nobody else can obtain an upload URL for the reservation, and no other key can be signed", async () => {
    const { doc } = await reserve(owner, `${LEASE}\nOthers ${Date.now()}`);
    for (const client of [viewer, outsider, editor]) {
      const signed = await client.storage.from(DOCUMENT_BUCKET).createSignedUploadUrl(doc.object_key);
      expect(signed.error).toBeTruthy();
    }
    const forged = doc.object_key.replace(/\/original$/, "/other");
    expect((await owner.storage.from(DOCUMENT_BUCKET).createSignedUploadUrl(forged)).error).toBeTruthy();
    expect((await owner.storage.from(DOCUMENT_BUCKET).createSignedUploadUrl(`${doc.object_key.split("/")[0]}/anything.pdf`)).error).toBeTruthy();
  });

  it("bytes written by anyone but the reserving member are not accepted at finalise", async () => {
    const { bytes, doc } = await reserve(owner, `${LEASE}\nOwner check ${Date.now()}`);
    // The service key bypasses storage policies; finalise still refuses bytes the member did not write.
    expect((await admin().storage.from(DOCUMENT_BUCKET).upload(doc.object_key, bytes, { contentType: "text/plain" })).error).toBeNull();
    const fin = await owner.rpc("finalize_lease_document", { p_document_id: doc.id, p_tenancy_label: "Direct tenancy" });
    expect(fin.error?.message).toMatch(/upload_not_owned/);
  });

  it("an expired reservation cannot be signed or finalised, and the next reservation closes it", async () => {
    const late = await reserve(owner, `${LEASE}\nLate ${Date.now()}`);
    const signed = await owner.storage.from(DOCUMENT_BUCKET).createSignedUploadUrl(late.doc.object_key);
    expect((await anonClient().storage.from(DOCUMENT_BUCKET).uploadToSignedUrl(late.doc.object_key, signed.data!.token, late.bytes, { contentType: "text/plain" })).error).toBeNull();
    // Simulate a reservation made two hours ago (window: one hour).
    await asOwner("update public.documents set created_at = now() - interval '2 hours' where id = $1", [late.doc.id]);
    expect((await owner.rpc("finalize_lease_document", { p_document_id: late.doc.id, p_tenancy_label: "Direct tenancy" })).error?.message).toMatch(/upload_window_expired/);

    const stale = await reserve(owner, `${LEASE}\nStale ${Date.now()}`);
    await asOwner("update public.documents set created_at = now() - interval '2 hours' where id = $1", [stale.doc.id]);
    expect((await owner.storage.from(DOCUMENT_BUCKET).createSignedUploadUrl(stale.doc.object_key)).error).toBeTruthy();
    await reserve(owner, `${LEASE}\nFresh ${Date.now()}`);
    const { data } = await owner.from("documents").select("ingestion_state, rejection_code").in("id", [late.doc.id, stale.doc.id]);
    expect(data).toEqual(expect.arrayContaining([
      { ingestion_state: "rejected", rejection_code: "upload_expired" },
      { ingestion_state: "rejected", rejection_code: "upload_expired" },
    ]));
  });
});
