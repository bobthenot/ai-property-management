import type { ProposalGateway } from "./gateway";
import type { OperationDefinition, RunResult } from "./types";

/**
 * Evaluation harness: runs one operation over labelled synthetic cases and
 * reports accuracy, schema and evidence failures and cost, stamped with the
 * prompt and schema versions. With the FakeProvider it tests the harness
 * itself; with a real provider it needs an authorised budget.
 */
export interface EvalCase<I, O> {
  id: string;
  input: I;
  score(output: O): { passed: boolean; notes: string[] };
}

export interface EvalReport {
  operation: string;
  promptVersion: string;
  schemaVersion: number;
  provider: string | null;
  cases: { id: string; status: RunResult<unknown>["status"]; reason: string | null; passed: boolean; notes: string[]; evidenceProblems: string[] }[];
  passed: number;
  total: number;
  costMicrosUsd: number;
}

export async function runEvaluation<I, O>(gateway: ProposalGateway, op: OperationDefinition<I, O>, cases: EvalCase<I, O>[]): Promise<EvalReport> {
  const rows: EvalReport["cases"] = [];
  let cost = 0;
  let provider: string | null = null;
  for (const c of cases) {
    const r = await gateway.run(op, c.input, { workspaceId: "eval", propertyId: null, correlationId: `eval:${c.id}` });
    if (r.status === "ok") {
      provider = r.provenance.provider;
      cost += r.provenance.costMicrosUsd;
      const s = c.score(r.proposal);
      rows.push({ id: c.id, status: r.status, reason: null, passed: s.passed, notes: s.notes, evidenceProblems: r.provenance.evidenceProblems });
    } else {
      if (r.status === "rejected" && r.provenance) cost += r.provenance.costMicrosUsd;
      rows.push({ id: c.id, status: r.status, reason: r.reason, passed: false, notes: [], evidenceProblems: [] });
    }
  }
  return { operation: op.id, promptVersion: op.promptVersion, schemaVersion: op.schemaVersion, provider, cases: rows, passed: rows.filter((r) => r.passed).length, total: rows.length, costMicrosUsd: cost };
}
