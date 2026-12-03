import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { unavailableGateway } from "@/intelligence/gateway";
import {
  deliveryEventV1,
  ExternalActionsDisabledError,
  externalActionsEnabled,
  fakeInboundEnvelope,
  fakeOutbound,
  inboundIdempotencyKey,
  maintenanceProposalV1,
  mayProceed,
  providerEnvelopeV1,
  quarantineAllResolver,
  requireOutboundAdapter,
} from "@/integrations";
import { domainEventEnvelopeV1, EMITTED_EVENT_TYPES, isKnownEventType } from "@/workflows/events";

const fixture = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, "..", "fixtures", "integrations", name), "utf8")) as unknown;

describe("integration fixtures match their v1 schemas", () => {
  it.each([
    ["inbound.sms.shared-kitchen-fridge.v1.json", providerEnvelopeV1],
    ["inbound.email.owner-forward.v1.json", providerEnvelopeV1],
    ["maintenance-proposal.shared-kitchen-fridge.v1.json", maintenanceProposalV1],
    ["maintenance-proposal.private-bathroom-leak.v1.json", maintenanceProposalV1],
    ["delivery-event.unknown.v1.json", deliveryEventV1],
    ["domain-event.space-created.v1.json", domainEventEnvelopeV1],
  ] as const)("%s", (name, schema) => {
    const result = schema.safeParse(fixture(name));
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it("the property context fixture is a valid space tree with declared gaps", () => {
    const ctx = fixture("property-context.co-living.v1.json") as {
      schemaVersion: number;
      spaces: { children: unknown[] }[];
      unavailable: Record<string, string>;
    };
    expect(ctx.schemaVersion).toBe(1);
    expect(ctx.spaces[0]!.children).toHaveLength(1);
    expect(ctx.unavailable).toEqual({ verifiedFacts: "M3", occupancy: "M2", cases: "M5" });
  });
});

describe("provider envelope rules", () => {
  it("refuses raw phone numbers, addresses and public URLs", () => {
    const base = fixture("inbound.sms.shared-kitchen-fridge.v1.json") as Record<string, unknown>;
    expect(providerEnvelopeV1.safeParse({ ...base, senderHandleRef: "+61400000000" }).success).toBe(false);
    expect(providerEnvelopeV1.safeParse({ ...base, rawEvidenceRef: "https://bucket.example/raw.json" }).success).toBe(false);
    expect(providerEnvelopeV1.safeParse({ ...base, body: "inline text" }).success).toBe(false);
  });

  it("derives a stable dedupe key per provider account and message", () => {
    const e = fakeInboundEnvelope({ channel: "sms", providerMessageId: "m-123456", senderKey: "sender-fictional", recipientKey: "line-fictional" });
    expect(inboundIdempotencyKey(e)).toBe("inbound:fake:fake-account:m-123456");
  });

  it("never lets invalid signatures through, and fake providers only locally", () => {
    const e = fakeInboundEnvelope({ channel: "email", senderKey: "sender-fictional", recipientKey: "inbox-fictional" });
    expect(mayProceed(e, "local")).toBe(true);
    expect(mayProceed(e, "staging")).toBe(false);
    expect(mayProceed({ ...e, signatureResult: "invalid" }, "local")).toBe(false);
  });

  it("maintenance proposals must leave responsibility unassessed", () => {
    const p = fixture("maintenance-proposal.shared-kitchen-fridge.v1.json") as Record<string, unknown>;
    expect(maintenanceProposalV1.safeParse({ ...p, responsibility: "occupant_a" }).success).toBe(false);
  });
});

describe("external actions are disabled in code", () => {
  it("has no outbound adapters", () => {
    expect(externalActionsEnabled()).toBe(false);
    expect(() => requireOutboundAdapter("send_sms")).toThrow(ExternalActionsDisabledError);
    expect(() => requireOutboundAdapter("take_payment")).toThrow(/external_actions_disabled/);
    expect(() => fakeOutbound.send()).toThrow(ExternalActionsDisabledError);
  });

  it("identity resolution quarantines instead of guessing", async () => {
    const outcome = await quarantineAllResolver.resolve({
      channel: "sms",
      provider: "fake",
      providerAccountId: "fake-account",
      senderHandleRef: "handle:phone/someone-fictional",
      recipientHandleRef: "handle:phone/line-fictional",
    });
    expect(outcome.status).toBe("quarantined");
  });

  it("the model gateway reports unavailable instead of inventing output", async () => {
    const result = await unavailableGateway.run({
      operation: "extractLease",
      workspaceId: "w",
      propertyId: "p",
      inputRefs: [],
      correlationId: "c",
    });
    expect(result.status).toBe("unavailable");
  });
});

describe("event catalogue", () => {
  it("lists the events the database emits", () => {
    expect(EMITTED_EVENT_TYPES).toContain("space.created");
    expect(isKnownEventType("asset.moved")).toBe(true);
    expect(isKnownEventType("tenant.charged")).toBe(false);
  });
});
