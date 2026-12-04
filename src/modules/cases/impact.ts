import type { AffectedTenancy, PropertyCaseContext } from "./types";

/**
 * Which tenancies a problem affects, from the location only (deterministic).
 *   - A space with an exclusive right affects that tenancy.
 *   - A shared space affects every tenancy with shared access.
 *   - A space inherits access from its nearest ancestor with any recorded access.
 *   - With no room-level rights recorded (a whole-house lease), every active
 *     tenancy is affected as "whole_premises".
 *   - An unknown location affects nobody yet: the reporter is listed and the
 *     owner is asked to confirm where the problem is.
 */
export function deriveImpact(ctx: PropertyCaseContext, spaceIds: string[], reportedByTenancyIds: string[]): AffectedTenancy[] {
  const out = new Map<string, AffectedTenancy>();
  const add = (a: AffectedTenancy) => {
    if (!ctx.activeTenancyIds.includes(a.tenancyId)) return;
    const existing = out.get(a.tenancyId);
    const rank = { exclusive_space: 0, shared_space: 1, whole_premises: 2, reported_by: 3, location_unknown: 4 } as const;
    if (!existing || rank[a.basis] < rank[existing.basis]) out.set(a.tenancyId, a);
  };

  if (spaceIds.length > 0 && ctx.spaceAccess.length === 0) {
    for (const id of ctx.activeTenancyIds) add({ tenancyId: id, basis: "whole_premises" });
  }
  for (const spaceId of spaceIds) {
    let cursor: string | null = spaceId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const access = ctx.spaceAccess.filter((a) => a.spaceId === cursor);
      if (access.length > 0) {
        for (const a of access) add({ tenancyId: a.tenancyId, basis: a.kind === "exclusive" ? "exclusive_space" : "shared_space" });
        break;
      }
      cursor = ctx.spaceParents[cursor] ?? null;
    }
  }
  for (const id of reportedByTenancyIds) add({ tenancyId: id, basis: spaceIds.length === 0 ? "location_unknown" : "reported_by" });
  return [...out.values()].sort((a, b) => a.tenancyId.localeCompare(b.tenancyId));
}
