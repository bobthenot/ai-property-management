"use client";

import type { ConsentRequestItem } from "@/modules/paperwork";
import { CommandButton } from "@/ui/command-button";

/**
 * The owner's decision on a tenant's request. The text the tenant will get is
 * shown in the confirmation, because the click approves sending it.
 */
export function ConsentDecision({
  workspaceId,
  item,
  messages,
}: {
  workspaceId: string;
  item: ConsentRequestItem;
  messages: { approve: string; decline: string };
}) {
  const url = `/api/v1/workspaces/${workspaceId}/consent-requests/${item.id}/decision`;
  const canApprove = item.status === "requested" || item.status === "signed";
  return (
    <span className="row">
      {canApprove && (
        <CommandButton
          url={url}
          body={{ expectedVersion: item.version, decision: "approve" }}
          label={item.status === "signed" ? "Approve and sign" : "Approve"}
          tone="primary"
          confirm={
            <>
              {item.status === "signed" ? "Your approval is recorded as your signature on the agreement. " : ""}The tenant gets this text: &ldquo;{messages.approve}&rdquo;
            </>
          }
        />
      )}
      <CommandButton
        url={url}
        body={{ expectedVersion: item.version, decision: "decline" }}
        label="Decline"
        tone="ghost"
        confirm={<>The tenant gets this text: &ldquo;{messages.decline}&rdquo;</>}
      />
    </span>
  );
}
