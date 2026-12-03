import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { AnthropicLlm } from "../../../src/intelligence/llm.js";

const message = (stop_reason: string) => ({ content: [{ type: "text", text: "RULE | x", citations: null }], stop_reason });

function fakeClient(calls: string[], stop = "end_turn") {
  const api = {
    create: async () => (calls.push("create"), message(stop)),
    stream: () => (calls.push("stream"), { finalMessage: async () => message(stop) }),
  };
  return { messages: api, beta: { messages: api } } as unknown as Anthropic;
}

describe("AnthropicLlm", () => {
  it("streams long outputs and flags a reply cut off at max tokens", async () => {
    for (const model of ["claude-sonnet-5-5", "claude-haiku-4-5"]) {
      const calls: string[] = [];
      const llm = new AnthropicLlm(fakeClient(calls, "max_tokens"));
      const res = await llm.complete({ model, system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 32000 });
      expect(calls).toEqual(["stream"]);
      expect(res).toMatchObject({ refused: false, truncated: true });
    }
  });

  it("uses a plain request for short outputs", async () => {
    const calls: string[] = [];
    const res = await new AnthropicLlm(fakeClient(calls)).complete({ model: "claude-haiku-5-5", system: "s", messages: [{ role: "user", content: "hi" }] });
    expect(calls).toEqual(["create"]);
    expect(res).not.toHaveProperty("truncated");
  });
});
