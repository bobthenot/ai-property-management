/**
 * Landlord follow-up (audit H3): when a texting agent tells a tenant that the
 * landlord will get back to them, the runtime records a review flag whose
 * reason starts with this prefix. The owner's Inbox shows it as "A tenant is
 * waiting for your reply" until someone marks it done.
 */
export const LANDLORD_FOLLOW_UP_PREFIX = "Tenant is waiting for you: ";

/** review_flags.reason is clean text of at most 500 characters. */
export const LANDLORD_FOLLOW_UP_MAX = 500;

/** The flag's reason: the prefix, why the agent handed off, and what the tenant wrote. */
export function landlordFollowUpReason(note: string, tenantText: string): string {
  const clean = (s: string) =>
    s
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const why = clean(note).slice(0, 160) || "the assistant could not answer";
  const said = clean(tenantText).slice(0, 240);
  return `${LANDLORD_FOLLOW_UP_PREFIX}${why}.${said ? ` They wrote: "${said}"` : ""}`.slice(0, LANDLORD_FOLLOW_UP_MAX).trim();
}
