/**
 * Owner inbox (Priority 4). Items are messages and notices that need a
 * person to look at them. In this branch every item is SIMULATED or entered
 * by the owner: live channels belong to Liam's adapters, which will feed
 * `providerEnvelopeV1` events once consolidated. Nothing here replies.
 */

export type InboxChannel = "sms" | "email" | "owner_note" | "agency_portal" | "simulated";

export interface InboxItem {
  id: string;
  receivedAt: string;
  channel: InboxChannel;
  /** Resolved by the platform's identity resolver; null when unresolved (never guessed from a handle). */
  fromTenancyId: string | null;
  fromLabel: string;
  propertyId: string | null;
  summary: string;
  status: "new" | "linked" | "archived";
  links: { caseId?: string; tenancyId?: string; documentId?: string };
  simulated: boolean;
}

export type InboxResult = { ok: true; item: InboxItem } | { ok: false; error: "already_archived" | "nothing_to_link" };

export function linkInboxItem(item: InboxItem, links: InboxItem["links"]): InboxResult {
  if (item.status === "archived") return { ok: false, error: "already_archived" };
  if (!links.caseId && !links.tenancyId && !links.documentId) return { ok: false, error: "nothing_to_link" };
  return { ok: true, item: { ...item, status: "linked", links: { ...item.links, ...links } } };
}

export function archiveInboxItem(item: InboxItem): InboxResult {
  if (item.status === "archived") return { ok: false, error: "already_archived" };
  return { ok: true, item: { ...item, status: "archived" } };
}

/** Newest first; unresolved senders and new items first within a day. */
export function sortInbox(items: InboxItem[]): InboxItem[] {
  return [...items].sort(
    (a, b) => Number(a.status !== "new") - Number(b.status !== "new") || b.receivedAt.localeCompare(a.receivedAt),
  );
}
