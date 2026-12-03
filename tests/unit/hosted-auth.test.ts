import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  client: vi.fn(),
  exchange: vi.fn(),
  send: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ getAppConfig: mocks.config, requireReadyConfig: mocks.config }));
vi.mock("@/lib/supabase/server", () => ({ createRequestClient: mocks.client }));

import { GET } from "@/app/auth/callback/route";
import { requestCode, type LoginState } from "@/app/login/actions";

const base = "https://staging.example.test";
const initial: LoginState = { step: "email", email: "", message: null, error: null };
const request = (query: string) => new Request(base + "/auth/callback" + query);
const email = () => {
  const form = new FormData();
  form.set("email", "founder@example.test");
  return form;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockReturnValue({ status: "ready", appEnv: "staging", baseUrl: base });
  mocks.client.mockResolvedValue({ auth: { exchangeCodeForSession: mocks.exchange, signInWithOtp: mocks.send } });
  mocks.exchange.mockResolvedValue({ data: { session: {} }, error: null });
  mocks.send.mockResolvedValue({ error: null });
});

describe("hosted PKCE link", () => {
  it("requests an invite-only link with a fixed callback", async () => {
    const result = await requestCode(initial, email());
    expect(result.step).toBe("link");
    expect(mocks.send).toHaveBeenCalledWith({
      email: "founder@example.test",
      options: { shouldCreateUser: false, emailRedirectTo: base + "/auth/callback" },
    });
    mocks.send.mockResolvedValue({ error: { code: "user_not_found" } });
    expect(await requestCode(initial, email())).toEqual(result);
  });

  it("retains local one-time codes", async () => {
    mocks.config.mockReturnValue({ status: "ready", appEnv: "local", baseUrl: "http://localhost:3000" });
    expect((await requestCode(initial, email())).step).toBe("code");
    expect(mocks.send).toHaveBeenCalledWith({ email: "founder@example.test", options: { shouldCreateUser: false } });
  });

  it("exchanges a code and ignores untrusted redirects", async () => {
    const result = await GET(request("?code=sample-code&next=https://attacker.example"));
    expect(mocks.exchange).toHaveBeenCalledTimes(1);
    expect(mocks.exchange).toHaveBeenCalledWith("sample-code");
    expect(result.status).toBe(303);
    expect(result.headers.get("location")).toBe(base + "/workspaces");
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(result.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it.each(["", "?code=", "?code=a&code=b", "?code=a&error_code=otp_expired"])("rejects malformed callbacks: %s", async (query) => {
    const result = await GET(request(query));
    expect(result.headers.get("location")).toBe(base + "/login?error=link");
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it("rejects callbacks to another host", async () => {
    const result = await GET(new Request("https://other.example.test/auth/callback?code=sample"));
    expect(result.headers.get("location")).toBe(base + "/login?error=link");
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it("handles invalid or expired links without exposing upstream errors", async () => {
    mocks.exchange.mockResolvedValue({ data: { session: null }, error: { message: "sensitive error" } });
    const result = await GET(request("?code=expired"));
    expect(result.headers.get("location")).toBe(base + "/login?error=link");
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(await result.text()).not.toContain("sensitive error");
  });

  it("handles a thrown exchange error", async () => {
    mocks.exchange.mockRejectedValue(new Error("network failure"));
    expect((await GET(request("?code=sample"))).headers.get("location")).toBe(base + "/login?error=link");
  });

  it("never exchanges a code in a preview", async () => {
    mocks.config.mockReturnValue({ status: "unconfigured", appEnv: "preview" });
    const result = await GET(request("?code=sample"));
    expect(result.headers.get("location")).toBe("/");
    expect(mocks.client).not.toHaveBeenCalled();
  });
});
