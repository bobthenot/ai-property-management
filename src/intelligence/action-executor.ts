import type { OutboundActionV1, OutboundApprovals } from "./outbound-approvals.js";

/**
 * The shared executor for approved outbound actions that are not dispatch
 * offers (those go through Dispatcher.executeApproved, which also moves the
 * dispatch on). It sends exactly the approved payload, at most once:
 *
 *   approved -> begin (database checks approval, expiry, payload hash)
 *            -> send -> confirmed | failed
 *            -> no answer from the provider -> unknown (never retried here)
 *
 * The sender is injected. In this release it is a fake: live channels are not
 * released (src/integrations/policy.ts), and the runtime refuses provider keys.
 */

export interface ExecutorSend {
  (channel: "sms" | "email", to: string, text: string, ref: { executionKey: string }): Promise<{ sent: boolean; providerRef?: string; reason?: string }>;
}

export interface ExecutionReport {
  confirmed: string[];
  failed: string[];
  unknown: string[];
  skipped: string[];
}

export async function executeApprovedActions(opts: {
  approvals: OutboundApprovals;
  send: ExecutorSend;
  provider: string;
  kinds?: OutboundActionV1["kind"][];
  log?: (...parts: unknown[]) => void;
  now?: () => Date;
}): Promise<ExecutionReport> {
  const kinds = opts.kinds ?? ["contractor_message", "tenant_message", "tenant_form", "tenant_notice"];
  const now = opts.now ?? (() => new Date());
  const report: ExecutionReport = { confirmed: [], failed: [], unknown: [], skipped: [] };
  for (const action of await opts.approvals.approved()) {
    if (!kinds.includes(action.kind)) {
      report.skipped.push(action.id);
      continue;
    }
    const p = action.payload as { channel?: unknown; to?: unknown; text?: unknown; sendAfter?: unknown };
    if ((p.channel !== "sms" && p.channel !== "email") || typeof p.to !== "string" || typeof p.text !== "string") {
      report.skipped.push(action.id);
      continue;
    }
    // Routine notices wait out quiet hours (plan 9): left approved, sent on a later run.
    if (typeof p.sendAfter === "string" && Date.parse(p.sendAfter) > now().getTime()) {
      report.skipped.push(action.id);
      continue;
    }
    let started = false;
    try {
      const executing = await opts.approvals.begin(action, opts.provider);
      if (executing.status !== "executing") {
        report.skipped.push(action.id);   // expired or its subject closed: never sent
        continue;
      }
      started = true;
      let result: { sent: boolean; providerRef?: string; reason?: string };
      try {
        result = await opts.send(p.channel, p.to, p.text, { executionKey: action.execution_key });
      } catch (err) {
        opts.log?.("action", action.id, "outcome unknown:", String(err).slice(0, 120));
        report.unknown.push(action.id);
        await opts.approvals.finish(executing, "unknown", { failureCode: "provider_no_answer" });
        continue;
      }
      if (result.sent) {
        report.confirmed.push(action.id);
        await opts.approvals.finish(executing, "confirmed", { ...(result.providerRef ? { providerRef: result.providerRef } : {}), evidence: { channel: p.channel, provider: opts.provider } });
      } else {
        report.failed.push(action.id);
        await opts.approvals.finish(executing, "failed", { failureCode: "send_failed" });
      }
    } catch (err) {
      // A database error mid-way never stops the other actions (audit H2). An
      // action left "executing" is marked unknown by the database sweeper.
      opts.log?.("action", action.id, "could not be completed:", String(err).slice(0, 120));
      if (!started) report.skipped.push(action.id);
      else if (![...report.confirmed, ...report.failed, ...report.unknown].includes(action.id)) report.unknown.push(action.id);
    }
  }
  return report;
}

/** A sender that records instead of sending (development, tests, demos). */
export function fakeSender(sink: { channel: string; to: string; text: string; executionKey: string }[] = []): ExecutorSend & { sink: typeof sink } {
  const fn = (async (channel, to, text, ref) => {
    sink.push({ channel, to, text, executionKey: ref.executionKey });
    return { sent: true, providerRef: `fake:${ref.executionKey}` };
  }) as ExecutorSend & { sink: typeof sink };
  fn.sink = sink;
  return fn;
}
