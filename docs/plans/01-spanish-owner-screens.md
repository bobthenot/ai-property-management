# Plan 1: Spanish owner screens

**Ledger:** TRI-010 (Sol's PR #21), after TRI-008 (property locale, PR #22, merged). **Workflow:** 10, "The Owner reviews finances, issues and decisions in Spanish". **Risk:** low.

## Goal

The Owner of a Spanish property uses the whole owner app in Spanish: menus, Overview, Finances, Maintenance, Tenancies, Inbox, Documents and Settings, with money and dates already in es-ES style from PR #22. Language is chosen per person (TRI-010, gap analysis answer 5), not per property, because Local operations may prefer English while the Owner wants Spanish.

## Current state on main

- `src/app/layout.tsx` hard-codes `<html lang="en">`. There is no translation library and no message catalog.
- 66 `.tsx` files under `src/app` and `src/ui` hold English literals inline. Enumeration labels are centralised in `src/ui/labels.ts` (104 lines), which is the easiest part to translate.
- PR #22 added `properties.locale` and `src/modules/locale/format.ts`: money and dates already follow the property (`1234,50 €`, `7 dic 2026`).
- Wording is Australian in places ("bond", "lodgement", "tradie"), per the gap analysis.
- Tenant SMS replies already come in English or Spanish (`src/intelligence/maintenance/replies.ts`); that is separate and not changed here.

## Design

1. **Library.** Use `next-intl` (works with the App Router and server components, Next 16). Messages live in `src/i18n/messages/en.json` and `es.json`, namespaced by screen (`overview`, `finances`, `maintenance`, `tenancies`, `inbox`, `documents`, `settings`, `nav`, `labels`, `errors`).
2. **No locale in the URL.** The language comes from the signed-in member's preference, so links shared between founders keep working. `src/i18n/request.ts` reads it once per request.
3. **Who decides the language**, in order: the member's saved preference; else the browser's `Accept-Language` if it is `es` or `en`; else English.
4. **Language vs. format.** Interface language follows the person. Money and dates keep following the property (PR #22), so a Spanish Owner looking at an Australian property sees Spanish words with AUD amounts. This is deliberate and matches TRI-008.
5. **Labels.** `src/ui/labels.ts` becomes message keys (`labels.spaceKind.bedroom`), so server and client components share them.
6. **Wording by jurisdiction.** A few terms differ by country, not language: bond vs. deposit (*fianza*), tradie vs. contractor. Keep a small term map keyed by the property's country (`src/modules/locale/countries.ts`) and use it inside messages (`{deposit}`), rather than separate catalogs per country.
7. **Order of work.** Navigation and Overview, then Finances, then Maintenance and Inbox, then Tenancies and term review, then Documents and Settings. Each step is shippable.
8. **Agent-generated text** shown in the owner UI (case summaries, alerts) stays in the language it was written in for now. Summaries are written in English by design (`agent.ts`); translating them is a later item.
9. **Owner texts and emails** from the platform (owner notifier, dispatch copies) follow the owner's language preference too. Only the strings in `src/intelligence/owner-notifier.ts` and `maintenance/dispatch.ts` that the owner reads are in scope.

## Schema and migration changes

One small forward migration, `2026120902xxxx_member_language.sql` (after `20261208010000`):

- `public.member_preferences (user_id uuid primary key references auth.users, language text not null check (language in ('en','es')), updated_at timestamptz)`. One row per person, not per membership, since language is personal.
- RLS: a user may select only their own row. Writes through `public.set_my_language(p_language text)` (security definer, audited like other member commands).
- Bump the readiness version.

## Tests

- Unit: every key in `en.json` exists in `es.json` and the reverse (a catalog parity test fails on drift); no message has an unbalanced `{placeholder}`.
- Lint: a rule (or a simple script in CI) that flags new JSX string literals in `src/app/w/**` once a screen is converted.
- Security: a user cannot read or set another user's preference (`tests/security/`).
- e2e: switch to Spanish in Settings; Overview, Finances and the nav render Spanish; amounts on a Spanish property render `1234,50 €`.
- Acceptance: run the existing scenario once in each language.

## Open questions

1. Who translates? Proposal: Claude drafts `es.json`, the Owner (or Sol) reviews the property and money terms. Spain-specific terms such as *fianza*, *IBI*, *comunidad* need a native check.
2. Should the language switch live in Settings only, or also in the top bar?
3. Do Local operations and Cleaning & inspection get Spanish screens too? Per the gap analysis they work by messaging first, so probably not yet.

## Overlap with Sol's PR #21

PR #21 edits `src/app/w/[workspaceId]/finances/[tenancyId]/page.tsx`, the lease term review and the intake page, and `src/ui/simple-form.tsx`. Start after PR #21 merges, or rebase on it, to avoid conflicts in those files.
