/**
 * Primary owner sections that are built as domain code but have no tables
 * yet. They stay visible and honestly labelled: no section shows sample
 * data as if it were the owner's (fixtures live only in the local review
 * surface, which is never deployed).
 */
export const WORKSPACE_SECTIONS = [
  {
    slug: "tenancies",
    label: "Tenancies",
    title: "Tenancies",
    waitsFor: "the tenancy and lease-version tables from the consolidated schema",
    built: "Onboarding from an uploaded agreement with term-by-term review, fixed-term and periodic states, renewals, notice, bond and obligations, multiple agreements per property, and optional room-level rights.",
  },
  {
    slug: "inbox",
    label: "Inbox",
    title: "Inbox",
    waitsFor: "the inbound message storage and identity resolution from the channel work",
    built: "Linking messages to tenancies, cases and documents, and the list of what needs your attention.",
  },
  {
    slug: "maintenance",
    label: "Maintenance",
    title: "Maintenance",
    waitsFor: "the maintenance request and dispatch tables from the consolidated schema, plus case tables",
    built: "Cases above incoming requests, impact on each tenancy, repair status kept apart from who pays, contractor quotes and dispatches that wait for your approval.",
  },
  {
    slug: "finances",
    label: "Finances",
    title: "Finances",
    waitsFor: "tenancies, then payment, expense and statement tables",
    built: "Rent schedules from confirmed terms, bank-export import and reconciliation, arrears and paid-to dates, expenses with invoices, income and expense summaries, and agency statement checks. No payments are processed and no funds are held.",
  },
  {
    slug: "documents",
    label: "Documents",
    title: "Documents",
    waitsFor: "private document storage and evidence from the consolidated schema",
    built: "Agreements, condition reports, ledgers, bond records and statements feed onboarding and finance, always with the passage each value came from.",
  },
] as const;

export type WorkspaceSectionSlug = (typeof WORKSPACE_SECTIONS)[number]["slug"];
