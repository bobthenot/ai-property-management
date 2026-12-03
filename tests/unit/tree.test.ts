import { describe, expect, it } from "vitest";

import { buildSpaceTree, descendantIds, flattenSpaceTree, spacePath, type Space } from "@/modules/records";

function space(id: string, labelText: string, parent: string | null, extra: Partial<Space> = {}): Space {
  return {
    id,
    workspaceId: "w",
    propertyId: "p",
    parentSpaceId: parent,
    label: labelText,
    kind: "other",
    accessClass: "unassigned",
    description: null,
    status: "active",
    sortOrder: 0,
    createdAt: "",
    updatedAt: "",
    version: 1,
    ...extra,
  };
}

const spaces = [
  space("kitchen", "Shared kitchen", null, { accessClass: "shared" }),
  space("bedA", "Bedroom A", null, { accessClass: "private" }),
  space("bathA", "Bathroom A", "bedA", { accessClass: "private" }),
  space("bedB", "Bedroom B", null),
];

describe("space tree", () => {
  it("nests children, sorts siblings and counts assets", () => {
    const tree = buildSpaceTree(spaces, [{ spaceId: "kitchen" }, { spaceId: "kitchen" }, { spaceId: null }]);
    expect(tree.map((n) => n.label)).toEqual(["Bedroom A", "Bedroom B", "Shared kitchen"]);
    expect(tree[0]!.children.map((n) => n.label)).toEqual(["Bathroom A"]);
    expect(tree[0]!.children[0]!.depth).toBe(1);
    expect(tree.find((n) => n.id === "kitchen")!.assetCount).toBe(2);
  });

  it("keeps orphans visible at the root instead of dropping them", () => {
    const tree = buildSpaceTree([space("x", "Orphan", "missing-parent")]);
    expect(tree.map((n) => n.id)).toEqual(["x"]);
  });

  it("flattens depth-first and builds readable paths", () => {
    expect(flattenSpaceTree(buildSpaceTree(spaces)).map((n) => n.id)).toEqual(["bedA", "bathA", "bedB", "kitchen"]);
    expect(spacePath(spaces, "bathA")).toBe("Bedroom A › Bathroom A");
    expect(spacePath(spaces, null)).toBeNull();
  });

  it("lists a space and its descendants as invalid move targets", () => {
    expect([...descendantIds(spaces, "bedA")].sort()).toEqual(["bathA", "bedA"]);
  });

  it("terminates on malformed cyclic input", () => {
    const cyclic = [space("a", "A", "b"), space("b", "B", "a")];
    expect(() => buildSpaceTree(cyclic)).not.toThrow();
    expect(spacePath(cyclic, "a")).toBe("B › A");
  });
});
