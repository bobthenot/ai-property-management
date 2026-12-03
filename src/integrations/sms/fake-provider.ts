import type { ProviderSendRequest, ProviderSendResult, SmsProvider } from "./provider.js";

/** In-memory provider for tests and local runs. Sends nothing to real phones. */
export class FakeSmsProvider implements SmsProvider {
  readonly name = "fake";
  readonly live = false;
  readonly sent: (ProviderSendRequest & { providerMessageId: string })[] = [];
  private seq = 0;
  /** Set to make the next send throw, for failure tests. */
  failNext: Error | null = null;

  async send(req: ProviderSendRequest): Promise<ProviderSendResult> {
    if (this.failNext) {
      const err = this.failNext;
      this.failNext = null;
      throw err;
    }
    const providerMessageId = `fake-${++this.seq}`;
    this.sent.push({ ...req, providerMessageId });
    return { providerMessageId };
  }
}
