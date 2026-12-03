"use client";

import { apiRequest } from "@/ui/api-client";

/** Opens the original lease at a page through a short-lived private link. */
export function SourceLink({ workspaceId, propertyId, documentId, page, children }: { workspaceId: string; propertyId: string; documentId: string | null; page: number | null; children: React.ReactNode }) {
  if (!documentId) return <>{children}</>;
  return (
    <button
      type="button"
      className="btn btn-ghost btn-small"
      onClick={async () => {
        const res = await apiRequest<{ url: string }>(`/api/v1/workspaces/${workspaceId}/properties/${propertyId}/documents/${documentId}/file${page ? `?page=${page}` : ""}`);
        if (res.ok) window.open(res.data.url, "_blank", "noopener,noreferrer");
      }}
    >
      {children}
    </button>
  );
}
