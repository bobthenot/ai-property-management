"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiRequest, errorMessage } from "@/ui/api-client";

export function RetryExtraction({ workspaceId, propertyId, documentId }: { workspaceId: string; propertyId: string; documentId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <button
        className="btn btn-secondary btn-small"
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const res = await apiRequest(`/api/v1/workspaces/${workspaceId}/properties/${propertyId}/documents/${documentId}/extract`, { method: "POST", body: {} });
          setBusy(false);
          if (!res.ok) setError(errorMessage(res.code, res.correlationId));
          else router.refresh();
        }}
      >
        Read again
      </button>
      {error && <div className="error">{error}</div>}
    </div>
  );
}
