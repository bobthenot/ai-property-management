import type { ProviderSendRequest, ProviderSendResult, SmsProvider } from "../provider.js";

/** Sends SMS and MMS through the Telnyx Messaging API (v2). */
export class TelnyxSmsProvider implements SmsProvider {
  readonly name = "telnyx";
  readonly live = true;

  constructor(
    private readonly opts: {
      apiKey: string;
      messagingProfileId?: string;
      baseUrl?: string;
      fetchImpl?: typeof fetch;
      /** Gives up waiting after this long (audit M12); the adapter retries with the same key. */
      timeoutMs?: number;
    },
  ) {}

  async send(req: ProviderSendRequest): Promise<ProviderSendResult> {
    const body: Record<string, unknown> = { from: req.from, to: req.to, text: req.text };
    if (req.media?.length) body.media_urls = req.media.map((m) => m.url);
    if (this.opts.messagingProfileId) body.messaging_profile_id = this.opts.messagingProfileId;

    const f = this.opts.fetchImpl ?? fetch;
    const res = await f(`${this.opts.baseUrl ?? "https://api.telnyx.com"}/v2/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.opts.apiKey}`,
        "Content-Type": "application/json",
        // The same key on every try, so a retry after a lost answer is not a second text.
        "Idempotency-Key": req.idempotencyKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000),
    });
    const json = (await res.json().catch(() => ({}))) as {
      data?: { id?: string; parts?: number };
      errors?: { code?: string; title?: string; detail?: string }[];
    };
    if (!res.ok || !json.data?.id) {
      const e = json.errors?.[0];
      throw new TelnyxSendError(res.status, e?.code, e?.detail ?? e?.title ?? res.statusText);
    }
    return {
      providerMessageId: json.data.id,
      ...(json.data.parts ? { segments: json.data.parts } : {}),
    };
  }
}

export class TelnyxSendError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly code: string | undefined,
    detail: string,
  ) {
    super(`Telnyx send failed (${httpStatus}${code ? ` ${code}` : ""}): ${detail}`);
  }
}
