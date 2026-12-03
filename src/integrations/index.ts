/**
 * Integrations (architecture.md §4): adapter contracts, fake providers and,
 * later, sandbox implementations. Live channel work continues in PRs #3–6
 * under src/integrations/channels and src/integrations/sms; those adapters
 * will target the contracts here. Nothing in this release can send.
 */
export * from "./contracts";
export * from "./policy";
export { fakeInboundEnvelope, fakeOutbound } from "./fake/fake-channel";
