/**
 * Per-country defaults for a property: the local currency (ISO 4217) and the
 * main language used for dates and numbers. A property's locale is
 * `<language>-<country>` (for example es-ES or en-US), so Intl formats money
 * and dates the way people in that country write them.
 *
 * This is reference data shipped with the code, like the ISO code lists it
 * comes from; it holds no customer data. Where a country has several
 * languages the most widely used one is listed, and the owner can override
 * the locale per property.
 *
 * Format: "CC:CUR:lang", one entry per country.
 */
const TABLE = `
AD:EUR:ca AE:AED:ar AF:AFN:fa AG:XCD:en AI:XCD:en AL:ALL:sq AM:AMD:hy AO:AOA:pt AR:ARS:es AS:USD:en AT:EUR:de
AU:AUD:en AW:AWG:nl AX:EUR:sv AZ:AZN:az BA:BAM:bs BB:BBD:en BD:BDT:bn BE:EUR:nl BF:XOF:fr BG:EUR:bg BH:BHD:ar
BI:BIF:fr BJ:XOF:fr BL:EUR:fr BM:BMD:en BN:BND:ms BO:BOB:es BQ:USD:nl BR:BRL:pt BS:BSD:en BT:BTN:dz BW:BWP:en
BY:BYN:be BZ:BZD:en CA:CAD:en CD:CDF:fr CF:XAF:fr CG:XAF:fr CH:CHF:de CI:XOF:fr CK:NZD:en CL:CLP:es CM:XAF:fr
CN:CNY:zh CO:COP:es CR:CRC:es CU:CUP:es CV:CVE:pt CW:ANG:nl CY:EUR:el CZ:CZK:cs DE:EUR:de DJ:DJF:fr DK:DKK:da
DM:XCD:en DO:DOP:es DZ:DZD:ar EC:USD:es EE:EUR:et EG:EGP:ar ER:ERN:ti ES:EUR:es ET:ETB:am FI:EUR:fi FJ:FJD:en
FK:FKP:en FM:USD:en FO:DKK:fo FR:EUR:fr GA:XAF:fr GB:GBP:en GD:XCD:en GE:GEL:ka GF:EUR:fr GG:GBP:en GH:GHS:en
GI:GIP:en GL:DKK:kl GM:GMD:en GN:GNF:fr GP:EUR:fr GQ:XAF:es GR:EUR:el GT:GTQ:es GU:USD:en GW:XOF:pt GY:GYD:en
HK:HKD:zh HN:HNL:es HR:EUR:hr HT:HTG:fr HU:HUF:hu ID:IDR:id IE:EUR:en IL:ILS:he IM:GBP:en IN:INR:en IQ:IQD:ar
IR:IRR:fa IS:ISK:is IT:EUR:it JE:GBP:en JM:JMD:en JO:JOD:ar JP:JPY:ja KE:KES:en KG:KGS:ky KH:KHR:km KI:AUD:en
KM:KMF:fr KN:XCD:en KR:KRW:ko KW:KWD:ar KY:KYD:en KZ:KZT:kk LA:LAK:lo LB:LBP:ar LC:XCD:en LI:CHF:de LK:LKR:si
LR:LRD:en LS:LSL:en LT:EUR:lt LU:EUR:fr LV:EUR:lv LY:LYD:ar MA:MAD:ar MC:EUR:fr MD:MDL:ro ME:EUR:sr MF:EUR:fr
MG:MGA:mg MH:USD:en MK:MKD:mk ML:XOF:fr MM:MMK:my MN:MNT:mn MO:MOP:zh MP:USD:en MQ:EUR:fr MR:MRU:ar MS:XCD:en
MT:EUR:mt MU:MUR:en MV:MVR:dv MW:MWK:en MX:MXN:es MY:MYR:ms MZ:MZN:pt NA:NAD:en NC:XPF:fr NE:XOF:fr NG:NGN:en
NI:NIO:es NL:EUR:nl NO:NOK:nb NP:NPR:ne NR:AUD:en NU:NZD:en NZ:NZD:en OM:OMR:ar PA:PAB:es PE:PEN:es PF:XPF:fr
PG:PGK:en PH:PHP:en PK:PKR:ur PL:PLN:pl PM:EUR:fr PR:USD:es PS:ILS:ar PT:EUR:pt PW:USD:en PY:PYG:es QA:QAR:ar
RE:EUR:fr RO:RON:ro RS:RSD:sr RU:RUB:ru RW:RWF:rw SA:SAR:ar SB:SBD:en SC:SCR:fr SD:SDG:ar SE:SEK:sv SG:SGD:en
SI:EUR:sl SK:EUR:sk SL:SLE:en SM:EUR:it SN:XOF:fr SO:SOS:so SR:SRD:nl SS:SSP:en ST:STN:pt SV:USD:es SX:ANG:nl
SY:SYP:ar SZ:SZL:en TC:USD:en TD:XAF:fr TG:XOF:fr TH:THB:th TJ:TJS:tg TL:USD:pt TM:TMT:tk TN:TND:ar TO:TOP:to
TR:TRY:tr TT:TTD:en TV:AUD:en TW:TWD:zh TZ:TZS:sw UA:UAH:uk UG:UGX:en US:USD:en UY:UYU:es UZ:UZS:uz VA:EUR:it
VC:XCD:en VE:VES:es VG:USD:en VI:USD:en VN:VND:vi VU:VUV:en WF:XPF:fr WS:WST:en XK:EUR:sq YE:YER:ar YT:EUR:fr
ZA:ZAR:en ZM:ZMW:en ZW:ZWG:en
`;

export interface CountryDefaults {
  countryCode: string;
  currency: string;
  /** BCP 47 locale, e.g. "es-ES". */
  locale: string;
}

/** `<language>-<country>` when this runtime can format it, else English with that country's conventions. */
function usableLocale(language: string, countryCode: string): string {
  const preferred = `${language}-${countryCode}`;
  try {
    if (Intl.NumberFormat.supportedLocalesOf([preferred]).length === 1) return preferred;
  } catch {
    // fall through
  }
  return `en-${countryCode}`;
}

const BY_COUNTRY: ReadonlyMap<string, CountryDefaults> = new Map(
  TABLE.trim()
    .split(/\s+/)
    .map((entry) => {
      const [countryCode, currency, language] = entry.split(":") as [string, string, string];
      return [countryCode, { countryCode, currency, locale: usableLocale(language, countryCode) }];
    }),
);

/** Defaults for an ISO 3166-1 alpha-2 country code, or null when unknown. */
export function countryDefaults(countryCode: string | null | undefined): CountryDefaults | null {
  if (!countryCode) return null;
  return BY_COUNTRY.get(countryCode.trim().toUpperCase()) ?? null;
}

/** Every country in the table (for tests and pickers). */
export function knownCountryCodes(): string[] {
  return [...BY_COUNTRY.keys()];
}

/**
 * The IANA time zone for a country when it has exactly one (Spain has three:
 * mainland, Ceuta and the Canaries, so it needs the property's location).
 */
export function singleTimezoneFor(countryCode: string): string | null {
  try {
    const locale = new Intl.Locale(`und-${countryCode.toUpperCase()}`) as Intl.Locale & {
      getTimeZones?: () => string[] | undefined;
      timeZones?: string[];
    };
    const zones = locale.getTimeZones?.() ?? locale.timeZones;
    return zones && zones.length === 1 ? zones[0]! : null;
  } catch {
    return null;
  }
}
