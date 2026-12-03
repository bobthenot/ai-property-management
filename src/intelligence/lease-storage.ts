import { createHash } from "node:crypto";

import { call, type AgentClient } from "../integrations/supabase/agent-db.js";
import type { LeaseRulesV1 } from "../integrations/contracts/lease-rules.js";
import type { LlmDocument } from "./llm.js";

/**
 * Leases in Supabase. One path only (consolidation): the file is an M3
 * document in the private `property-documents` bucket, uploaded by a
 * workspace member through the web app, verified by the lease worker; its
 * lease version (M2) cites it via source_document_id, and extracted rules
 * live in lease_rules. The agent runtime never uploads lease files. Real
 * leases are not allowed: every workspace is synthetic or de-identified.
 */

export const LEASE_BUCKET = "property-documents";

export interface LeaseVersionRecord {
  id: string;
  workspace_id: string;
  property_id: string;
  tenancy_id: string;
  version_no: number;
  title: string;
  status: string;
  source_sha256: string;
  source_media_type: string | null;
  source_document_id: string;
  document: {
    id: string;
    object_key: string;
    ingestion_state: string;
    sha256: string;
    media_type: string;
    byte_size: number;
  };
}

/** The property's live lease version and its source document, or undefined. */
export async function currentLeaseVersion(db: AgentClient, propertyId: string): Promise<LeaseVersionRecord | undefined> {
  return ((await call(db, "agent_current_lease", { p_property_id: propertyId })) as unknown as LeaseVersionRecord | null) ?? undefined;
}

/** Downloads the live lease's verified bytes from storage, ready for the model. */
export async function loadLeaseFromStorage(db: AgentClient, lease: LeaseVersionRecord): Promise<LlmDocument> {
  if (lease.document.ingestion_state !== "ready") {
    throw new Error(`The lease document is ${lease.document.ingestion_state}, not ready. Run npm run lease:worker to verify it first.`);
  }
  const { data, error } = await db.storage.from(LEASE_BUCKET).download(lease.document.object_key);
  if (error || !data) throw new Error(`Download failed: ${error?.message ?? "no data"}`);
  const buf = Buffer.from(await data.arrayBuffer());
  const sha = createHash("sha256").update(buf).digest("hex");
  if (sha !== lease.document.sha256 || sha !== lease.source_sha256) {
    throw new Error("The stored lease file does not match its recorded hash; refusing to use it.");
  }
  return lease.document.media_type === "application/pdf"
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
