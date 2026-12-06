# Triana: connecting dormakaba Mobile Access (deployment plan)

**Status, 5 December 2026:** research only; nothing is connected. Ledger tasks TRI-017 (connection) and TRI-022 (arrival set-up). Physical access is **high risk**: issuing or revoking keys needs a separate founder authorisation, a manual fallback and an independent review.

**Goal (founder-reported).** When a resident's agreement is activated with a start date, they get arrival instructions and their mobile access before moving in, so Local operations has to help much less on arrival. Access ends at move-out.

## What "dormakaba Mobile Access" is

"dormakaba mobile access" is a shared **phone app** that holds keys issued by several different dormakaba systems ([App Store](https://apps.apple.com/us/app/id1247902052); [dormakaba](https://www.dormakaba.com/hr-hr/ponuda/products/electronic-access-data/technology-and-function-principals/mobile-access--ka_196875)). Which **system** Triana runs decides what can be connected. The best clue is the admin tool Local operations uses.

| System | Made for | Residents get keys by | Time-limited keys | Integration | Fit for Triana |
|---|---|---|---|---|---|
| **resivo** | Multi-family rentals, property managers | An invitation code for the resivo home app; keys shared on by phone number open in Mobile Access | Yes | Cloud API (owner ID, client ID and secret, owner rights); used by third parties such as anny | **Best match for co-living** (Spain is in its project list) |
| **exivo** | Small businesses, bookings | An invitation by email or SMS, or a key in the Mobile Access app; a link and PIN; a keypad PIN | Yes | REST/JSON with webhooks (site ID, API key and secret from the exivo app); used by anny | Plausible |
| **evolo smart** | Homes, small sites (up to 200 users) | Keys sent to the Mobile Access app from the evolo smart app | Doors and times can be set (unconfirmed) | **No cloud API found**; reportedly works offline | Plausible; **Stage 0 only** |
| exos, Ambiance, Community/Lyazon | Enterprise, hotels, the Americas | — | — | Partner interfaces | Unlikely |

**Unknown:**
- API documentation, endpoints and cost;
- whether a partner programme is needed;
- whether a **read-only** credential exists (none is documented; keys appear to cover the whole site).

**Known:** a revoked resivo key takes effect only when the resident's app refreshes, so **the end date must be set when the key is issued**, not only revoked later.

## Staged plan

**Stage 0: no connection (can start once residents are participants, TRI-020).**
- **A pre-arrival page and checklist for each resident:**
  - which app to install and how to use the invitation;
  - which doors;
  - what to do if it fails, and who to call.
- **An expected-access list** built from tenancies (room, doors, start and end dates). Local operations compares it with the dormakaba admin tool by hand.
- **Reminders to Local operations:** "invite sent?" before move-in, "access removed?" at move-out, and a weekly list of mismatches.
- **No access changes.** If Triana runs evolo smart or an offline system, Stage 0 is the whole deliverable.

**Stage 1: read-only (only for resivo or exivo, and only if the vendor documents read endpoints).**
- The founders ask the installer for the API documentation and whether a read-only key exists.
- The key is kept outside the web runtime (agent or worker secrets) and used for reads only, enforced in our code. Without a vendor read-only scope, that is our own least-privilege control over a key that can also write.
- The users and validity dates are compared with tenancies. Only the minimum fields are stored.

**Stage 2: issue and end access (separate founder authorisation).**
- Create the user and invitation with validity from move-in to move-out, plus a small grace period, **set when the key is issued**. Revoke at move-out as a second safeguard. Extend for late move-outs.
- Every call goes through the existing approval lifecycle. The approval names the person and the dates.
- **Prerequisites:**
  - the credential held outside the web runtime, and rotated;
  - an audit row for every call;
  - idempotency;
  - a manual fallback in the admin tool;
  - a physical backup (card, PIN or key);
  - a named founder approver;
  - a test on one door with a staff or synthetic user before any resident.

## Questions for Local operations

Never share passwords or API keys. Keep any photos in `~/property-os-private/`, outside the repository.

1. Which tool do you use to give access: a website, a phone app or desktop software? What is it called? (A screenshot of the logo or address is enough.)
2. Which app(s) do residents install: dormakaba mobile access, resivo home, evolo smart, other?
3. How does a resident get access today, step by step? How long does it take, and what goes wrong?
4. Who holds the owner or admin account?
5. Is there an "API" or "Integrations" section in the admin settings? (Yes or no only.)
6. Is the system online (a gateway or hub)? Can you change access remotely?
7. How many doors are there (street, common areas, rooms)? Do they have keypads? Is there a photo of the lock or reader?
8. Who installed it? Is there a service contract or a subscription invoice?
9. How is access removed at move-out today? Are there fallback cards, PINs or keys, and who holds them?
10. Can keys be time-limited in your tool?

## Privacy and safety

- **Access logs reveal movements.** Don't import entry events by default. If Stage 1 needs them, use them only for reconciliation, keep them briefly, and never send them to model prompts (GDPR purpose limitation; real-data gate TRI-001).
- **Never lock someone out.** No automatic revoke before the agreed move-out. Local operations keeps a manual override, with a manual path for emergencies.
- **A leaked site-wide key is a building-wide breach.** Treat it like the database password.
