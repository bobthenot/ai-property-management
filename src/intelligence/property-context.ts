import { readFileSync } from "node:fs";
import type { PropertyContextV1 } from "../modules/records/service.js";

/**
 * The agents read the property through Property context v1 (M1): spaces,
 * assets and authority. Lease terms come from M2 (tenancies, lease versions,
 * rights), which isn't built yet, so the test line can load lease or house
 * rules text from a file instead.
 */

export type { PropertyContextV1 };

export interface PlaceRef {
  id: string;
  kind: "space" | "asset";
  label: string;
  /** For a space: shared or private. For an asset: the space it sits in. */
  detail: string;
}

interface SpaceLike {
  id: string;
  label: string;
  kind: string;
  accessClass: string;
  children?: SpaceLike[];
}

/** Flatten the space tree and assets into a list the maintenance agent can pick from. */
export function placesOf(ctx: PropertyContextV1): PlaceRef[] {
  const out: PlaceRef[] = [];
  const spaceLabel = new Map<string, string>();
  const walk = (nodes: SpaceLike[], parent?: string) => {
    for (const s of nodes) {
      const label = parent ? `${s.label} (in ${parent})` : s.label;
      spaceLabel.set(s.id, label);
      out.push({ id: s.id, kind: "space", label, detail: `${s.kind}, ${s.accessClass}` });
      walk(s.children ?? [], s.label);
    }
  };
  walk(ctx.spaces as unknown as SpaceLike[]);
  for (const a of ctx.assets) {
    out.push({
      id: a.id,
      kind: "asset",
      label: a.label,
      detail: `${a.category}, in ${spaceLabel.get(a.spaceId ?? "") ?? "unknown space"}`,
    });
  }
  return out;
}

export function describePlaces(places: PlaceRef[]): string {
  if (places.length === 0) return "No rooms or assets are recorded for this property.";
  return places.map((p) => `- ${p.kind} ${p.id}: ${p.label} (${p.detail})`).join("\n");
}

export function loadPropertyContext(path: string): PropertyContextV1 {
  const ctx = JSON.parse(readFileSync(path, "utf8")) as PropertyContextV1;
  if (ctx.schemaVersion !== 1) throw new Error(`Unsupported property context version in ${path}`);
  return ctx;
}
