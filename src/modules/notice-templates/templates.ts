/**
 * Notice templates (plan 9). Each has a text per language with placeholders
 * the owner fills in. The owner sees and approves the exact text of every
 * language version before anything is sent; no model writes the final text.
 */

export type NoticeLang = "en" | "es";

export interface NoticeTemplate {
  key: string;
  label: string;
  fields: { name: string; label: string; placeholder: string }[];
  /** Someone will go into the tenants' homes: entry notice rules apply. */
  entry?: boolean;
  text: Record<NoticeLang, string>;
}

export const NOTICE_TEMPLATES: NoticeTemplate[] = [
  {
    key: "water_off",
    label: "Water shut-off",
    fields: [
      { name: "date", label: "Day", placeholder: "Tue 14 March" },
      { name: "time", label: "Time", placeholder: "9am to 12pm" },
    ],
    text: {
      en: "Hi, a heads-up from your landlord: the water will be off on {date}, {time}, for repair work. Sorry for the hassle. Any questions, just text me.",
      es: "Hola, aviso del propietario: el agua estará cortada el {date}, {time}, por unas reparaciones. Perdona las molestias. Si tienes dudas, escríbeme.",
    },
  },
  {
    key: "power_off",
    label: "Power shut-off",
    fields: [
      { name: "date", label: "Day", placeholder: "Tue 14 March" },
      { name: "time", label: "Time", placeholder: "9am to 12pm" },
    ],
    text: {
      en: "Hi, a heads-up from your landlord: the power will be off on {date}, {time}, for electrical work. Any questions, just text me.",
      es: "Hola, aviso del propietario: la luz estará cortada el {date}, {time}, por trabajos eléctricos. Si tienes dudas, escríbeme.",
    },
  },
  {
    key: "contractor_entry",
    label: "Someone will enter the homes",
    entry: true,
    fields: [
      { name: "what", label: "Who and why", placeholder: "The plumber will check the radiators" },
      { name: "date", label: "Day", placeholder: "Tue 14 March" },
      { name: "time", label: "Time", placeholder: "9am to 12pm" },
    ],
    text: {
      en: "Hi, a notice from your landlord: {what} on {date}, {time}, and will need to come into your home. If that time doesn't work, just text me.",
      es: "Hola, aviso del propietario: {what} el {date}, {time}, y necesitará entrar en tu casa. Si no te viene bien, escríbeme.",
    },
  },
  {
    key: "pest_treatment",
    label: "Pest treatment",
    entry: true,
    fields: [
      { name: "date", label: "Day", placeholder: "Tue 14 March" },
      { name: "time", label: "Time", placeholder: "9am to 12pm" },
      { name: "prep", label: "What to do before", placeholder: "Please clear the cupboards under the sink" },
    ],
    text: {
      en: "Hi, a notice from your landlord: pest treatment is booked for {date}, {time}. {prep}. Any questions, just text me.",
      es: "Hola, aviso del propietario: hay un tratamiento contra plagas el {date}, {time}. {prep}. Si tienes dudas, escríbeme.",
    },
  },
  {
    key: "shared_area_works",
    label: "Shared area cleaning or works",
    fields: [
      { name: "what", label: "What and where", placeholder: "The shared kitchen will be deep cleaned" },
      { name: "date", label: "Day", placeholder: "Tue 14 March" },
    ],
    text: {
      en: "Hi, a heads-up from your landlord: {what} on {date}. Thanks for your patience.",
      es: "Hola, aviso del propietario: {what} el {date}. Gracias por tu paciencia.",
    },
  },
  {
    key: "house_rule_reminder",
    label: "A friendly house-rule reminder",
    fields: [{ name: "rule", label: "The reminder", placeholder: "Quiet hours are 10pm to 8am" }],
    text: {
      en: "Hi, a friendly reminder from your landlord to everyone in the house: {rule}. Thanks!",
      es: "Hola, un recordatorio del propietario para todos en casa: {rule}. ¡Gracias!",
    },
  },
  {
    key: "tenancy_notice_copy",
    label: "Copy of a tenancy notice",
    fields: [
      { name: "date", label: "Tenancy ends on", placeholder: "31 March" },
      { name: "how", label: "How it was served", placeholder: "by registered post" },
    ],
    text: {
      en: "Hi, for your records: your landlord has given notice to end your tenancy on {date}. The formal notice was sent {how}. Any questions, just text me.",
      es: "Hola, para que lo tengas: el propietario ha dado preaviso para terminar tu contrato el {date}. El aviso formal se envió {how}. Si tienes dudas, escríbeme.",
    },
  },
  {
    key: "free_text",
    label: "Write my own",
    fields: [{ name: "body", label: "Message", placeholder: "" }],
    text: { en: "{body}", es: "{body}" },
  },
];

export function templateFor(key: string): NoticeTemplate | undefined {
  return NOTICE_TEMPLATES.find((t) => t.key === key);
}

/** Fills a template. Missing fields stay visible as {name}, so the owner spots them. */
export function fillTemplate(t: NoticeTemplate, lang: NoticeLang, values: Record<string, string>): string {
  return t.text[lang].replace(/\{(\w+)\}/g, (m, k: string) => (values[k]?.trim() ? values[k]!.trim().replace(/\.$/, "") : m)).replace(/\s+/g, " ").trim();
}

export function hasBlanks(text: string): boolean {
  return /\{\w+\}/.test(text);
}

/** Minutes after midnight, in the zone. */
function localMinutes(at: Date, timeZone: string): number {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  return Number(p.find((x) => x.type === "hour")!.value) * 60 + Number(p.find((x) => x.type === "minute")!.value);
}

export const QUIET_FROM = 21 * 60;
export const QUIET_UNTIL = 8 * 60;

/**
 * When a routine notice may go out: now, unless it is between 9 pm and 8 am
 * where the property is, then 8 am. Urgent notices go now.
 */
export function holdUntil(now: Date, timeZone: string, urgent: boolean): Date {
  if (urgent) return now;
  const m = localMinutes(now, timeZone);
  if (m >= QUIET_UNTIL && m < QUIET_FROM) return now;
  const wait = m >= QUIET_FROM ? 24 * 60 - m + QUIET_UNTIL : QUIET_UNTIL - m;
  const at = new Date(now.getTime() + wait * 60_000);
  at.setUTCSeconds(0, 0);
  return at;
}
