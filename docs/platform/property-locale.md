# Property country settings from the address (TRI-008)

When an owner adds a property, they find its address in a maps search. The
country the address is in fills in the property's settings, which the owner
checks (and can change) before saving:

| Setting | Comes from | Can change later? |
|---|---|---|
| Country, street, city, region, postcode | The picked address | Yes |
| Currency | The country (`src/modules/locale/countries.ts`) | No (fixed at creation, as before) |
| Jurisdiction (ISO 3166-2) | Country + region code (e.g. `ES-AN`, `US-CA`, `GB-ENG`); the owner picks it when the region has no usable code | No |
| Time zone | The country when it has one zone, else the Time Zone API at the address | Yes |
| Money and date format (`properties.locale`, e.g. `es-ES`) | The country's main language + the country | Yes, any time (`set_property_locale`) |

The same search is on "Start a lease" when the agreement is for a new
property.

## Formatting

`src/modules/locale/format.ts` is the one place money and dates are
formatted. Pages use `workspaceFormatting(client, workspaceId)` (or
`propertyFormatter` for one property). A property with no stored locale uses
its country's default, so existing properties need no backfill: a Spanish
property shows `1234,50 €` and `7 dic 2026`, a US one `$1,234.50` and
`Dec 7, 2026`. Plain calendar dates never shift with time zones.

## Maps provider

Google Places API (New): Autocomplete and Place Details with one session
token per search-and-pick, plus the Time Zone API for countries with several
zones. Behind `AddressLookup` (`src/integrations/maps`):

- `GOOGLE_MAPS_API_KEY` set: Google. The key is server-only; the browser
  calls `/api/v1/workspaces/:id/address-lookup`, which checks membership.
- Unset: `local`, `ci` and `preview` use `FakeAddressLookup` (synthetic
  addresses, no network). Staging without a key falls back to typing the
  address (`MAPS_PROVIDER=fake` forces the fake).

Coordinates are used only to find the time zone and are not stored, in line
with Google's caching terms.

## Schema

Migration `20261207000000_property_locale.sql` (schema
`2026-12-07.property-locale`) adds the nullable `properties.locale` column
and the `set_property_locale` command (editors and above, versioned,
audited). Not yet applied to hosted staging.
