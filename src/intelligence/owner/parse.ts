/**
 * Reads an owner's text into a command. Plain code, no model: a decision is
 * only ever taken from an explicit word plus the 4-digit code that the agent
 * texted for that item, so a stray "yes" never approves anything.
 *
 *   YES 4821 / NO 4821        approve or decline (several pairs in one text are fine)
 *   REPLY 4821 <message>      text the tenant the owner's own words
 *   DONE 4821                 the owner handled it themselves
 *   LIST                      what's waiting on them
 *   MENU                      the commands (HELP is the carrier keyword, answered by the adapter)
 *   PAUSE / RESUME            stop or restart alerts (emergencies still come)
 *   LINK 123456 or 123456     confirm a new phone with the code the app showed
 *
 * STOP / START are handled by the SMS adapter before this runs.
 */

export type OwnerCommand =
  | { kind: "decide"; decisions: { decision: "approve" | "reject" | "done"; code: string }[] }
  | { kind: "reply"; code: string; text: string }
  | { kind: "list" }
  | { kind: "help" }
  | { kind: "pause" }
  | { kind: "resume" }
  | { kind: "link"; code: string }
  /** "yes" or "no" with no code: ask for the code. */
  | { kind: "needs_code"; decision: "approve" | "reject" }
  | { kind: "unknown" };

const YES = ["yes", "y", "ok", "okay", "approve", "approved", "si", "sí", "go"];
const NO = ["no", "n", "decline", "declined", "reject", "nope"];
const DONE = ["done", "handled", "closed"];
const word = (list: string[]) => list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const DECISION = new RegExp(`(?:^|[\\s,;.!])(${word([...YES, ...NO, ...DONE])})[\\s:#,-]*(\\d{4})(?!\\d)`, "giu");

export function parseOwnerText(raw: string): OwnerCommand {
  const text = raw.normalize("NFC").trim();
  const lower = text.toLowerCase();

  const link = /^(?:link\s*)?(\d{6})$/i.exec(text.replace(/\s+/g, " "));
  if (link) return { kind: "link", code: link[1]! };

  const reply = /^(?:reply|tell|r)\s*[:#-]?\s*(\d{4})\b[\s:,-]*([\s\S]*)$/i.exec(text);
  if (reply) return { kind: "reply", code: reply[1]!, text: reply[2]!.trim() };

  const decisions: { decision: "approve" | "reject" | "done"; code: string }[] = [];
  for (const m of lower.matchAll(DECISION)) {
    const w = m[1]!;
    const decision = YES.includes(w) ? "approve" : NO.includes(w) ? "reject" : "done";
    if (!decisions.some((d) => d.code === m[2])) decisions.push({ decision, code: m[2]! });
  }
  if (decisions.length) return { kind: "decide", decisions };

  const bare = lower.replace(/[^\p{L}\p{N}\s']/gu, "").trim();
  if (["list", "open", "whats open", "what's open", "waiting", "todo", "to do", "pending"].includes(bare)) return { kind: "list" };
  if (["help", "commands", "menu", "?"].includes(bare) || lower === "?") return { kind: "help" };
  if (["pause", "pause alerts", "mute"].includes(bare)) return { kind: "pause" };
  if (["resume", "unpause", "resume alerts", "unmute"].includes(bare)) return { kind: "resume" };
  const first = bare.split(/\s+/)[0] ?? "";
  if (bare.split(/\s+/).length <= 3 && YES.includes(first)) return { kind: "needs_code", decision: "approve" };
  if (bare.split(/\s+/).length <= 3 && NO.includes(first)) return { kind: "needs_code", decision: "reject" };
  return { kind: "unknown" };
}
