/**
 * Carrier keywords. Exact matches are handled by the SMS adapter and never
 * reach the model. Anything else, including "stop texting me", goes on to the
 * inbound pipeline (so the safety screen still sees it) and is flagged as a
 * possible opt-out for a person to review.
 */

export type KeywordKind = "stop" | "start" | "help";

export type KeywordResult =
  | { kind: KeywordKind; exact: true }
  | { kind: "possible_opt_out"; exact: false }
  | null;

const EXACT: Record<string, KeywordKind> = {
  // Opt-out keywords recognised by US and AU carriers.
  stop: "stop",
  stopall: "stop",
  unsubscribe: "stop",
  cancel: "stop",
  end: "stop",
  quit: "stop",
  optout: "stop",
  "opt out": "stop",
  revoke: "stop",
  // Spanish
  alto: "stop",
  parar: "stop",
  baja: "stop",
  // Opt back in
  start: "start",
  unstop: "start",
  subscribe: "start",
  "opt in": "start",
  // Help
  help: "help",
  info: "help",
  ayuda: "help",
};

const POSSIBLE_OPT_OUT = [
  /\bstop (texting|messaging|contacting|sending)\b/,
  /\bunsubscribe\b/,
  /\bopt(-| )?out\b/,
  /\bdon'?t (text|message) me\b/,
  /\bremove (me|my number)\b/,
  /\bno more (texts|messages)\b/,
];

export function normalizeKeyword(body: string): string {
  return body
    .trim()
    .toLowerCase()
    .replace(/[.!?,"'*]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyKeyword(body: string): KeywordResult {
  const norm = normalizeKeyword(body);
  const exact = EXACT[norm];
  if (exact) return { kind: exact, exact: true };
  if (POSSIBLE_OPT_OUT.some((re) => re.test(norm))) {
    return { kind: "possible_opt_out", exact: false };
  }
  return null;
}
