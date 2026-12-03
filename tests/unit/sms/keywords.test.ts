import { describe, expect, it } from "vitest";
import { classifyKeyword } from "../../../src/integrations/sms/keywords.js";

describe("classifyKeyword", () => {
  it.each(["STOP", "stop", " Stop. ", "STOPALL", "unsubscribe", "Cancel", "END", "quit", "opt out", "ALTO", "parar"])(
    "%s is an exact stop",
    (b) => expect(classifyKeyword(b)).toEqual({ kind: "stop", exact: true }),
  );
  it.each(["START", "unstop", "Opt In"])("%s is an exact start", (b) =>
    expect(classifyKeyword(b)).toEqual({ kind: "start", exact: true }),
  );
  it.each(["HELP", "help!", "info", "AYUDA"])("%s is an exact help", (b) =>
    expect(classifyKeyword(b)).toEqual({ kind: "help", exact: true }),
  );
  it.each(["stop texting me pls", "please unsubscribe me", "don't text me again", "no more texts"])(
    "%s is a possible opt-out, not exact",
    (b) => expect(classifyKeyword(b)).toEqual({ kind: "possible_opt_out", exact: false }),
  );
  it.each(["the water won't stop leaking", "can you help with the sink", "end of lease question", "hello"])(
    "%s is not a keyword",
    (b) => expect(classifyKeyword(b)).toBeNull(),
  );
});
