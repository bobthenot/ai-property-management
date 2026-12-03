import { createHash } from "node:crypto";

import { z } from "zod";

import { minimize } from "./minimize";
import { costMicros, decide, type CostLedger, type GatewayPolicy } from "./policy";
import type { ModelProvider, OperationDefinition, Provenance, RunResult, Scope } from "./types";
import { injectionSignals } from "./untrusted";

export interface GatewayDeps {
  policy: GatewayPolicy;
  provider: ModelProvider | null;
  ledger: CostLedger;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

export interface ProposalGateway {
  run<I, O>(op: OperationDefinition<I, O>, input: I, scope: Scope): Promise<RunResult<O>>;
}

/**
 * The one path from platform code to a model:
 *   policy → validate input → minimise and fence untrusted text →
 *   budget pre-check → call with timeout and bounded retries (transient
 *   errors only) → parse → schema-validate → evidence-check → record cost
 *   → typed, unverified proposal with provenance.
 */
export function createModelGateway(deps: GatewayDeps): ProposalGateway {
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  return {
    async run<I, O>(op: OperationDefinition<I, O>, rawInput: I, scope: Scope): Promise<RunResult<O>> {
      const model = deps.policy.models[op.tier] || (deps.provider?.paid ? "" : "fake-model");
      const decision = decide(deps.policy, deps.provider, model);
      if (!decision.allowed) return { status: "unavailable", reason: decision.reason };
      const provider = deps.provider!;

      const parsedInput = op.input.safeParse(rawInput);
      if (!parsedInput.success) return { status: "rejected", reason: "input_invalid", detail: parsedInput.error.issues.map((i) => i.path.join(".")).join(", "), provenance: null };

      // Minimise and inspect every untrusted field.
      const input = { ...parsedInput.data } as Record<string, unknown>;
      const redactions: Record<string, number> = {};
      const signals = new Set<string>();
      for (const field of op.untrustedFields) {
        const value = input[field];
        if (typeof value !== "string") continue;
        if (value.length > op.maxInputChars) return { status: "rejected", reason: "input_too_large", detail: `${field} exceeds ${op.maxInputChars} characters`, provenance: null };
        const m = minimize(value, op.maxInputChars);
        input[field] = m.text;
        for (const [k, n] of Object.entries(m.redactions)) redactions[k] = (redactions[k] ?? 0) + n;
        for (const s of injectionSignals(m.text)) signals.add(s);
      }
      const prompt = op.render(input as I);
      const inputSha256 = createHash("sha256").update(prompt.user).digest("hex");

      const day = now().toISOString().slice(0, 10);
      const price = deps.policy.prices[model];
      if (provider.paid && deps.policy.budget) {
        const worst = costMicros(price, { inputTokens: Math.ceil((op.system.length + prompt.user.length) / 3), outputTokens: op.maxOutputTokens }) * deps.policy.maxAttempts;
        if (worst > deps.policy.budget.perRequestLimitMicros || deps.ledger.spentMicros(day) + worst > deps.policy.budget.dailyLimitMicros) {
          return { status: "unavailable", reason: "budget_exhausted" };
        }
      }

      const started = now().getTime();
      const provenance = (extra: Partial<Provenance>): Provenance => ({
        operation: op.id,
        promptVersion: op.promptVersion,
        schemaVersion: op.schemaVersion,
        provider: provider.id,
        modelId: null,
        attempts: 0,
        durationMs: now().getTime() - started,
        inputSha256,
        redactions,
        injectionSignals: [...signals],
        evidenceProblems: [],
        usage: null,
        costMicrosUsd: 0,
        scope,
        status: "unverified_proposal",
        ...extra,
      });

      const jsonSchema = z.toJSONSchema(op.output) as Record<string, unknown>;
      let attempts = 0;
      let spent = 0;
      for (;;) {
        attempts++;
        const res = await provider.complete({ model, system: op.system, user: prompt.user, jsonSchema, maxTokens: op.maxOutputTokens, timeoutMs: op.timeoutMs });
        if (res.kind === "ok") {
          spent += costMicros(price, res.usage);
          if (provider.paid) deps.ledger.record(day, costMicros(price, res.usage));
          const base = { modelId: res.modelId, attempts, usage: res.usage, costMicrosUsd: spent };
          let json: unknown;
          try {
            json = JSON.parse(res.text);
          } catch {
            return { status: "rejected", reason: "schema_invalid", detail: "output is not JSON", provenance: provenance(base) };
          }
          const out = op.output.safeParse(json);
          if (!out.success) return { status: "rejected", reason: "schema_invalid", detail: out.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "), provenance: provenance(base) };
          let proposal = out.data;
          let evidenceProblems: string[] = [];
          if (op.checkEvidence) {
            const checked = op.checkEvidence(proposal, prompt.sources);
            evidenceProblems = checked.problems;
            if (checked.output === null) return { status: "rejected", reason: "evidence_missing", detail: checked.problems.join("; "), provenance: provenance({ ...base, evidenceProblems }) };
            proposal = checked.output;
          }
          return { status: "ok", proposal, provenance: provenance({ ...base, evidenceProblems }) };
        }
        if (res.kind === "refused") return { status: "rejected", reason: "refused", detail: "the model declined", provenance: provenance({ modelId: res.modelId, attempts }) };
        if (!res.transient || attempts >= deps.policy.maxAttempts) {
          return { status: "rejected", reason: res.message === "timeout" ? "timeout" : "provider_error", detail: res.message, provenance: provenance({ attempts, costMicrosUsd: spent }) };
        }
        await sleep(250 * 2 ** (attempts - 1));
      }
    },
  };
}
