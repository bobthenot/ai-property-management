import type { EmailMessage, EmailProvider } from "./provider.js";

/**
 * Resend (https://resend.com) over its HTTP API. Chosen as a placeholder:
 * swap for Postmark, SES or another provider behind EmailProvider. The
 * sending domain must be verified in Resend first.
 */
export class ResendEmailProvider implements EmailProvider {
  readonly name = "resend";
  constructor(private readonly opts: { apiKey: string; fetchImpl?: typeof fetch; baseUrl?: string }) {}

  async send(from: string, msg: EmailMessage): Promise<{ providerMessageId: string }> {
    const f = this.opts.fetchImpl ?? fetch;
    const res = await f(`${this.opts.baseUrl ?? "https://api.resend.com"}/emails`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.opts.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [msg.to],
        subject: msg.subject,
        text: msg.text,
        ...(msg.html ? { html: msg.html } : {}),
        ...(msg.replyTo ? { reply_to: msg.replyTo } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !body.id) throw new Error(`resend: HTTP ${res.status}${body.message ? ` ${body.message}` : ""}`);
    return { providerMessageId: body.id };
  }
}
