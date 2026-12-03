"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { errorMessage } from "@/ui/api-client";
import { Field } from "@/ui/field";
import { Notice } from "@/ui/primitives";

export function LeaseUpload({ workspaceId, propertyId, maxBytes }: { workspaceId: string; propertyId: string; maxBytes: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setDone(null);
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) return setError("Choose a lease file.");
    if (file.size > maxBytes) return setError(`The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/workspaces/${workspaceId}/properties/${propertyId}/documents/lease`, {
        method: "POST",
        body: form,
        credentials: "same-origin",
      });
      const body = (await res.json().catch(() => null)) as { duplicate?: boolean; error?: { code?: string; correlationId?: string; details?: { fields?: Record<string, string> } } } | null;
      if (!res.ok) {
        const fields = body?.error?.details?.fields;
        setError(fields ? Object.values(fields).join(" ") : errorMessage(body?.error?.code ?? "request_failed", body?.error?.correlationId));
        return;
      }
      setDone(body?.duplicate ? "This exact file is already here, so nothing new was uploaded." : "Uploaded. It will be checked and read next; the values appear under Facts and review.");
      (event.target as HTMLFormElement).reset();
      router.refresh();
    } catch {
      setError(errorMessage("network_error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <div className="form-grid">
        <Field label="Lease file" hint="PDF, .txt or .md, up to 10 MB">
          {(p) => <input {...p} name="file" type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" required />}
        </Field>
        <Field label="Tenancy" hint='Which tenancy this lease is for, for example "Unit 3, 2026". A newer lease for the same tenancy replaces the old one.'>
          {(p) => <input {...p} name="tenancyLabel" maxLength={120} required />}
        </Field>
        <Field label="Title (optional)" hint="Defaults to the file name">
          {(p) => <input {...p} name="title" maxLength={200} />}
        </Field>
      </div>
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      {done && <Notice tone="success" role="status">{done}</Notice>}
      <div className="row">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Uploading…" : "Upload lease"}
        </button>
      </div>
    </form>
  );
}
