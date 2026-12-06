import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GovernedLlm, ModelBudgetError, governedLlm } from "../../src/intelligence/governed-llm";
import type { LlmClient } from "../../src/intelligence/llm";
import { admin, createTestUser, signIn, stack } from "../support/local";

/**
 * Durable model budget, against the real database: no call without an
 * authorised budget and a price; daily and lifetime limits under a pilot
 * ceiling; budgets set only over a direct database connection, never through
 * the API (not even with the secret key the agent runtime holds).
 */
const db = () => admin() as never;
const budgetId = `test-${crypto.randomUUID().slice(0, 8)}`;
const echo: LlmClient = { complete: async () => ({ refused: false, text: "ok" }) };
const prices = { "test-model": { inputMicrosPerMTok: 1_000_000, outputMicrosPerMTok: 5_000_000 } };
const req = { model: "test-model", system: "s".repeat(300), messages: [{ role: "user" as const, content: "hello" }], maxTokens: 100 };

let pgc: pg.Client;
const setBudget = (id: string, total: number, daily: number, perRequest: number) =>
  pgc.query("select private.admin_set_model_budget($1, $2, $3, $4, 'test founder', true, null)", [id, total, daily, perRequest]);

beforeAll(async () => {
  pgc = new pg.Client({ connectionString: stack().dbUrl });
  await pgc.connect();
});
afterAll(async () => {
  await pgc.end();
});

describe("model budget", () => {
  it("refuses without an authorised budget or a price, and nobody can set a budget through the API", async () => {
    const g = new GovernedLlm(echo, { db: db(), operation: "test", budgetId, prices, timeoutMs: 5000 });
    await expect(g.complete(req)).rejects.toBeInstanceOf(ModelBudgetError);
    const noPrice = new GovernedLlm(echo, { db: db(), operation: "test", budgetId, prices: {}, timeoutMs: 5000 });
    await expect(noPrice.complete(req)).rejects.toThrow(/no price/);
    const member = await signIn(await createTestUser("budget-member"));
    expect((await member.rpc("agent_reserve_model_budget" as never, { p_budget_id: budgetId, p_operation: "x", p_model: "m", p_estimate_micros: 1 } as never)).error).toBeTruthy();
    // The secret key (service_role) cannot create or raise a budget.
    const viaKey = await admin().rpc("admin_set_model_budget" as never, { p_budget_id: budgetId, p_total_limit_micros: 1e6, p_daily_limit_micros: 1e6, p_per_request_limit_micros: 1e6, p_authorized_by: "agent" } as never);
    expect(viaKey.error).toBeTruthy();
  });

  it("the pilot ceiling caps any budget ($50 total, $10 a day, $2 a call)", async () => {
    await expect(setBudget(`${budgetId}-big`, 60_000_000, 5_000_000, 1_000_000)).rejects.toThrow(/pilot_ceiling/);
    await expect(setBudget(`${budgetId}-big`, 20_000_000, 11_000_000, 1_000_000)).rejects.toThrow(/pilot_ceiling/);
    await expect(setBudget(`${budgetId}-big`, 20_000_000, 5_000_000, 3_000_000)).rejects.toThrow(/pilot_ceiling/);
  });

  it("with an authorised budget, concurrent calls never pass the daily limit", async () => {
    await setBudget(budgetId, 10_000, 2000, 1000);
    const g = new GovernedLlm(echo, { db: db(), operation: "test", budgetId, prices, timeoutMs: 5000 });
    expect((await g.complete(req)).refused).toBe(false);
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => g.complete(req)));
    expect(results.some((r) => r.status === "rejected")).toBe(true);
    const probe = await admin().rpc("agent_reserve_model_budget" as never, { p_budget_id: budgetId, p_operation: "probe", p_model: "test-model", p_estimate_micros: 2001 } as never);
    expect(probe.error?.message).toMatch(/budget_request_too_large|budget_exhausted/);
  });

  it("the lifetime total is enforced across days", async () => {
    const id = `${budgetId}-total`;
    await setBudget(id, 1000, 1000, 1000);
    // Usage from an earlier day still counts against the total.
    await pgc.query("insert into private.model_usage (budget_id, day, operation, model, reserved_micros, settled_micros, status) values ($1, current_date - 3, 'x', 'test-model', 900, 900, 'settled')", [id]);
    const g = new GovernedLlm(echo, { db: db(), operation: "test", budgetId: id, prices, timeoutMs: 5000 });
    await expect(g.complete(req)).rejects.toThrow(/budget_total_exhausted/);
  });

  it("settles the provider's reported usage, and a timeout cancels the request", async () => {
    const id = `${budgetId}-usage`;
    await setBudget(id, 1_000_000, 1_000_000, 100_000);
    const reporting: LlmClient = { complete: async () => ({ refused: false, text: "ok", usage: { model: "test-model", inputTokens: 100, outputTokens: 10, cacheWriteTokens: 0, cacheReadTokens: 0, fellBack: false } }) };
    await new GovernedLlm(reporting, { db: db(), operation: "test", budgetId: id, prices, timeoutMs: 5000 }).complete(req);
    const { rows } = await pgc.query("select settled_micros from private.model_usage where budget_id = $1 and status = 'settled'", [id]);
    expect(Number(rows[0].settled_micros)).toBe(150); // 100 x $1/M + 10 x $5/M = 150 micro-USD

    let aborted = false;
    const slow: LlmClient = {
      complete: (_r, o) =>
        new Promise((resolve, reject) => {
          o?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
          setTimeout(() => resolve({ refused: false, text: "late" }), 2000);
        }),
    };
    await expect(new GovernedLlm(slow, { db: db(), operation: "test", budgetId: id, prices, timeoutMs: 100 }).complete(req)).rejects.toThrow(/model_timeout/);
    expect(aborted).toBe(true);
  });

  it("paid calls are off outside local and staging, and when APP_ENV is unset", async () => {
    await expect(governedLlm(echo, db(), "test", { APP_ENV: "preview" }).complete(req)).rejects.toThrow(/disabled_in_environment/);
    await expect(governedLlm(echo, db(), "test", {}).complete(req)).rejects.toThrow(/disabled_in_environment/);
  });
});
