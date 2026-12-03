/**
 * Minimal structured logger with an allowlist of fields. Logs must never
 * contain personal data, document text, tokens or request bodies (contract
 * §2, §8), so callers pass identifiers and codes only, and anything else is
 * dropped.
 */

const ALLOWED_FIELDS = new Set([
  "correlationId",
  "code",
  "status",
  "route",
  "method",
  "durationMs",
  "errorName",
  "appEnv",
  "event",
]);

type Fields = Record<string, string | number | boolean | null | undefined>;

function sanitize(fields: Fields): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => ALLOWED_FIELDS.has(key)));
}

function write(level: "info" | "warn" | "error", message: string, fields: Fields = {}) {
  const line = JSON.stringify({ level, message, time: new Date().toISOString(), ...sanitize(fields) });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

export const log = {
  info: (message: string, fields?: Fields) => write("info", message, fields),
  warn: (message: string, fields?: Fields) => write("warn", message, fields),
  error: (message: string, fields?: Fields) => write("error", message, fields),
  /** Exposed for tests. */
  sanitize,
};
