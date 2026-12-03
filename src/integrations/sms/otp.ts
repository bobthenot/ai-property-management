import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

/**
 * One-time codes sent by SMS for the identity resolver. Only an HMAC of the
 * code is stored. Codes expire after 10 minutes and lock after 5 wrong tries.
 */

export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_ATTEMPTS = 5;
export const MAX_ISSUED_PER_WINDOW = 3;
export const ISSUE_WINDOW_MS = 15 * 60 * 1000;

export interface OneTimeCode {
  phone: string;
  purpose: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
}

function hash(secret: string, phone: string, purpose: string, code: string): string {
  return createHmac("sha256", secret).update(`${phone}|${purpose}|${code}`).digest("hex");
}

export function canIssue(recentIssuedAt: readonly Date[], now: Date): boolean {
  const since = now.getTime() - ISSUE_WINDOW_MS;
  return recentIssuedAt.filter((d) => d.getTime() > since).length < MAX_ISSUED_PER_WINDOW;
}

export function issueCode(
  secret: string,
  phone: string,
  purpose: string,
  now: Date,
): { code: string; record: OneTimeCode } {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  return {
    code,
    record: {
      phone,
      purpose,
      codeHash: hash(secret, phone, purpose, code),
      expiresAt: new Date(now.getTime() + CODE_TTL_MS),
      attempts: 0,
    },
  };
}

export type VerifyResult = "ok" | "wrong" | "expired" | "locked";

/** Checks a code. Mutates `record.attempts` on a wrong guess. */
export function verifyCode(
  secret: string,
  record: OneTimeCode,
  attempt: string,
  now: Date,
): VerifyResult {
  if (record.attempts >= MAX_ATTEMPTS) return "locked";
  if (now.getTime() > record.expiresAt.getTime()) return "expired";
  const candidate = Buffer.from(hash(secret, record.phone, record.purpose, attempt.trim()), "hex");
  const expected = Buffer.from(record.codeHash, "hex");
  if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) return "ok";
  record.attempts += 1;
  return record.attempts >= MAX_ATTEMPTS ? "locked" : "wrong";
}

export function codeMessage(code: string): string {
  return `Your verification code is ${code}. It expires in 10 minutes. Don't share it with anyone.`;
}
