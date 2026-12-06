import pg from "pg";
import { describe, expect, it } from "vitest";

import { admin, stack } from "../support/local";

/**
 * A lease-extraction claim older than 30 minutes can be taken by another
 * worker. The first worker's late result must then be refused (Phase 2,
 * Package H), and the unchecked finish/fail entry points are withdrawn.
 */
describe("lease extraction claims", () => {
  it("the unchecked finish and fail functions are not callable by the agent runtime", async () => {
    const id = crypto.randomUUID();
    const f = await admin().rpc("agent_finish_lease_extraction" as never, { p_run_id: id, p_rule_set_id: id, p_extracted_by: {}, p_terms: [], p_sections: [], p_warnings: [] } as never);
    expect(f.error?.message).toMatch(/permission denied/);
    const x = await admin().rpc("agent_fail_extraction" as never, { p_run_id: id, p_error_code: "x" } as never);
    expect(x.error?.message).toMatch(/permission denied/);
  });

  it("a worker whose claim was taken over cannot finish or fail the run", async () => {
    const db = new pg.Client({ connectionString: stack().dbUrl });
    await db.connect();
    try {
      // Any run that is running now under attempt n; a stale worker holds n - 1.
      const { rows } = await db.query("select id, attempts from public.extraction_runs order by requested_at desc limit 1");
      if (!rows[0]) return;
      const run = rows[0] as { id: string; attempts: number };
      await db.query("update public.extraction_runs set status = 'running', started_at = now(), finished_at = null, error_code = null, attempts = attempts + 1 where id = $1", [run.id]);
      const stale = run.attempts;
      const f = await admin().rpc("agent_finish_claimed_extraction", { p_run_id: run.id, p_attempt: stale, p_rule_set_id: run.id, p_extracted_by: {}, p_terms: [] });
      expect(f.error?.message).toBe("claim_lost");
      const x = await admin().rpc("agent_fail_claimed_extraction", { p_run_id: run.id, p_attempt: stale, p_error_code: "late" });
      expect(x.error?.message).toBe("claim_lost");
      // The current claim holder can still fail it.
      const ok = await admin().rpc("agent_fail_claimed_extraction", { p_run_id: run.id, p_attempt: stale + 1, p_error_code: "test_cleanup" });
      expect(ok.error).toBeNull();
    } finally {
      await db.end();
    }
  });
});
