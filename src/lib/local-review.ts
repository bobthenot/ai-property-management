import { getAppConfig } from "@/lib/env";

/**
 * The local review surface (fixture-backed screens for visual review) exists
 * only in local development and CI. It is a 404 in Vercel previews and in
 * staging, so fixture screens are never presented as deployed functionality.
 */
export function localReviewEnabled(): boolean {
  try {
    const { appEnv } = getAppConfig();
    return appEnv === "local" || appEnv === "ci";
  } catch {
    return false;
  }
}
