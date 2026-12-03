/**
 * Kept for existing imports. The safety sub-agent lives in ./safety/.
 */
import { safetyReply } from "./safety/replies.js";

export { hazardSignals, looksLikeHazard } from "./safety/screen.js";
export { emergencyNumberFor } from "./safety/numbers.js";

/** The generic danger reply. Prefer safetyReply(kind, numbers). */
export function safetyScript(emergencyNumber: string): string {
  return safetyReply("other_danger", { emergency: emergencyNumber, crisis: null });
}
