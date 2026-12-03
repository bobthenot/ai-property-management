/**
 * Legal and accommodation words, matched in code. Any hit sends the message to
 * a person, whatever the director model says. False positives are cheap (the
 * owner reads one extra text); misses are not, so these lean wide.
 */

export const LEGAL_CATEGORIES = [
  "accommodation",
  "discrimination_harassment",
  "retaliation",
  "lawyer_court_agency",
  "rent_withholding",
  "charge_dispute",
  /** The director flagged it as legal but no word list matched. */
  "other",
] as const;
export type LegalCategory = (typeof LEGAL_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<LegalCategory, string> = {
  accommodation: "Accommodation request (disability or health)",
  discrimination_harassment: "Discrimination or harassment",
  retaliation: "Retaliation",
  lawyer_court_agency: "Lawyer, court, tribunal or agency",
  rent_withholding: "Withholding rent",
  charge_dispute: "Disputed charge",
  other: "Legal or rights issue",
};

const PATTERNS: Record<Exclude<LegalCategory, "other">, RegExp[]> = {
  accommodation: [
    /\bdisabilit|\bdisabled\b|\bwheelchair|\bmobility (aid|scooter|issue)|\bguide dog\b/i,
    /\b(service|support|assistance|emotional support|therapy) (animal|dog|cat)\b/i,
    /\breasonable (accommodation|adjustment)|\baccommodation request|\brequest(ing)? an? accommodation\b/i,
    /\bgrab (bar|rail)s?\b|\b(a |install an? )ramp\b/i,
    /\bmedical condition|\bchronic (illness|pain|condition)|\bmy (doctor|gp|specialist|therapist)\b|\bdoctor'?s note\b/i,
    /\bpregnan/i,
  ],
  discrimination_harassment: [
    /\bdiscriminat|\bharass|\bfair housing\b|\banti-?discrimination\b|\bhuman rights\b/i,
    /\bracis[tm]|\bsexis[tm]|\bhomophob|\btransphob|\bsexual(ly)? (comment|advance|harass)/i,
    /\bintimidat|\bthreaten(ed|ing)? (me|us)\b|\bbully(ing)?\b|\bstalk(ing|ed)?\b/i,
  ],
  retaliation: [/\bretaliat|\bpayback\b|\bpunish(ing|ed)? (me|us)\b|\bbecause i complained\b/i, /\bevict/i],
  lawyer_court_agency: [
    /\blawyer|\battorney|\bsolicitor|\blegal (action|aid|advice)|\bsue\b|\bsuing\b|\bcourt\b|\btribunal\b|\bNCAT\b/i,
    /\bhousing (authority|agency|department|inspector)|\bcode enforcement\b|\bfair trading\b|\bombudsman\b|\bconsumer affairs\b/i,
    /\btenant(s'?)? (union|advocate|advocacy)|\btenants'? union\b|\breport(ing)? (you|this) to\b/i,
  ],
  rent_withholding: [/\bwithhold(ing)? (the |my |our )?rent\b|\brent strike\b|\b(not|won'?t|stop) pay(ing)? (the |my )?rent until\b/i],
  charge_dispute: [
    /\bdisput(e|ing)\b.{0,30}\b(charge|fee|bill|invoice|deduction)/i,
    /\bovercharg|\bcharged (me )?(twice|wrong(ly)?|for something)|\bunfair (charge|fee)|\bwrongly charged\b/i,
    /\b(not|won'?t) pay(ing)? (this|that|the) (charge|fee|bill|invoice)\b/i,
  ],
};

/** Categories whose words appear in the text, in a stable order. Empty if none. */
export function legalCategories(text: string): LegalCategory[] {
  return (Object.keys(PATTERNS) as Exclude<LegalCategory, "other">[]).filter((c) => PATTERNS[c].some((re) => re.test(text)));
}

export function hasLegalTrigger(text: string): boolean {
  return legalCategories(text).length > 0;
}

/** Health and disability details are sensitive: shown only on the case, never in summaries or stats. */
export function isSensitive(categories: LegalCategory[]): boolean {
  return categories.includes("accommodation");
}

/** A repair mentioned inside a legal message. It must still reach the owner as a repair. */
const REPAIR_WORDS =
  /\bbroken|\bbroke\b|\bleak|\bmou?ld|\bdamp\b|\bnot working|\bdoesn'?t work|\bwon'?t (turn on|work|lock|close|flush)|\brepair|\bfix\b|\bheat(er|ing)\b|\bhot water\b|\bpests?\b|\bcockroach|\brats?\b|\bmice\b|\bmould\b|\bblocked\b|\bclogged\b/i;

export function mentionsRepair(text: string): boolean {
  return REPAIR_WORDS.test(text);
}
