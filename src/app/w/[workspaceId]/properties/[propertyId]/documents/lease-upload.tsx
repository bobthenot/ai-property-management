"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { errorMessage } from "@/ui/api-client";
import { Field } from "@/ui/field";
import { Notice } from "@/ui/primitives";

interface Ticket {
  documentId: string;
  duplicate: boolean;
  upload?: { url: string; path: string; token: string };
}

function mediaTypeOf(name: string): string | null {
  const n = name.toLowerCase();
  if (n.endsWith(".pdf")) return "application/pdf";
  if (n.endsWith(".txt")) return "text/plain";
  if (n.endsWith(".md")) return "text/markdown";
  return null;
}

/**
 * Lease upload straight to private storage: the app reserves the document and
 * hands back a signed URL for its exact key; the browser sends the bytes to
 * Supabase Storage, then asks the app to finalise. The file never passes
 * through the app server, so hosted request-size limits do not apply.
 */
export function LeaseUpload({
  workspaceId,
  propertyId,
  maxBytes,
  intakeId,
  afterUpload,
}: {
  workspaceId: string;
  propertyId: string;
  maxBytes: number;
  /** Phase 2: the lease intake this upload belongs to (document-first onboarding). */
  intakeId?: string;
  /** Where to go once the upload is finalised (for example the intake's review page). */
  afterUpload?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [stage, setStage] = useState<string | null>(null);

  async function api<T>(path: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
    const res = await fetch(`/api/v1/workspaces/${workspaceId}/properties/${propertyId}/documents/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
    const json = (await res.json().catch(() => null)) as (T & { error?: { code?: string; correlationId?: string; details?: { fields?: Record<string, string> } } }) | null;
    if (!res.ok || !json) {
      const fields = json?.error?.details?.fields;
      return { ok: false, message: fields ? Object.values(fields).join(" ") : errorMessage(json?.error?.code ?? "request_failed", json?.error?.correlationId) };
    }
    return { ok: true, data: json };
  }

  /** PUT the bytes straight to private storage. Retries once with a fresh URL if the first attempt fails. */
  async function putBytes(documentId: string, first: Ticket["upload"], file: File, mediaType: string): Promise<boolean> {
    let upload = first;
    for (let attempt = 0; attempt < 2 && upload; attempt += 1) {
      const res = await fetch(upload.url, { method: "PUT", body: file, headers: { "Content-Type": mediaType, "x-upsert": "false" } }).catch(() => null);
      // 200: stored. 409: already stored by an earlier, interrupted attempt; finalising will check it.
      if (res && (res.ok || res.status === 409)) return true;
      const again = await api<Ticket>(`${documentId}/upload-url`, {});
      // Storage refuses a new URL once the object exists: the earlier PUT may
      // have landed even though its response was lost. Let finalise decide.
      if (!again.ok) return true;
      upload = again.data.upload;
    }
    return false;
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setDone(null);
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    const file = form.get("file");
    const tenancyLabel = String(form.get("tenancyLabel") ?? "").trim() || "Tenancy agreement";
    const title = String(form.get("title") ?? "").trim();
    if (!(file instanceof File) || !file.size) return setError("Choose a lease file.");
    if (file.size > maxBytes) return setError(`The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    const mediaType = mediaTypeOf(file.name);
    if (!mediaType) return setError("Use a PDF, .txt or .md file.");
    setBusy(true);
    try {
      const bytes = await file.arrayBuffer();
      if (mediaType === "application/pdf" && new TextDecoder("latin1").decode(bytes.slice(0, 5)) !== "%PDF-") return setError("This file is not a PDF.");
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");

      setStage("Reserving…");
      const reserved = await api<Ticket>("lease", { originalName: file.name, mediaType, byteSize: file.size, sha256, tenancyLabel });
      if (!reserved.ok) return setError(reserved.message);
      if (reserved.data.duplicate) {
        setDone("This exact file is already here, so nothing new was uploaded.");
      } else {
        setStage("Uploading…");
        if (!(await putBytes(reserved.data.documentId, reserved.data.upload, file, mediaType))) {
          return setError("The upload did not finish. Check your connection and upload the file again.");
        }
        setStage("Checking…");
        const fin = await api<{ state: string }>(`${reserved.data.documentId}/finalize`, { tenancyLabel, ...(title ? { title } : {}), ...(intakeId ? { intakeId } : {}) });
        if (!fin.ok) return setError(fin.message);
        if (afterUpload) {
          router.push(afterUpload);
          return;
        }
        setDone("Uploaded. It is a draft: it will be checked and read next, and nothing takes effect until you confirm the terms and activate the tenancy.");
      }
      formEl.reset();
      router.refresh();
    } catch {
      setError(errorMessage("network_error"));
    } finally {
      setBusy(false);
      setStage(null);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <div className="form-grid">
        <Field label="Lease file" hint="PDF, .txt or .md, up to 10 MB">
          {(p) => <input {...p} name="file" type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" required />}
        </Field>
        <Field label="Name for this tenancy (optional)" hint='For example "Unit 3, 2026". An upload never replaces an agreement in force: amendments are reviewed and accepted separately.'>
          {(p) => <input {...p} name="tenancyLabel" maxLength={120} />}
        </Field>
        <Field label="Title (optional)" hint="Defaults to the file name">
          {(p) => <input {...p} name="title" maxLength={200} />}
        </Field>
      </div>
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      {done && <Notice tone="success" role="status">{done}</Notice>}
      <div className="row">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? (stage ?? "Working…") : "Upload lease"}
        </button>
      </div>
    </form>
  );
}
