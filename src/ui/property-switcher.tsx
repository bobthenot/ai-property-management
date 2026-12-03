"use client";

import { useRouter } from "next/navigation";

export function PropertySwitcher({
  workspaceId,
  currentId,
  properties,
}: {
  workspaceId: string;
  currentId: string;
  properties: { id: string; label: string }[];
}) {
  const router = useRouter();
  if (properties.length < 2) return null;
  return (
    <label className="row faint">
      <span>Switch property</span>
      <select
        className="select"
        value={currentId}
        onChange={(e) => router.push(`/w/${workspaceId}/properties/${e.target.value}`)}
      >
        {properties.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </select>
    </label>
  );
}
