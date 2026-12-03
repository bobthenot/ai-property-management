"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { Membership } from "@/modules/records";
import { apiRequest, errorMessage } from "@/ui/api-client";
import { label, MEMBER_ROLE_LABELS } from "@/ui/labels";
import { Badge, Notice } from "@/ui/primitives";

export function MembersManager({
  workspaceId,
  members,
  currentUserId,
  callerRole,
}: {
  workspaceId: string;
  members: Membership[];
  currentUserId: string;
  callerRole: string;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<{ tone: "danger" | "success"; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const canManage = callerRole === "owner" || callerRole === "admin";

  async function update(member: Membership, body: Record<string, unknown>) {
    setBusyId(member.id);
    setMessage(null);
    const result = await apiRequest(`/api/v1/workspaces/${workspaceId}/members/${member.id}`, {
      method: "PATCH",
      body: { ...body, expectedVersion: member.version },
    });
    setBusyId(null);
    if (result.ok) {
      setMessage({ tone: "success", text: `Updated ${member.displayName}.` });
    } else {
      setMessage({ tone: "danger", text: errorMessage(result.code, result.correlationId) });
    }
    router.refresh();
  }

  return (
    <div className="stack">
      {message && (
        <Notice tone={message.tone} role={message.tone === "danger" ? "alert" : "status"}>
          {message.text}
        </Notice>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Member</th>
              <th scope="col">Role</th>
              <th scope="col">Status</th>
              {canManage && <th scope="col">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const isSelf = m.userId === currentUserId;
              const ownerLocked = callerRole !== "owner" && m.role === "owner";
              const editable = canManage && !isSelf && !ownerLocked && m.status === "active";
              return (
                <tr key={m.id}>
                  <td>
                    {m.displayName} {isSelf && <Badge>You</Badge>}
                  </td>
                  <td>
                    {editable ? (
                      <select
                        className="select"
                        aria-label={`Role for ${m.displayName}`}
                        value={m.role}
                        disabled={busyId === m.id}
                        onChange={(e) => void update(m, { action: "change_role", role: e.target.value })}
                      >
                        {(callerRole === "owner" ? ["owner", "admin", "editor", "viewer"] : ["admin", "editor", "viewer"]).map((r) => (
                          <option key={r} value={r}>
                            {label(MEMBER_ROLE_LABELS, r)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      label(MEMBER_ROLE_LABELS, m.role)
                    )}
                  </td>
                  <td>
                    <Badge tone={m.status === "active" ? "success" : "neutral"}>{m.status === "active" ? "Active" : "Access revoked"}</Badge>
                  </td>
                  {canManage && (
                    <td>
                      {editable && (
                        <button
                          type="button"
                          className="btn btn-danger btn-small"
                          disabled={busyId === m.id}
                          onClick={() => {
                            if (window.confirm(`Revoke ${m.displayName}'s access to this workspace? It takes effect immediately.`)) {
                              void update(m, { action: "revoke" });
                            }
                          }}
                        >
                          Revoke access
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
