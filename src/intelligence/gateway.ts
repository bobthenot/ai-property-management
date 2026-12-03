/**
 * Provider-neutral model gateway interface (architecture.md §8,
 * intelligence.md). Interface only in M1: no model provider, keys or calls.
 * The platform is fully usable without it; the default gateway reports
 * "unavailable" rather than inventing output.
 *
 * Rules that every implementation must keep:
 *  - inputs are minimised server-side and scoped to one workspace/property;
 *  - document and message text is untrusted data, never instructions;
 *  - outputs are typed proposals validated by code; confidence is not evidence;
 *  - no tool can write, send or pay; the provider has no database credentials.
 */

export type GatewayOperation =
  | "classifyDocument"
  | "extractLease"
  | "extractStatement"
  | "extractAssetInformation"
  | "classifyMessage"
  | "proposeFact"
  | "draftReply"
  | "proposeNextStep";

export interface GatewayRequest {
  operation: GatewayOperation;
  workspaceId: string;
  propertyId: string;
  /** Opaque references to private evidence; the gateway loads minimised content itself. */
  inputRefs: string[];
  correlationId: string;
}

export type GatewayResult<T> =
  | { status: "ok"; proposal: T; modelId: string; promptVersion: string; schemaVersion: number }
  | { status: "unavailable"; reason: "no_provider_configured" | "disabled_in_environment" }
  | { status: "rejected"; reason: "schema_invalid" | "policy_violation" | "evidence_missing" };

export interface ModelGateway {
  run<T>(request: GatewayRequest): Promise<GatewayResult<T>>;
}

export const unavailableGateway: ModelGateway = {
  async run() {
    return { status: "unavailable", reason: "no_provider_configured" };
  },
};
