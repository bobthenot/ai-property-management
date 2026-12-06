import { modelGateway as g } from "@/intelligence";
import { tenancy } from "@/modules/records";

/**
 * Runs the synthetic lease through the REAL gateway pipeline (policy,
 * minimisation, untrusted-text fencing, schema validation, evidence checks,
 * provenance) with the FakeProvider replaying a recorded correct
 * extraction. No model is called and nothing costs money.
 */
export async function extractSyntheticLease() {
  const provider = new g.FakeProvider().enqueue(g.FakeProvider.json({ terms: tenancy.nswLeaseExtraction() }));
  const gateway = g.createModelGateway({
    policy: { appEnv: "local", provider: "fake", models: { small: "", large: "" }, prices: {}, budget: null, maxAttempts: 1 },
    provider,
    ledger: new g.InMemoryCostLedger(),
  });
  const result = await gateway.run(g.extractLeaseTerms, { documentTitle: "Synthetic NSW residential tenancy agreement", documentText: tenancy.NSW_LEASE_TEXT }, { workspaceId: "preview-workspace", propertyId: null, correlationId: "preview-journey" });
  if (result.status !== "ok") throw new Error(`synthetic extraction failed: ${result.status}`);
  return { terms: result.proposal.terms as tenancy.ExtractedTermLike[], provenance: result.provenance };
}
