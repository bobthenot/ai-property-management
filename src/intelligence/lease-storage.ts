import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";

import { call, type AgentClient } from "../integrations/supabase/agent-db.js";
import type { LeaseRulesV1 } from "../integrations/contracts/lease-rules.js";
import type { LlmDocument } from "./llm.js";

/**
 * Leases in Supabase: the file in the private `lease-documents` bucket, its
 * lease version (M2) in lease_versions, and extracted rules in lease_rules.
 * A real lease may be stored here (Liam, 2026-12-03) but never in git.
 */

export const LEASE_BUCKET = "lease-documents";

const MEDIA: Record<string, string> = { ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/markdown" };

export interface LeaseVersionRecord {
  id: string;
  workspace_id: string;
  property_id: string;
  tenancy_id: string;
  version_no: number;
  title: string;
  status: string;
  source_sha256: string;
  source_object_key: string | null;
  source_media_type: string | null;
}

/** Uploads the lease file (once per content hash) and records its lease version. */
export async function storeLeaseFile(
  db: AgentClient,
  opts: { workspaceId: string; propertyId: string; path: string; title?: string; tenancyLabel?: string },
): Promise<LeaseVersionRecord> {
  const ext = extname(opts.path).toLowerCase();
  const mediaType = MEDIA[ext];
  if (!mediaType) throw new Error(`Unsupported lease file type ${ext}: use .pdf, .txt or .md`);
  const bytes = readFileSync(opts.path);
  if (ext === ".pdf" && bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error(`${opts.path} is not a PDF`);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const key = `${opts.workspaceId}/${opts.propertyId}/${sha}${ext}`;
  const up = await db.storage.from(LEASE_BUCKET).upload(key, bytes, { contentType: mediaType, upsert: false });
  if (up.error && !/exists|duplicate/i.test(up.error.message)) throw new Error(`Upload failed: ${up.error.message}`);
  return (await call(db, "agent_record_lease_version", {
    p_property_id: opts.propertyId,
    p_tenancy_label: opts.tenancyLabel ?? "Test tenancy",
    p_title: opts.title ?? basename(opts.path, ext),
    p_sha256: sha,
    p_object_key: key,
    p_media_type: mediaType,
    p_byte_size: bytes.length,
  })) as unknown as LeaseVersionRecord;
}

export async function currentLeaseVersion(db: AgentClient, propertyId: string): Promise<LeaseVersionRecord | undefined> {
  return ((await call(db, "agent_current_lease", { p_property_id: propertyId })) as unknown as LeaseVersionRecord | null) ?? undefined;
}

/** Downloads the live lease from storage, ready for the model. */
export async function loadLeaseFromStorage(db: AgentClient, lease: LeaseVersionRecord): Promise<LlmDocument> {
  if (!lease.source_object_key) throw new Error("This lease version has no stored file. Run npm run lease:extract with LEASE_FILE once.");
  const { data, error } = await db.storage.from(LEASE_BUCKET).download(lease.source_object_key);
  if (error || !data) throw new Error(`Download failed: ${error?.message ?? "no data"}`);
  const buf = Buffer.from(await data.arrayBuffer());
  const sha = createHash("sha256").update(buf).digest("hex");
  if (sha !== lease.source_sha256) throw new Error("The stored lease file does not match its recorded hash; refusing to use it.");
  return lease.source_media_type === "application/pdf"
    ? { title: lease.title, kind: "pdf", data: buf.toString("base64") }
    : { title: lease.title, kind: "text", data: buf.toString("utf8") };
}

/** Saves an extraction run's rules against a lease version. Returns the rule set id. */
export async function saveLeaseRules(db: AgentClient, leaseVersionId: string, rules: LeaseRulesV1): Promise<string> {
  return (await call(db, "agent_save_lease_rules", {
    p_lease_version_id: leaseVersionId,
    p_extracted_by: rules.extractedBy,
    p_extracted_at: rules.extractedAt,
    p_rules: JSON.parse(JSON.stringify(rules.rules)),
  })) as string;
}
