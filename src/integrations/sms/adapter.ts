import { randomUUID } from "node:crypto";
import type { InboundMessage, OutboundMessage, SendPurpose } from "../channels/types.js";
import { canSendSms, consentFromInbound, currentStatus } from "./consent.js";
import { SENSITIVE_DATA_REPLY, checkLinks, toPlainSms } from "./format.js";
import { classifyKeyword } from "./keywords.js";
import type { ProviderEvent, SmsProvider } from "./provider.js";
import { splitForSms } from "./segments.js";
import type { SmsStore } from "./store.js";

const SEND_TRIES = 3;
const SEND_BACKOFF_MS = [500, 2000];

/**
 * Worth another try with the same idempotency key: no answer (network error
 * or timeout), rate limited (429) or a server error (5xx). A 4xx refusal is
 * final.
 */
export function isRetryableSendError(err: unknown): boolean {
  const status = (err as { httpStatus?: unknown }).httpStatus;
  if (typeof status === "number") return status === 429 || status >= 500;
  return true;
}

export interface SmsAdapterConfig {
  /** Name shown in HELP and opt-out replies, for example the landlord's name. */
  senderName: string;
  /** How to reach a person, shown in HELP replies. */
  helpContact: string;
  /**
   * Live sends are off by default (ADR-0008: building is not sending). When
   * on, `allowedRecipients` must list every number that may receive a text.
   */
  liveSendsEnabled: boolean;
  allowedRecipients: readonly string[];
  maxSegmentsPerPart?: number;
  /** Waits between send retries (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
}

export type InboundOutcome =
  | { action: "duplicate" }
  | { action: "keyword"; keyword: "stop" | "start" | "help" }
  /** Hand to the inbound pipeline (safety screen first). */
  | { action: "pipeline"; message: InboundMessage; possibleOptOut: boolean }
  /** Tenant is opted out and texted again: store it, show the landlord, don't reply by SMS. */
  | { action: "opted_out_message"; message: InboundMessage };

export type SendOutcome =
  | { sent: true; providerMessageIds: string[]; parts: number }
  | { sent: false; reason: string };

export class SmsAdapter {
  constructor(
    private readonly provider: SmsProvider,
    private readonly store: SmsStore,
    private readonly config: SmsAdapterConfig,
  ) {
    if (provider.live && config.liveSendsEnabled && config.allowedRecipients.length === 0) {
      throw new Error("Live SMS needs at least one allowed recipient");
    }
  }

  /** Handle a verified, parsed provider webhook. */
  async handleEvent(event: ProviderEvent): Promise<InboundOutcome | null> {
    if (event.type === "status") {
      await this.store.saveDelivery(event.update);
      if (event.update.status === "failed") {
        await this.store.flagForReview(
          "",
          `delivery failed${event.update.errorCode ? ` (${event.update.errorCode})` : ""}: fall back to email`,
          event.update.providerMessageId,
        );
      }
      return null;
    }
    if (event.type === "ignored") return null;
    return this.handleInbound(event.message, event.raw);
  }

  async handleInbound(msg: InboundMessage, raw: unknown): Promise<InboundOutcome> {
    if (!(await this.store.markInboundSeen(msg.providerMessageId))) return { action: "duplicate" };
    await this.store.saveInbound(msg, raw);

    const status = currentStatus(await this.store.consentHistory(msg.from));
    const kw = classifyKeyword(msg.body);
    const exact = kw && kw.exact ? kw.kind : null;

    const consentEvent = consentFromInbound(status, exact, msg.from, msg.providerMessageId, msg.receivedAt);
    if (consentEvent) await this.store.appendConsent(consentEvent);

    if (msg.redacted.length > 0 && exact === null) {
      await this.send({ to: msg.from, from: msg.to, body: SENSITIVE_DATA_REPLY, purpose: "reply" });
    }

    if (exact === "stop") {
      if (consentEvent) {
        await this.send({
          to: msg.from,
          from: msg.to,
          body: `${this.config.senderName}: you won't get any more texts from this number. Reply START to turn texts back on.`,
          purpose: "keyword_confirmation",
        });
      }
      return { action: "keyword", keyword: "stop" };
    }
    if (exact === "start") {
      await this.send({
        to: msg.from,
        from: msg.to,
        body: `${this.config.senderName}: texts are back on. Reply STOP to opt out, HELP for help.`,
        purpose: "keyword_confirmation",
      });
      return { action: "keyword", keyword: "start" };
    }
    if (exact === "help") {
      await this.send({ to: msg.from, from: msg.to, body: this.helpText(), purpose: "keyword_confirmation" });
      return { action: "keyword", keyword: "help" };
    }

    if (status === "opted_out") {
      await this.store.flagForReview(msg.from, "opted-out tenant texted again; reply by email", msg.providerMessageId);
      return { action: "opted_out_message", message: msg };
    }

    const possibleOptOut = kw?.kind === "possible_opt_out";
    if (possibleOptOut) {
      await this.store.flagForReview(msg.from, "possible opt-out in free text", msg.providerMessageId);
    }
    return { action: "pipeline", message: msg, possibleOptOut };
  }

  helpText(): string {
    return `${this.config.senderName}: an AI assistant answers this number for your landlord. To reach a person: ${this.config.helpContact}. Reply STOP to opt out. Msg & data rates may apply.`;
  }

  /** Format, check consent and limits, split, and send. */
  async send(req: {
    to: string;
    from: string;
    body: string;
    purpose: SendPurpose;
    id?: string;
  }): Promise<SendOutcome> {
    const msg: OutboundMessage = {
      channel: "sms",
      id: req.id ?? randomUUID(),
      to: req.to,
      from: req.from,
      body: toPlainSms(req.body),
      purpose: req.purpose,
    };

    const refuse = async (reason: string): Promise<SendOutcome> => {
      await this.store.saveOutbound(msg, [{ text: msg.body, providerMessageId: null, error: reason }]);
      return { sent: false, reason };
    };

    if (this.provider.live) {
      if (!this.config.liveSendsEnabled) return refuse("live sends are disabled");
      if (!this.config.allowedRecipients.includes(msg.to)) return refuse("recipient not on the allowed list");
    }

    const consent = canSendSms(currentStatus(await this.store.consentHistory(msg.to)), msg.purpose);
    if (!consent.allowed) return refuse(consent.reason);

    const links = checkLinks(msg.body);
    if (!links.ok) return refuse(links.problems.join("; "));

    const parts = splitForSms(msg.body, this.config.maxSegmentsPerPart ?? 3);
    const results: { text: string; providerMessageId: string | null; error?: string }[] = [];
    for (const [i, text] of parts.entries()) {
      try {
        // Audit M12: one key per part for every try, so the provider can drop
        // a duplicate; retry only errors that may not have been accepted, with
        // backoff; anything else goes to a person (plan step S9).
        const key = `${msg.id}:${i}`;
        const sleep = this.config.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
        let r: Awaited<ReturnType<SmsProvider["send"]>> | undefined;
        for (let n = 1; ; n++) {
          try {
            r = await this.provider.send({ from: msg.from, to: msg.to, text, idempotencyKey: key });
            break;
          } catch (err) {
            if (n >= SEND_TRIES || !isRetryableSendError(err)) throw err;
            await sleep(SEND_BACKOFF_MS[n - 1] ?? 4000);
          }
        }
        results.push({ text, providerMessageId: r.providerMessageId });
      } catch (err) {
        results.push({ text, providerMessageId: null, error: (err as Error).message });
        await this.store.saveOutbound(msg, results);
        await this.store.flagForReview(msg.to, `send failed: ${(err as Error).message}`);
        return { sent: false, reason: (err as Error).message };
      }
    }
    await this.store.saveOutbound(msg, results);
    return {
      sent: true,
      providerMessageIds: results.map((r) => r.providerMessageId!).filter(Boolean),
      parts: parts.length,
    };
  }
}
