"use client";

import type { ActionRow } from "@/modules/cases";
import { CommandButton } from "@/ui/command-button";

/**
 * The owner's decision on one outbound action. Approval binds to exactly the
 * payload shown (its SHA-256); the database checks it again at send time.
 */
export function ActionDecision({ workspaceId, action, canApprove }: { workspaceId: string; action: ActionRow; canApprove: boolean }) {
  const url = `/api/v1/workspaces/${workspaceId}/actions/${action.id}/decision`;
  const p = action.payload as { channel?: string; method?: string; to?: string; text?: string };
  return (
    <div className="stack">
      {(action.status === "awaiting_approval" || action.status === "unknown") && (
        <blockquote className="muted">
          {(p.channel ?? p.method ?? "message").toUpperCase()} to {p.to ?? "the contact"}: {p.text}
        </blockquote>
      )}
      {canApprove && action.status === "awaiting_approval" && (
        <span className="row">
          <CommandButton url={url} body={{ expectedVersion: action.version, decision: "approve", payloadSha256: action.payloadSha256 }} label="Approve and send" tone="primary" confirm="Send exactly this message?" />
          <CommandButton url={url} body={{ expectedVersion: action.version, decision: "reject" }} label="Reject" tone="ghost" />
        </span>
      )}
      {canApprove && action.status === "approved" && <CommandButton url={url} body={{ expectedVersion: action.version, decision: "revoke" }} label="Revoke approval" tone="ghost" confirm="It will not be sent." />}
      {canApprove && action.status === "unknown" && (
        <span className="row">
          <CommandButton url={url} body={{ expectedVersion: action.version, decision: "confirm_sent" }} label="It was received" />
          <CommandButton url={url} body={{ expectedVersion: action.version, decision: "confirm_not_sent" }} label="It was not received" tone="ghost" />
        </span>
      )}
      {!canApprove && action.status === "awaiting_approval" && <span className="muted">An owner or admin approves messages.</span>}
    </div>
  );
}
