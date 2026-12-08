import { describe, expect, it } from "vitest";

import { LIST_PAGE_SIZE, readAllPages } from "@/modules/money";

/** Audit M6: list reads must not stop at the Data API's max_rows (1000). */
describe("readAllPages", () => {
  const source = (total: number, maxRows = 1000) => {
    const calls: [number, number][] = [];
    const page = async (from: number, to: number) => {
      calls.push([from, to]);
      const end = Math.min(to + 1, total, from + maxRows);
      return { data: Array.from({ length: Math.max(0, end - from) }, (_, i) => from + i), error: null };
    };
    return { page, calls };
  };

  it("reads every row past the 1000-row cap, in order, without overlap", async () => {
    const { page, calls } = source(2_345);
    const rows = await readAllPages(page);
    expect(rows).toHaveLength(2_345);
    expect(rows.every((v, i) => v === i)).toBe(true);
    expect(calls[0]).toEqual([0, LIST_PAGE_SIZE - 1]);
  });

  it("stops after one call for a short list and handles an empty one", async () => {
    expect(await readAllPages(source(3).page)).toEqual([0, 1, 2]);
    expect(await readAllPages(source(0).page)).toEqual([]);
  });

  it("throws on a database error instead of returning a partial list", async () => {
    let n = 0;
    const page = async () => (n++ === 0 ? { data: Array(LIST_PAGE_SIZE).fill(1), error: null } : { data: null, error: { code: "57014", message: "canceling statement" } });
    await expect(readAllPages(page)).rejects.toThrow();
  });
});
