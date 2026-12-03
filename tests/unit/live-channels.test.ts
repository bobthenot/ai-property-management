import { describe, expect, it } from "vitest";

import { LIVE_CHANNELS_RELEASED, LiveChannelsNotReleasedError, assertLiveChannelsAllowed, liveChannelSettings } from "../../src/integrations/policy";

describe("live channels release gate (consolidation)", () => {
  it("is closed in this build", () => {
    expect(LIVE_CHANNELS_RELEASED).toBe(false);
  });

  it("allows a runtime with fake providers only", () => {
    expect(() => assertLiveChannelsAllowed({ SMS_LIVE_SENDS: "false", SMS_FROM_NUMBER: "+15555550100" })).not.toThrow();
  });

  it.each([
    [{ SMS_LIVE_SENDS: "true" }, "SMS_LIVE_SENDS=true"],
    [{ EMAIL_LIVE_SENDS: "true" }, "EMAIL_LIVE_SENDS=true"],
    [{ TELNYX_API_KEY: "KEY" }, "TELNYX_API_KEY is set"],
    [{ TELNYX_PUBLIC_KEY: "pk" }, "TELNYX_PUBLIC_KEY is set (real inbound webhook)"],
    [{ RESEND_API_KEY: "re_x" }, "RESEND_API_KEY is set"],
  ])("refuses %o", (env, reason) => {
    expect(liveChannelSettings(env)).toEqual([reason]);
    expect(() => assertLiveChannelsAllowed(env)).toThrow(LiveChannelsNotReleasedError);
  });

  it("would allow them only after a reviewed release", () => {
    expect(() => assertLiveChannelsAllowed({ SMS_LIVE_SENDS: "true" }, true)).not.toThrow();
  });
});
