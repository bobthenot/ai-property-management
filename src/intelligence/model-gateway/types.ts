import type { z } from "zod";

/**
 * Provider-neutral model gateway (WP-D). Every model call in the platform
 * is an OPERATION with a versioned prompt and output schema. The gateway
 * owns policy (environment limits, budget), minimisation, untrusted-input
 * handling, timeouts and retries, schema validation, evidence checks and
 * provenance. Output is always an UNVERIFIED PROPOSAL: nothing here writes a
 * record, sends a message or confirms a contractual term.
 */

export type Tier = "small" | "large";

export interface RenderedPrompt {
  user: string;
  /** Untrusted text the model saw (after minimisation), for evidence checks. */
  sources: Record<string, string>;
}

export interface EvidenceCheck<O> {
  /** The output after ungrounded claims were downgraded (or null to reject). */
  output: O | null;
  problems: string[];
}

export interface OperationDefinition<I, O> {
  id: string;
  promptVersion: string;
  schemaVersion: number;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  tier: Tier;
  maxInputChars: number;
  maxOutputTokens: number;
  timeoutMs: number;
  system: string;
  /** Names of string fields in the input that hold untrusted text (minimised and fenced). */
  untrustedFields: (keyof I & string)[];
  render(input: I): RenderedPrompt;
  checkEvidence?(output: O, sources: Record<string, string>): EvidenceCheck<O>;
}

export interface ProviderRequest {
  model: string;
  system: string;
  user: string;
  jsonSchema: Record<string, unknown>;
  maxTokens: number;
  timeoutMs: number;
}

export type ProviderResponse =
  | { kind: "ok"; text: string; modelId: string; usage: { inputTokens: number; outputTokens: number; estimated: boolean } }
  | { kind: "refused"; modelId: string }
  | { kind: "error"; transient: boolean; message: string };

export interface ModelProvider {
  id: string;
  /** A paid provider is used only with an authorised budget. */
  paid: boolean;
  complete(req: ProviderRequest): Promise<ProviderResponse>;
}

export interface Scope {
  workspaceId: string;
  propertyId: string | null;
  correlationId: string;
}

export interface Provenance {
  operation: string;
  promptVersion: string;
  schemaVersion: number;
  provider: string;
  modelId: string | null;
  attempts: number;
  durationMs: number;
  inputSha256: string;
  redactions: Record<string, number>;
  injectionSignals: string[];
  evidenceProblems: string[];
  usage: { inputTokens: number; outputTokens: number; estimated: boolean } | null;
  costMicrosUsd: number;
  scope: Scope;
  /** Always: a person (or deterministic code) must confirm before anything is recorded. */
  status: "unverified_proposal";
}

export type UnavailableReason = "no_provider_configured" | "disabled_in_environment" | "budget_not_authorized" | "budget_exhausted" | "unknown_operation";
export type RejectedReason = "input_invalid" | "input_too_large" | "schema_invalid" | "evidence_missing" | "refused" | "provider_error" | "timeout";

export type RunResult<O> =
  | { status: "ok"; proposal: O; provenance: Provenance }
  | { status: "unavailable"; reason: UnavailableReason }
  | { status: "rejected"; reason: RejectedReason; detail: string; provenance: Provenance | null };
