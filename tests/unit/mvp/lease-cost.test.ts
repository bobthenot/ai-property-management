import { describe, expect, it } from "vitest";

import { GovernedLlm } from "../../../src/intelligence/governed-llm.js";
import type { LlmClient, LlmRequest } from "../../../src/intelligence/llm.js";
import { DEFAULT_MODEL_PRICES } from "../../../src/intelligence/model-prices.js";
import type { AgentClient } from "../../../src/integrations/supabase/agent-db.js";

/**
 * MVP test plan, area L1: lease reading must fit the per-call cost cap
 * ($2.00 today) for the leases US landlords actually upload, or it fails
 * before reading a word (audit H6). These tests measure the worst-case
 * reservation GovernedLlm makes, with a fake database and a fake model.
 * Free: nothing is called or billed. Synthetic bytes only, no lease content.
 *
 * The hands-free lease worker itself is designed in its own thread; these
 * are the acceptance checks any design has to pass.
 */

const CAP_MICROS = 2_000_000;

function fakeDb(estimates: number[]): AgentClient {
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "agent_reserve_model_budget") {
        estimates.push(Number(args.p_estimate_micros));
        return { data: "res-1", error: null, status: 200 };
      }
      return { data: null, error: null, status: 200 };
    },
  } as unknown as AgentClient;
}

const okModel: LlmClient = { complete: async () => ({ refused: false, text: "{}" }) };

async function reservationFor(req: LlmRequest, prices = DEFAULT_MODEL_PRICES): Promise<number> {
  const estimates: number[] = [];
  const g = new GovernedLlm(okModel, { db: fakeDb(estimates), operation: "lease", budgetId: "b", prices, timeoutMs: 1000 });
  await g.complete(req);
  return estimates[0]!;
}

/** A PDF of `kb` kilobytes, as base64 (synthetic bytes). */
const pdf = (kb: number) => ({ title: "lease", kind: "pdf" as const, data: "A".repeat(Math.ceil((kb * 1024) / 3) * 4) });
const text = (chars: number) => ({ title: "lease", kind: "text" as const, data: "x".repeat(chars) });

const leaseCall = (model: string, doc: LlmRequest["documents"], maxTokens = 32_000): LlmRequest => ({
  model,
  system: "Extract the lease rules.",
  messages: [{ role: "user", content: "Read the lease." }],
  documents: doc,
  maxTokens,
});

describe("L1 lease reading fits the $2 per-call cap", () => {
  it.each([
    ["typed 12-page lease as text (40k chars)", text(40_000)],
    ["typed 30-page lease as text (120k chars)", text(120_000)],
    ["small text PDF (300 KB)", pdf(300)],
  ])("%s on Haiku 5.5", async (_l, doc) => {
    expect(await reservationFor(leaseCall("claude-haiku-5-5", [doc]))).toBeLessThanOrEqual(CAP_MICROS);
  });
});

describe("L1 KNOWN GAPS: leases that hit the cap today (audit H6)", () => {
  it.fails.each([
    ["1.5 MB PDF (typical e-signed lease with initials on every page)", 1_500],
    ["4 MB PDF (phone-scanned 20-page lease)", 4_000],
    ["10 MB PDF (scanned lease with addenda)", 10_000],
  ])("%s on Haiku 5.5", async (_l, kb) => {
    expect(await reservationFor(leaseCall("claude-haiku-5-5", [pdf(kb)]))).toBeLessThanOrEqual(CAP_MICROS);
  });

  it.fails("a Haiku call is reserved at Haiku's price, not the costliest model in the price list", async () => {
    const haikuOnly = { "claude-haiku-5-5": DEFAULT_MODEL_PRICES["claude-haiku-5-5"]! };
    const mixed = await reservationFor(leaseCall("claude-haiku-5-5", [text(40_000)]));
    const own = await reservationFor(leaseCall("claude-haiku-5-5", [text(40_000)]), haikuOnly);
    expect(mixed).toBe(own);
  });
});

describe("L1 the reservation is never below what a call can cost", () => {
  it("is at least the cost of the whole output allowance at the model's own price", async () => {
    const p = DEFAULT_MODEL_PRICES["claude-haiku-5-5"]!;
    const r = await reservationFor(leaseCall("claude-haiku-5-5", [text(1000)], 32_000), { "claude-haiku-5-5": p });
    expect(r).toBeGreaterThanOrEqual((32_000 * p.outputMicrosPerMTok) / 1e6);
  });

  it("grows with document size (bigger lease, bigger reservation)", async () => {
    const sizes = [100, 500, 1_000, 2_000];
    const rs = [];
    for (const kb of sizes) rs.push(await reservationFor(leaseCall("claude-haiku-5-5", [pdf(kb)])));
    for (let i = 1; i < rs.length; i++) expect(rs[i]!).toBeGreaterThan(rs[i - 1]!);
  });

  it("refuses a model with no price instead of guessing", async () => {
    await expect(reservationFor(leaseCall("claude-unknown-9", [text(10)]))).rejects.toThrow(/no price/);
  });
});
