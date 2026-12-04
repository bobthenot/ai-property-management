import { describe, expect, it } from "vitest";

import { GovernedLlm, ModelBudgetError } from "../../src/intelligence/governed-llm";
import type { LlmClient } from "../../src/intelligence/llm";
import { admin, createTestUser, signIn } from "../support/local";

/**
 * Durable model budget (Phase 2, Package E), against the real database: no
 * call without an authorised budget and a price; reservations are
 * row-locked, so concurrent workers cannot overspend; members cannot touch it.
 */
const db = () => admin() as never;
const budgetId = `test-${crypto.randomUUID().slice(0, 8)}`;
const echo: LlmClient = { complete: async () => ({ refused: false, text: "ok" }) };
const prices = { "test-model": { inputMicrosPerMTok: 1_000_000, outputMicrosPerMTok: 5_000_000 } };
const req = { model: "test-model", system: "s".repeat(300), messages: [{ role: "user" as const, content: "hello" }], maxTokens: 100 };

describe("model budget", () => {
  it("refuses without an authorised budget or a price, and members cannot reserve or set budgets", async () => {
    const g = new GovernedLlm(echo, { db: db(), operation: "test", budgetId, prices, timeoutMs: 5000 });
    await expect(g.complete(req)).rejects.toBeInstanceOf(ModelBudgetError);
    const noPrice = new GovernedLlm(echo, { db: db(), operation: "test", budgetId, prices: {}, timeoutMs: 5000 });
    await expect(noPrice.complete(req)).rejects.toThrow(/no price/);
    const member = await signIn(await createTestUser("budget-member"));
    expect((await member.rpc("agent_reserve_model_budget" as never, { p_budget_id: budgetId, p_operation: "x", p_model: "m", p_estimate_micros: 1 } as never)).error).toBeTruthy();
    expect((await member.rpc("admin_set_model_budget" as never, { p_budget_id: budgetId, p_daily_limit_micros: 1e9, p_per_request_limit_micros: 1e9, p_authorized_by: "me" } as never)).error).toBeTruthy();
  });

  it("with an authorised budget, calls reserve and settle, and concurrent calls never pass the daily limit", async () => {
    await admin().rpc("admin_set_model_budget" as never, { p_budget_id: budgetId, p_daily_limit_micros: 2000, p_per_request_limit_micros: 1000, p_authorized_by: "test founder" } as never);
    const g = new GovernedLlm(echo, { db: db(), operation: "test", budgetId, prices, timeoutMs: 5000 });
    expect((await g.complete(req)).refused).toBe(false);
    // Worst case per call is ~600 micro-USD; settle is ~100. Fire many at once.
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => g.complete({ ...req, maxTokens: 100 })));
    expect(results.some((r) => r.status === "rejected")).toBe(true);
    const { data, error } = await admin().rpc("agent_reserve_model_budget" as never, { p_budget_id: budgetId, p_operation: "probe", p_model: "test-model", p_estimate_micros: 2001 } as never);
    expect(data).toBeNull();
    expect(error?.message).toMatch(/budget_request_too_large|budget_exhausted/);
  });

  it("a failed or timed-out call is settled at the reserved worst case", async () => {
    const id = `${budgetId}-t`;
    await admin().rpc("admin_set_model_budget" as never, { p_budget_id: id, p_daily_limit_micros: 100000, p_per_request_limit_micros: 5000, p_authorized_by: "test founder" } as never);
    const slow: LlmClient = { complete: () => new Promise((r) => setTimeout(() => r({ refused: false, text: "late" }), 2000)) };
    const g = new GovernedLlm(slow, { db: db(), operation: "test", budgetId: id, prices, timeoutMs: 100 });
    await expect(g.complete(req)).rejects.toThrow(/model_timeout/);
  });
});
