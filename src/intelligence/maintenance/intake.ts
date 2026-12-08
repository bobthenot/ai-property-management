import { createHash, randomUUID } from "node:crypto";
import type { MediaRef } from "../../integrations/channels/types.js";
import { maintenanceProposalV1, type MaintenanceProposalV1 } from "../../integrations/contracts/maintenance-proposal.js";
import type { PropertyContextV1 } from "../property-context.js";
import { isHazardSignal } from "../safety/screen.js";

/**
 * The maintenance request being collected in one conversation. The model
 * suggests field values each turn; code merges them, decides when the
 * request is complete, sets urgency, and builds the proposal.
 *
 * Sol's maintenanceProposalV1 has no place for access details (entry
 * permission, pets, visit times) or urgency, so they live here, keyed by
 * requestId (which is also the proposal's correlationId).
 */

export const CATEGORIES = ["appliance", "plumbing", "electrical", "heating_cooling", "structure", "pest", "safety", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

export const URGENCIES = ["routine", "urgent", "emergency"] as const;
export type Urgency = (typeof URGENCIES)[number];

export type YesNo = "yes" | "no" | "unknown";

export interface MaintenanceIntake {
  /** Also the proposal's correlationId and the root of its idempotency key. */
  requestId: string;
  status: "collecting" | "logged";
  /** Proposal revisions sent so far (0 while collecting). */
  version: number;
  openedAt: string;
  updatedAt: string;
  loggedAt?: string;
  /** ISO 639-1 code of the language the tenant writes in. */
  language: string;
  summary: string;
  category: Category;
  spaceIds: string[];
  assetIds: string[];
  /** Where, in the tenant's words, when it isn't one of the recorded rooms or assets. */
  locationText: string;
  since: string;
  worsening: YesNo;
  entryPermission: YesNo;
  pets: string;
  preferredTimes: string;
  /** Opaque evidence refs for photos the tenant texted. */
  photoRefs: string[];
  urgency: Urgency;
  /** Signals behind the urgency: code rules and the hazard screen. */
  signals: string[];
  /** The booked visit, once the maintenance person and the agent agreed a time. */
  visit?: { start: string; end: string; who: string; when: string };
}

export function newIntake(now = new Date()): MaintenanceIntake {
  const t = now.toISOString();
  return {
    requestId: randomUUID(),
    status: "collecting",
    version: 0,
    openedAt: t,
    updatedAt: t,
    language: "en",
    summary: "",
    category: "other",
    spaceIds: [],
    assetIds: [],
    locationText: "",
    since: "",
    worsening: "unknown",
    entryPermission: "unknown",
    pets: "",
    preferredTimes: "",
    photoRefs: [],
    urgency: "routine",
    signals: [],
  };
}

/** Short reference the tenant can quote back, e.g. "3F9A2C". */
export function shortRef(intake: MaintenanceIntake): string {
  return intake.requestId.replace(/-/g, "").slice(0, 6).toUpperCase();
}

/** What the model suggests on one turn (snake_case, as in the JSON schema). */
export interface IntakeUpdate {
  summary: string;
  category: Category;
  space_ids: string[];
  asset_ids: string[];
  location_text: string;
  since: string;
  worsening: YesNo;
  entry_permission: YesNo;
  pets: string;
  preferred_times: string;
  suggested_urgency: Urgency;
  language: string;
}

/** Rooms and assets at the property, with their access class ("private" or "shared"), from M1 property context. */
export interface PlaceIndex {
  spaces: Set<string>;
  assets: Set<string>;
  /** Access class by space or asset id; an asset takes its space's class. */
  access: Map<string, string>;
}

export function indexPlaces(ctx: PropertyContextV1): PlaceIndex {
  const access = new Map<string, string>();
  const spaces = new Set<string>();
  type S = { id: string; accessClass: string; children?: S[] };
  const walk = (nodes: S[]) => {
    for (const s of nodes) {
      spaces.add(s.id);
      access.set(s.id, s.accessClass);
      walk(s.children ?? []);
    }
  };
  walk(ctx.spaces as unknown as S[]);
  const assets = new Set<string>();
  for (const a of ctx.assets) {
    assets.add(a.id);
    access.set(a.id, (a.spaceId && access.get(a.spaceId)) || "unknown");
  }
  return { spaces, assets, access };
}

const YES_NO: YesNo[] = ["yes", "no", "unknown"];
const clean = (s: unknown, max = 300) => (typeof s === "string" ? s.trim().slice(0, max) : "");

/** Merge a model suggestion into the intake. Unknowns never erase what is known; ids must exist at the property. */
export function mergeIntake(intake: MaintenanceIntake, u: Partial<IntakeUpdate>, places: PlaceIndex, now = new Date()): { intake: MaintenanceIntake; changed: string[] } {
  const next = { ...intake };
  const changed: string[] = [];
  const set = <K extends keyof MaintenanceIntake>(k: K, v: MaintenanceIntake[K]) => {
    if (JSON.stringify(next[k]) !== JSON.stringify(v)) {
      next[k] = v;
      changed.push(k);
    }
  };
  const text = (k: "summary" | "locationText" | "since" | "pets" | "preferredTimes", v: unknown, max?: number) => {
    const c = clean(v, max);
    if (c) set(k, c);
  };
  text("summary", u.summary, 500);
  if (u.category && CATEGORIES.includes(u.category) && (u.category !== "other" || next.category === "other")) set("category", u.category);
  const spaces = (u.space_ids ?? []).filter((id) => places.spaces.has(id)).slice(0, 20);
  const assets = (u.asset_ids ?? []).filter((id) => places.assets.has(id)).slice(0, 20);
  if (spaces.length) set("spaceIds", [...new Set(spaces)]);
  if (assets.length) set("assetIds", [...new Set(assets)]);
  text("locationText", u.location_text, 200);
  text("since", u.since, 200);
  if (u.worsening && u.worsening !== "unknown" && YES_NO.includes(u.worsening)) set("worsening", u.worsening);
  if (u.entry_permission && u.entry_permission !== "unknown" && YES_NO.includes(u.entry_permission)) set("entryPermission", u.entry_permission);
  text("pets", u.pets, 200);
  text("preferredTimes", u.preferred_times, 200);
  if (u.language && /^[a-z]{2}$/.test(u.language)) set("language", u.language);
  if (u.suggested_urgency && URGENCIES.indexOf(u.suggested_urgency) > URGENCIES.indexOf(next.urgency)) set("urgency", u.suggested_urgency);
  if (changed.length) next.updatedAt = now.toISOString();
  return { intake: next, changed };
}

export type Missing = "problem" | "location" | "entry" | "times";

/** Whether someone must ask the tenant before entering: any reported place is private (or unknown). */
export function needsEntryPermission(intake: MaintenanceIntake, places: PlaceIndex): boolean {
  const ids = [...intake.spaceIds, ...intake.assetIds];
  if (!ids.length) return true;
  return ids.some((id) => places.access.get(id) !== "shared");
}

/** Required details still missing. Code, not the model, decides when a request is complete. */
export function missingRequired(intake: MaintenanceIntake, places: PlaceIndex): Missing[] {
  const out: Missing[] = [];
  if (!intake.summary) out.push("problem");
  // A place outside the recorded list counts once the tenant has described it.
  if (!intake.spaceIds.length && !intake.assetIds.length && !intake.locationText) out.push("location");
  // An emergency is logged as soon as we know what and where: access is sorted out by phone.
  if (intake.urgency !== "emergency" && needsEntryPermission(intake, places)) {
    if (intake.entryPermission === "unknown") out.push("entry");
    else if (intake.entryPermission === "no" && !intake.preferredTimes) out.push("times");
  }
  return out;
}

// ------------------------------------------------------------------ urgency

/**
 * Rules table for non-emergency-service urgency. Every pattern in `all` must
 * match one tenant message. These never reply to anyone; the hazard screen
 * and safety agent own danger. Model suggestions can raise urgency, never lower it.
 */
const RULES: { signal: string; level: Urgency; all: RegExp[]; none?: RegExp[] }[] = [
  { signal: "no_water_supply", level: "emergency", all: [/\bno (running )?water\b(?! *(pressure))|\bwater (is |has been )?(off|cut)\b|\bsin agua\b(?! caliente)/i] },
  // Sewage coming up or overflowing, not a smell or a question about the sewer (audit H1).
  {
    signal: "sewage_backup",
    level: "emergency",
    all: [/\bsewage\b|\bsewer\b|aguas (negras|residuales)/i, /\bback(ed|ing|s)? up\b|\boverflow\w*|\bcoming (up|out|through)\b|\bflood\w*|\beverywhere\b|\ball over\b|\bdesbord\w*|\brebos\w*|\bsalen?\b/i],
  },
  { signal: "no_power", level: "emergency", all: [/\bno (power|electricity)\b|\bpower (is |went )?out\b|\bsin (luz|electricidad)\b/i] },
  { signal: "security_lock", level: "emergency", all: [/\b(front|main|entrance|street|building)\b.*\bdoor\b.*\b(won'?t|doesn'?t|can'?t|cannot|not|isn'?t) (lock|close|shut)|\blocked out\b|\bpuerta\b.*\bno (cierra|se cierra)\b|\bno puedo entrar\b/i] },
  { signal: "ceiling_collapse", level: "emergency", all: [/\bceiling\b.*\b(collaps|fall|caving|came down)|\btecho\b.*\b(ca[ií]d|cayendo|derrumb)/i] },
  { signal: "no_hot_water", level: "urgent", all: [/\bno hot water\b|\bhot water\b.*\b(not|isn'?t|doesn'?t|stopped|broken)\b|\bsin agua caliente\b|\bno (hay|sale) agua caliente\b/i] },
  { signal: "no_heating", level: "urgent", all: [/\bno heat(ing)?\b|\b(heating|heater|radiators?|boiler)\b.*\b(not|isn'?t|doesn'?t|stopped|broken|off|cold)\b|\bcalefacci[oó]n\b.*\bno\b|\bsin calefacci[oó]n\b/i] },
  // An active leak, not a dripping tap or a slow or old one (audit H1).
  {
    signal: "water_leak",
    level: "urgent",
    all: [/\bleak(s|ing|ed)?\b|\bfuga\b|\bgotera\b|\bwater (coming|dripping) (through|from) the (ceiling|wall)\b/i],
    none: [/\b(slow|small|tiny|little|minor|old|slight)(ly)? leak|\b(tap|faucet|grifo)\b.*\b(leak|drip|gotea)\w*|\bleak\w*\b.*\b(tap|faucet)\b|\b(used to|was) leak|\bno (longer )?leak|\bnot leaking\b|\bpeque[nñ]a fuga\b/i],
  },
  { signal: "toilet_unusable", level: "urgent", all: [/\btoilet\b|\bv[aá]ter\b|\binodoro\b|\bwc\b/i, /\b(block|clog|overflow|won'?t flush|not flushing|doesn'?t flush|atascad|no funciona)/i] },
  { signal: "fridge_not_cooling", level: "urgent", all: [/\b(fridge|refrigerator|freezer|nevera|frigor[ií]fico|congelador)\b/i, /\b(not|isn'?t|stopped|broken|warm|died|dead|no (enfr[ií]a|funciona)|caliente)\b/i] },
];

export function urgencyFromText(texts: string[]): { urgency: Urgency; signals: string[] } {
  let urgency: Urgency = "routine";
  const signals: string[] = [];
  for (const r of RULES) {
    if (texts.some((t) => r.all.every((re) => re.test(t)) && !(r.none ?? []).some((re) => re.test(t)))) {
      signals.push(r.signal);
      if (URGENCIES.indexOf(r.level) > URGENCIES.indexOf(urgency)) urgency = r.level;
    }
  }
  return { urgency, signals };
}

const RULE_LEVEL = new Map<string, Urgency>(RULES.map((r) => [r.signal, r.level]));

/**
 * The highest urgency that code backs for these signals: a rule above, or the
 * hazard screen (an emergency). Director signals ("director_*") come from a
 * model and back nothing (audit H1).
 */
export function codeSupportedUrgency(signals: readonly string[]): Urgency {
  let u: Urgency = "routine";
  for (const s of signals) {
    const level = RULE_LEVEL.get(s) ?? (isHazardSignal(s) ? "emergency" : undefined);
    if (level && URGENCIES.indexOf(level) > URGENCIES.indexOf(u)) u = level;
  }
  return u;
}

/** "rule" when code backs the urgency; "model" when only the model's reading of the tenant's words raised it. */
export type UrgencySource = "rule" | "model";
export function urgencySourceOf(r: { urgency: string; signals: readonly string[] }): UrgencySource {
  const level = URGENCIES.indexOf(r.urgency as Urgency);
  return level <= URGENCIES.indexOf(codeSupportedUrgency(r.signals)) ? "rule" : "model";
}

/** Raise (never lower) urgency and add signals. */
export function raise(intake: MaintenanceIntake, urgency: Urgency, signals: string[]): MaintenanceIntake {
  const u = URGENCIES.indexOf(urgency) > URGENCIES.indexOf(intake.urgency) ? urgency : intake.urgency;
  return { ...intake, urgency: u, signals: [...new Set([...intake.signals, ...signals])].slice(0, 20) };
}

// ------------------------------------------------------------------ photos

/**
 * Opaque evidence ref for a texted photo. The test line has no evidence
 * store yet (M3), so this hashes the provider's media URL; the URL itself
 * never goes into the proposal.
 */
export function photoRef(m: MediaRef): string | null {
  if (!m.contentType.startsWith("image/")) return null;
  return `evidence:sms_media/${createHash("sha256").update(m.url).digest("hex").slice(0, 32)}`;
}

// ------------------------------------------------------------------ proposal

export function buildProposal(intake: MaintenanceIntake, ctx: PropertyContextV1): MaintenanceProposalV1 | undefined {
  const summary = intake.locationText && !intake.spaceIds.length && !intake.assetIds.length ? `${intake.summary} (location: ${intake.locationText})` : intake.summary;
  const candidate = {
    schemaVersion: 1,
    workspaceId: ctx.workspaceId,
    propertyId: ctx.property.id,
    // The test line has no persisted inbound event yet (see integration-handoff.md).
    source: { kind: "inbound_event", inboundEventId: randomUUID() },
    proposedBy: { actorKind: "agent", agentId: "sms-maintenance-intake", agentVersion: "0.2" },
    summary: summary.slice(0, 500) || "Maintenance request",
    category: intake.category,
    reportedSpaceIds: intake.spaceIds,
    reportedAssetIds: intake.assetIds,
    safetySignals: intake.signals.filter((s) => /^[a-z_]{2,40}$/.test(s)),
    evidenceRefs: intake.photoRefs.slice(0, 20),
    responsibility: "not_assessed",
    // Same request, same key root; each revision gets its own key.
    idempotencyKey: `sms-maint:${intake.requestId}:v${intake.version}`,
    correlationId: intake.requestId,
  };
  const parsed = maintenanceProposalV1.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}
