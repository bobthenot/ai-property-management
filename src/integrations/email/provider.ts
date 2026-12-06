/**
 * Outbound email, used to send jobs to maintenance people who prefer email.
 * Same gates as SMS: nothing leaves unless live sends are on and the address
 * is on the allowlist (EMAIL_LIVE_SENDS, EMAIL_ALLOWED_ADDRESSES).
 */

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
}

export type EmailOutcome = { sent: true; providerMessageId: string } | { sent: false; reason: string };

export interface EmailProvider {
  readonly name: string;
  send(from: string, msg: EmailMessage): Promise<{ providerMessageId: string }>;
}

export interface EmailSenderOptions {
  from: string;
  liveSends: boolean;
  allowedAddresses: string[];
}

export class EmailSender {
  constructor(
    private readonly provider: EmailProvider,
    private readonly opts: EmailSenderOptions,
  ) {}

  get providerName(): string {
    return this.provider.name;
  }

  async send(msg: EmailMessage): Promise<EmailOutcome> {
    const to = msg.to.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return { sent: false, reason: "invalid address" };
    if (!this.opts.liveSends) return { sent: false, reason: "live email sends are off (EMAIL_LIVE_SENDS)" };
    if (!this.opts.allowedAddresses.map((a) => a.trim().toLowerCase()).includes(to)) {
      return { sent: false, reason: "address is not on EMAIL_ALLOWED_ADDRESSES" };
    }
    try {
      const r = await this.provider.send(this.opts.from, { ...msg, to });
      return { sent: true, providerMessageId: r.providerMessageId };
    } catch (err) {
      return { sent: false, reason: err instanceof Error ? err.message.slice(0, 200) : "send failed" };
    }
  }
}

/** Records emails instead of sending them (tests, dry runs). */
export class FakeEmailProvider implements EmailProvider {
  readonly name = "fake";
  readonly sent: (EmailMessage & { from: string })[] = [];
  async send(from: string, msg: EmailMessage): Promise<{ providerMessageId: string }> {
    this.sent.push({ ...msg, from });
    return { providerMessageId: `fake-email-${this.sent.length}` };
  }
}
