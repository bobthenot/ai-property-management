# NSW rules register (draft)

**Status:** working notes from public government and community-legal sources, checked 1 December 2026. This is **not legal advice and not an executable rule pack.** No rule here goes live in the deadline engine until counsel has reviewed it, its wording and its edge cases. If a rule is missing or unreviewed, the product blocks the dependent action and says so; it never falls back to another jurisdiction's rule.

## 1. Rule record format

Each live rule is stored as: `jurisdiction`, `key`, `typedValue`, `conditions`, `citation`, `sourceUrl`, `sourceExcerptRef`, `effectiveFrom`, `effectiveUntil`, `version`, `reviewStatus` (draft, in review, approved, retired), `reviewedBy`, `reviewedAt`, `templateVersion` (if any), `testIds`.

## 2. Starter set for the pilot: event-triggered deadlines

| Key | Draft rule | Trigger | Source (public) | Status |
| --- | --- | --- | --- | --- |
| `pets.response_days` | Landlord must respond in writing to a pet application within 21 days. If there is no response within 21 days, the pet is approved without conditions. Refusal only on permitted grounds. Tenant may apply to NCAT within 28 days of a refusal. Assistance animals need no consent. Consent continues for the life of the animal even if the landlord changes. Strata by-laws may also require approval | Pet application (approved form) received | [NSW Gov: pets in rentals](https://www.nsw.gov.au/housing-and-construction/rules/pets-rentals); [Legal Aid NSW](https://www.legalaid.nsw.gov.au/my-problem-is-about/my-housing/tenancy); [Fair Trading: rental law changes](https://nsw.gov.au/departments-and-agencies/fair-trading/changes-to-rental-laws) | Draft; counsel to confirm how "given" is dated for email |
| `smoke_alarm.repair_business_days` | Repair or replace a non-working smoke alarm (including a removable battery) within 2 business days of becoming aware. If the landlord does not, the tenant may in some cases do it and be reimbursed within 7 days. Strata exceptions apply | Tenant or inspection reports a fault | [NSW Gov: smoke alarms](https://www.nsw.gov.au/housing-and-construction/rules/smoke-alarms-a-rental-property); [REINSW summary](https://reinsw.com.au/Web/Posts/Latest_News/2020/04_April/RTA_in_Focus_Smoke_Alarms) | Draft |
| `smoke_alarm.annual_check` | Check alarms every year; replace removable batteries every year (lithium per manufacturer); replace alarms within 10 years of manufacture or earlier per manufacturer | Annual from last recorded check | [Fire and Rescue NSW](https://www.fire.nsw.gov.au/page.php?id=439); NSW Gov page above | Draft |
| `urgent_repair.tenant_route` | If the tenant cannot contact the landlord, or the landlord does not act in a reasonable time, the tenant may have urgent repairs done (using approved or preferred tradespeople listed in the tenancy agreement) and be reimbursed for reasonable costs up to $1,000 | Urgent repair reported | [NSW Gov: getting repairs done](https://www.nsw.gov.au/housing-and-construction/renting-a-place-to-live/getting-repairs-done); [RTA 2010 s64](https://www5.austlii.edu.au/au/legis/nsw/consol_act/rta2010207/s64.html) | Draft |
| `urgent_repair.reimburse_days` | Reimburse within 14 days of the tenant's written notice with receipts | Tenant's written notice received | Same sources | Draft |
| `rent_increase.min_interval_months` | No increase within the first 12 months of an agreement; at least 12 months between increases; applies to fixed-term and periodic agreements (limited exceptions for increases written into the agreement) | Owner plans an increase | [NSW Gov: rent increases](https://www.nsw.gov.au/housing-and-construction/rules/when-and-how-rent-can-be-increased) | Draft |
| `rent_increase.notice_days` | At least 60 days' written notice (email allowed), stating the new rent and the start date. Tenant may apply to NCAT within 30 days about an excessive increase | Owner plans an increase | Same; [RLC guide](https://rlc.org.au/sites/default/files/2024-04/Understanding%20Your%20Rights%20Regarding%20Rent%20Increases%20in%20NSW.pdf) | Draft; product only reminds and checks dates, never serves the notice |
| `entry.notice` | Notice periods for access vary by purpose (for example, repairs vs inspections; inspections limited in number per year) | Owner plans entry | [Tenants' Union factsheet](https://www.tenants.org.au/factsheet-introduction) (community legal source) | **Needs primary source and counsel** |
| `termination.notice` | Since 19 May 2025, landlords must give a reason to end a lease; minimum notice periods depend on the ground and agreement type | Owner considers ending a tenancy | [Fair Trading: rental law changes](https://www.nsw.gov.au/departments-and-agencies/fair-trading/news/changes-to-rental-laws); Legal Aid NSW | **Out of product scope**: the product only tells the owner to get advice |

## 3. Standing obligations and facts the product relies on

| Topic | Draft position | Source | Product behaviour |
| --- | --- | --- | --- |
| Urgent repairs list | The RTA defines urgent repairs (for example a burst water service or serious leak; also gas leaks, dangerous electrical faults, failure of essential services and landlord-supplied appliances). **Confirm the full list against RTA 2010 s62** | Legal Aid NSW FAQs; RTA 2010 | Hazard list for the safety screen and the urgent tier |
| Rent payment | Landlords must offer a fee-free way to pay rent, such as bank transfer; Centrepay must be offered from 2 March 2026 | Fair Trading rental law changes | Owner checklist item; the product never collects rent |
| Bond | Held by NSW Fair Trading via Rental Bonds Online; bond capped at 4 weeks' rent | Fair Trading Landlord Information Statement | Store the reference; guide the owner; never receive or release a bond |
| No-grounds termination ended | Reason required to end a lease from 19 May 2025 | Fair Trading | Escalate to the owner; recommend advice |
| Smart Rental Bonds | Portable bond scheme rolling out from mid-2026 | NSW Government releases | Track; no product feature yet |

## 4. Laws that shape the product itself

| Area | What we know (public sources) | Why it matters |
| --- | --- | --- |
| Agent licensing | A real estate licence is needed to sell, lease and manage real estate on behalf of clients. Fair Trading guidance on administrative roles says sending work orders is admin work, but authorisation to carry out a work order must come from a licence holder (agency context) | Whether software that drafts, sends or tracks on an owner's behalf counts as "managing on behalf of" needs counsel. Design default: the owner decides and sends; the platform never holds itself out as manager |
| Tenant privacy (NSW) | The Residential Tenancies Amendment (Protection of Personal Information) Bill 2025 passed in September 2026 and is expected to commence in early 2027. It applies the Australian Privacy Principles to landlords, agents and persons engaged by them (or by tenants) to deal with tenants' personal information. Penalties up to $49,500 for corporations. Standardised application form; disclosure of AI-altered listing images | Likely applies to us from commencement; build the privacy programme before the first real document ([architecture.md](architecture.md) §9) |
| Commonwealth privacy | The 2026 Tranche 2 exposure draft does not remove the small-business exemption | The NSW law is likely the operative obligation for a small company; counsel to confirm |
| SMS | From 1 July 2026, alphanumeric sender IDs must be registered; registration needs an ABN | Only relevant if SMS is added (R4) |

## 5. Questions for counsel

1. Which of these, if any, would make the company act "on behalf of" a landlord for reward under the Property and Stock Agents Act 2002: (a) drafting messages the owner sends from their own email; (b) sending owner-approved emails from a platform address; (c) sending quote requests to tradies the owner chose; (d) tracking and following up repairs; (e) preparing questions about an agency's statement? Does suggesting a tradie change the answer?
2. Is the company a "residential tenancy entity" under the Protection of Personal Information amendment? Which obligations apply, from what date, and are there transitional provisions? What applies before commencement?
3. Can an owner lawfully give us agency statements and tenant emails containing tenants' personal information? What notice must reach tenants, and how should the direct-collection provisions apply when the owner forwards emails?
4. Cross-border disclosure (APP 8) for model and storage providers: what contracts and notices are needed if processing is outside Australia?
5. For each starter-set rule above: confirm wording, how dates run when documents arrive by email, business-day and holiday rules, and edge cases (co-tenants, strata, agreements with written-in increases).
6. Safety: what must the tenant-facing template say? Does an alert-only design (no dispatch) create negligence exposure if the owner is unreachable? How should nominated urgent-repair tradespeople be presented?
7. Australian Consumer Law: limits on disclaimers for a software service; unfair contract terms in a standard-form subscription; substantiating claims about time or money saved.
8. Spam Act: are tenant and tradie notifications "commercial electronic messages"? What consent and unsubscribe rules apply?
9. Electronic service: when may notices (rent increase, entry) be given by email, and what tenant consent is required? (The product only reminds; the owner serves.)
10. Rent records: what must a self-managing landlord keep, in what form and for how long? Our export must meet it.
11. Strata: any restriction on contacting a strata or building manager on an owner's instruction?
12. Statement findings about an agency: how should they be worded to avoid defamation or interference risk?
13. Corporate set-up for selling to NSW owners: entity location, director and founder eligibility, IP assignment, and whether an ABN or GST registration is needed at pilot scale. (Founders confirm their own work-rights conditions privately.)
