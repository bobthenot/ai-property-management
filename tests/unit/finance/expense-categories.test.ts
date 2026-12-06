import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from "../../../src/modules/money/expenses";

/** The categories the app offers must be exactly the ones the database accepts. */
describe("expense categories", () => {
  it("match the database's expenses_category_check (latest definition)", () => {
    const dir = "supabase/migrations";
    let sql = "";
    for (const f of readdirSync(dir).sort()) {
      const text = readFileSync(`${dir}/${f}`, "utf8");
      if (text.includes("expenses_category_check")) sql = text;
    }
    const m = /expenses_category_check check \(category in \(([^)]*)\)\)/s.exec(sql);
    expect(m).not.toBeNull();
    const db = [...m![1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort();
    expect([...EXPENSE_CATEGORIES].sort()).toEqual(db);
  });

  it("every category has a plain label", () => {
    for (const c of EXPENSE_CATEGORIES) expect(EXPENSE_CATEGORY_LABELS[c]).toMatch(/^[A-Z]/);
  });
});
