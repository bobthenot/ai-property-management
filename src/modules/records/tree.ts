import type { Asset, Space } from "./types";

export interface SpaceNode extends Space {
  depth: number;
  children: SpaceNode[];
  assetCount: number;
}

/**
 * Builds the space hierarchy for display. Pure and defensive: the database
 * prevents cycles, but a node whose parent is missing from the input (for
 * example an archived parent that was filtered out) is shown at the root
 * rather than dropped.
 */
export function buildSpaceTree(spaces: Space[], assets: Pick<Asset, "spaceId">[] = []): SpaceNode[] {
  const assetCounts = new Map<string, number>();
  for (const asset of assets) {
    if (asset.spaceId) assetCounts.set(asset.spaceId, (assetCounts.get(asset.spaceId) ?? 0) + 1);
  }

  const nodes = new Map<string, SpaceNode>();
  for (const space of spaces) {
    nodes.set(space.id, { ...space, depth: 0, children: [], assetCount: assetCounts.get(space.id) ?? 0 });
  }

  const roots: SpaceNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentSpaceId ? nodes.get(node.parentSpaceId) : undefined;
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }

  const byOrder = (a: SpaceNode, b: SpaceNode) =>
    a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, undefined, { sensitivity: "base" });

  const visited = new Set<string>();
  const assignDepth = (list: SpaceNode[], depth: number) => {
    list.sort(byOrder);
    for (const node of list) {
      if (visited.has(node.id)) continue;
      visited.add(node.id);
      node.depth = depth;
      assignDepth(node.children, depth + 1);
    }
  };
  assignDepth(roots, 0);
  return roots;
}

/** Depth-first flattening, for tables and selects. */
export function flattenSpaceTree(roots: SpaceNode[]): SpaceNode[] {
  const out: SpaceNode[] = [];
  const walk = (list: SpaceNode[]) => {
    for (const node of list) {
      out.push(node);
      walk(node.children);
    }
  };
  walk(roots);
  return out;
}

/** IDs of a space and all of its descendants (invalid move targets). */
export function descendantIds(spaces: Pick<Space, "id" | "parentSpaceId">[], rootId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const s of spaces) {
    if (!s.parentSpaceId) continue;
    const list = children.get(s.parentSpaceId) ?? [];
    list.push(s.id);
    children.set(s.parentSpaceId, list);
  }
  const result = new Set<string>([rootId]);
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop() as string;
    for (const child of children.get(id) ?? []) {
      if (!result.has(child)) {
        result.add(child);
        stack.push(child);
      }
    }
  }
  return result;
}

/** Path label such as "First floor › Bedroom A". */
export function spacePath(spaces: Pick<Space, "id" | "parentSpaceId" | "label">[], spaceId: string | null): string | null {
  if (!spaceId) return null;
  const byId = new Map(spaces.map((s) => [s.id, s]));
  const parts: string[] = [];
  const seen = new Set<string>();
  let current = byId.get(spaceId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    parts.unshift(current.label);
    current = current.parentSpaceId ? byId.get(current.parentSpaceId) : undefined;
  }
  return parts.length ? parts.join(" › ") : null;
}
