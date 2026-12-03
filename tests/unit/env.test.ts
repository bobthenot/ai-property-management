import { describe, expect, it } from "vitest";

import { ConfigurationError, parseAppConfig } from "@/lib/env";

const PUBLISHABLE = "sb_publishable_exampleexampleexample";
const local = {
  APP_ENV: "local",
  APP_BASE_URL: "http://localhost:3000",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
};
const staging = {
  APP_ENV: "staging",
  APP_BASE_URL: "https://property-os-staging.example.app",
  NEXT_PUBLIC_SUPABASE_URL: "https://taynlgpwgxxmmjjkzwhh.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
  SUPABASE_EXPECTED_PROJECT_REF: "taynlgpwgxxmmjjkzwhh",
  VERCEL_ENV: "production",
};

describe("server configuration fails closed", () => {
  it("accepts a loopback local stack", () => {
    expect(parseAppConfig(local)).toMatchObject({ status: "ready", appEnv: "local", dataMode: "synthetic" });
  });

  it("accepts staging only for the expected project ref over https", () => {
    expect(parseAppConfig(staging).status).toBe("ready");
    expect(() => parseAppConfig({ ...staging, SUPABASE_EXPECTED_PROJECT_REF: "aaaaaaaaaaaaaaaaaaaa" })).toThrow(ConfigurationError);
    expect(() => parseAppConfig({ ...staging, SUPABASE_EXPECTED_PROJECT_REF: undefined })).toThrow(ConfigurationError);
    expect(() => parseAppConfig({ ...staging, NEXT_PUBLIC_SUPABASE_URL: "http://taynlgpwgxxmmjjkzwhh.supabase.co" })).toThrow(
      ConfigurationError,
    );
    expect(() => parseAppConfig({ ...staging, APP_BASE_URL: "http://insecure.example" })).toThrow(ConfigurationError);
  });

  it("refuses production until it exists", () => {
    expect(() => parseAppConfig({ ...staging, APP_ENV: "production" })).toThrow(/not provisioned/);
  });

  it("refuses secret or service-role keys in the web runtime", () => {
    expect(() => parseAppConfig({ ...local, SUPABASE_SECRET_KEY: "sb_secret_x" })).toThrow(/secret/);
    expect(() => parseAppConfig({ ...local, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_secret_abcdef" })).toThrow(/privileged/);
    const serviceJwt = ["e30", Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url"), "sig"].join(".");
    expect(() => parseAppConfig({ ...local, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: serviceJwt })).toThrow(/privileged/);
  });

  it("refuses real-data mode", () => {
    expect(() => parseAppConfig({ ...local, APP_DATA_MODE: "real" })).toThrow(/synthetic/);
  });

  it("keeps local and CI on loopback and previews off hosted projects", () => {
    expect(() => parseAppConfig({ ...local, NEXT_PUBLIC_SUPABASE_URL: staging.NEXT_PUBLIC_SUPABASE_URL })).toThrow(/loopback/);
    expect(() =>
      parseAppConfig({ ...staging, APP_ENV: "preview", SUPABASE_EXPECTED_PROJECT_REF: undefined, VERCEL_ENV: undefined }),
    ).toThrow(/Preview/);
  });

  it("lets a preview run without a backend (fixture-only mode)", () => {
    expect(parseAppConfig({ APP_ENV: "preview" })).toMatchObject({ status: "unconfigured" });
    expect(() => parseAppConfig({ APP_ENV: "staging" })).toThrow(ConfigurationError);
  });

  it("requires APP_ENV and treats empty values as unset", () => {
    const { APP_ENV: _omit, ...withoutEnv } = local;
    expect(() => parseAppConfig(withoutEnv)).toThrow(ConfigurationError);
    expect(() => parseAppConfig({ ...local, APP_ENV: "" })).toThrow(/APP_ENV/);
    expect(parseAppConfig({ APP_ENV: "preview", NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "" })).toMatchObject({
      status: "unconfigured",
    });
  });

  it("Vercel preview metadata forces fixture-only preview mode", () => {
    expect(parseAppConfig({ APP_ENV: "preview", VERCEL_ENV: "preview" }).status).toBe("unconfigured");
    // Staging variables copied into the Preview scope by mistake:
    expect(() => parseAppConfig({ ...staging, VERCEL_ENV: "preview" })).toThrow(/APP_ENV=preview/);
    expect(() => parseAppConfig({ ...staging, APP_ENV: "preview", VERCEL_ENV: "preview" })).toThrow(/Supabase variables/);
    expect(() => parseAppConfig({ ...local, APP_ENV: "preview", VERCEL_ENV: "preview" })).toThrow(/Supabase variables/);
  });

  it("staging refuses to start without Vercel's system metadata", () => {
    expect(() => parseAppConfig({ ...staging, VERCEL_ENV: undefined })).toThrow(/VERCEL_ENV=production/);
    expect(() => parseAppConfig({ ...staging, VERCEL_ENV: "" })).toThrow(/VERCEL_ENV=production/);
    expect(() => parseAppConfig({ ...staging, VERCEL_ENV: "development" })).toThrow(/VERCEL_ENV=production/);
  });

  it("the staging project's production deployment must declare staging", () => {
    expect(parseAppConfig({ ...staging, VERCEL_ENV: "production" }).status).toBe("ready");
    expect(() => parseAppConfig({ APP_ENV: "preview", VERCEL_ENV: "production" })).toThrow(/APP_ENV=staging/);
    expect(() => parseAppConfig({ ...local, VERCEL_ENV: "production" })).toThrow(/APP_ENV=staging/);
  });
});
