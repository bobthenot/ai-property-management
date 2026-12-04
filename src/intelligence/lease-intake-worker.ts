import { createHash } from "node:crypto";

import { call, type AgentClient } from "../integrations/supabase/agent-db.js";
import { extractLeaseRules } from "./lease-rules.js";
import { extractLeaseSections } from "./lease-sections.js";
import { extractLeaseTerms } from "./lease-terms.js";
import type { LlmClient, LlmDocument } from "./llm.js";

/**
 * The lease intake worker: takes the oldest queued extraction (an owner
 * uploaded a lease in the web app), reads the file from the private
 * property-documents bucket, checks it is the file that was uploaded (M3
 * finalise), extracts its key terms, its sections and its rules, and saves
 * them through agent commands.
 *
 * It runs in the agent runtime (npm run lease:worker), never in the web app:
 * it needs the model key and the Supabase secret key.
 */

export const DOCUMENT_BUCKET = "property-documents";

interface Claimed {
  run: { id: string; lease_version_id: string; attempts: number };
  document: { id: string; object_key: string; sha256: string; byte_size: number; media_type: string; ingestion_state: string };
  lease_version: { id: string; title: string };
  property: { id: string; currency: string };
}

export type WorkerOutcome =
  | { status: "idle" }
  | { status: "succeeded"; runId: string; terms: number; found: number; rules: number; sections: number; warnings: string[] }
  | { status: "failed"; runId: string; errorCode: string; message: string };

class RunError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function processNextLeaseExtraction(opts: {
  db: AgentClient;
  llm: LlmClient;
  model: string;
  worker?: string;
  now?: () => Date;
}): Promise<WorkerOutcome> {
  const { db, llm, model } = opts;
  const claimed = (await call(db, "agent_claim_extraction", { p_worker: opts.worker ?? "lease-worker" })) as unknown as Claimed | null;
  if (!claimed) return { status: "idle" };
  const runId = claimed.run.id;
  const attempt = claimed.run.attempts;
  try {
    const lease = claimed.lease_version;
    const document = claimed.document;
    // M3 finalise: check the stored bytes server-side before anything reads them.
    let bytes: Buffer | undefined;
    if (document.ingestion_state !== "ready") {
      const check = await verifyStoredDocument(db, document);
      await call(db, "agent_verify_document", { p_document_id: document.id, p_ok: check.ok, p_rejection_code: check.ok ? undefined : check.code });
      if (!check.ok) throw new RunError("document_rejected", `The uploaded file was rejected (${check.code}).`);
      bytes = check.bytes;
    } else {
      const check = await verifyStoredDocument(db, document);
      if (!check.ok) throw new RunError(check.code, "The stored file no longer matches the uploaded file.");
      bytes = check.bytes;
    }
    const sha = document.sha256;
    const doc: LlmDocument =
      document.media_type === "application/pdf"
        ? { title: lease.title, kind: "pdf", data: bytes.toString("base64") }
        : { title: lease.title, kind: "text", data: bytes.toString("utf8") };

    let terms, rules, sections;
    try {
      terms = await extractLeaseTerms(llm, model, doc, { currency: claimed.property.currency, now: opts.now?.() });
      sections = await extractLeaseSections(llm, model, doc);
      rules = await extractLeaseRules(llm, model, doc, { propertyId: claimed.property.id, sourceSha256: sha, now: opts.now?.() });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new RunError(/declined/.test(message) ? "model_refused" : "model_error", message);
    }

    const warnings: string[] = [];
    if (terms.truncated) warnings.push("The key terms answer was cut off; some terms may be missing.");
    for (const g of rules.truncatedGroups) warnings.push(`The rules pass for ${g.join(", ")} ran out of room; some of those rules may be missing.`);
    if (sections.truncated) warnings.push("The sections answer was cut off; later sections of the lease may be missing.");
    const skipped = terms.skipped.length + rules.skipped.length + sections.skipped.length;
    if (skipped) warnings.push(`${skipped} line(s) of the model's answer had no citation or a bad format and were left out.`);

    const ruleSetId = await call(db, "agent_save_lease_rules", {
      p_lease_version_id: lease.id,
      p_extracted_by: rules.result.extractedBy,
      p_extracted_at: rules.result.extractedAt,
      p_rules: rules.result.rules,
    });
    await call(db, "agent_finish_claimed_extraction", {
      p_run_id: runId,
      p_attempt: attempt,
      p_rule_set_id: ruleSetId as string,
      p_extracted_by: terms.result.extractedBy,
      p_terms: terms.result.terms,
      p_sections: sections.sections,
      p_warnings: warnings,
    });
    return {
      status: "succeeded",
      runId,
      terms: terms.result.terms.length,
      found: terms.result.terms.filter((t) => t.status === "found").length,
      rules: rules.result.rules.length,
      sections: sections.sections.length,
      warnings,
    };
  } catch (err) {
    const code = err instanceof RunError ? err.code : "save_failed";
    const message = err instanceof Error ? err.message : String(err);
    await call(db, "agent_fail_claimed_extraction", { p_run_id: runId, p_attempt: attempt, p_error_code: code }).catch(() => undefined);
    return { status: "failed", runId, errorCode: code, message };
  }
}

/** Size, type and SHA-256 of the stored bytes against what was reserved. */
export async function verifyStoredDocument(
  db: AgentClient,
  document: Claimed["document"],
): Promise<{ ok: true; bytes: Buffer } | { ok: false; code: string }> {
  const { data: blob, error } = await db.storage.from(DOCUMENT_BUCKET).download(document.object_key);
  if (error || !blob) return { ok: false, code: "upload_missing" };
  const bytes = Buffer.from(await blob.arrayBuffer());
  if (bytes.length !== Number(document.byte_size)) return { ok: false, code: "size_mismatch" };
  if (createHash("sha256").update(bytes).digest("hex") !== document.sha256) return { ok: false, code: "hash_mismatch" };
  if (document.media_type === "application/pdf") {
    if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") return { ok: false, code: "not_a_pdf" };
  } else if (bytes.includes(0) || /<\s*(script|html|svg)\b/i.test(bytes.subarray(0, 4096).toString("utf8"))) {
    return { ok: false, code: "not_plain_text" };
  }
  return { ok: true, bytes };
}
