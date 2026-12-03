# Legal and accommodation sub-agent

Code: `src/intelligence/legal/`. Owner alerts: `src/intelligence/owner-notifier.ts`.

## What it handles

Texts about accommodation requests (disability, health, pregnancy, assistance animals), discrimination or harassment, retaliation or eviction, lawyers, courts, tribunals and agencies, withholding rent, and disputed charges. Words are matched in code (`legal/categories.ts`), so a hit goes to legal even if the director picks something else or fails. The director can also pick legal on its own; those cases are labelled "other".

## What it does

1. **Never answers the substance.** No model is called. The reply is fixed text, and a test checks it has no test-line wording.
2. **Opens a case** with the tenant's exact words. The record is append-only, kept for the tenancy and after, and counts as protected activity. The Compliance agent's retaliation guard reads it with `forTenant()`. Accommodation cases are marked sensitive, so health details stay on the case.
3. **Alerts the owner** by text with the tenant's words, the category and a 6-character case code. Alerts go through the same gates as every text: `SMS_LIVE_SENDS=true`, and `OWNER_PHONE` must be on `SMS_ALLOWED_NUMBERS`.
4. **Tells the truth.** The tenant hears "I've shared this with your landlord" only if the alert was sent. Otherwise they hear that their message was recorded and a person will contact them, and the alert is retried every 15 minutes.
5. **Accommodation requests** are told the date the request was recorded, in the property's time zone. No outcome is promised.
6. **Sticky handoff.** Later texts in the conversation are added to the same case with a short holding reply, and the owner is told, until the owner closes the case. Danger still wins: the hazard screen and the director's safety pick run first.
7. **Repairs aren't lost.** A repair mentioned in a legal text is recorded on the case, and the owner alert says to handle it as usual.
8. **Reminders.** The owner gets a reminder after 24 hours with no acknowledgement. The backup contact (`OWNER_BACKUP_PHONE`) is told after 48 hours, without the tenant's words.

## Owner commands (test line)

```
npm run legal:cases                       # open cases
npm run legal:cases -- show <code>        # every event on a case
npm run legal:cases -- ack <code> [note]  # you've contacted the tenant; reminders stop
npm run legal:cases -- close <code> [note]
```

The record is in Supabase: `legal_case_events` (append-only, the tenant's own words) and `legal_cases` (their projection, readable by workspace members). See [agent-data.md](agent-data.md).

## Not yet

- Email alerts to the owner, which will come with the email channel.
- A database table and an owner inbox screen, which will replace the JSONL file and CLI once the shared case store (M5) exists.
- Acknowledging by text from the owner's phone. On the test line the owner and the tenant use the same phone, so the two can't be told apart yet.
