import { randomBytes } from "node:crypto";

import { NO_OWNER_NOTIFIER, type OwnerNotifier } from "../owner-notifier.js";
import { tokenHash, type ConsentFormView, type ConsentRequestRow, type PaperworkStore, type SignRefusal, type TemplateRef } from "./store.js";
import { REQUEST_LABEL, type RequestType } from "./types.js";

/**
 * Tenant paperwork, agent side. Every step that reaches the tenant waits for
 * the owner (founder decision, 8 December 2026):
 *
 *   tenant says yes -> request recorded, owner told
 *   form published  -> the text with the form link is PROPOSED (owner approves it in the inbox)
 *   tenant signs    -> owner told; they approve or decline in the app
 *
 * The agent never tells the tenant they're approved.
 */

export interface PaperworkDeskOptions {
  store: PaperworkStore;
  owner?: OwnerNotifier;
  /** Where the runtime serves /f/<token> (PUBLIC_BASE_URL). Without it no form link is proposed. */
  baseUrl?: string;
  log?: (...parts: unknown[]) => void;
}

export interface RequestOutcome {
  requestId: string;
  existing: boolean;
  /** A form is published for this type: its link is waiting for the owner's approval. */
  formProposed: boolean;
}

export class PaperworkDesk {
  constructor(private readonly opts: PaperworkDeskOptions) {}

  async request(contact: string, requestType: RequestType, summary: string, language: "en" | "es", conversationId?: string): Promise<RequestOutcome> {
    const r = await this.opts.store.request({ contact, requestType, summary, language, ...(conversationId ? { conversationId } : {}) });
    if (r.existing) return { requestId: r.request.id, existing: true, formProposed: false };
    const label = REQUEST_LABEL[requestType].en;
    const formProposed = r.template ? await this.proposeForm(r.request, r.template) : false;
    const next = formProposed
      ? `The ${r.template!.title} is ready to go: approve the text in your inbox to send it.`
      : "Approve or decline it in the app, or publish a form for it under Paperwork and I'll prepare it.";
    await (this.opts.owner ?? NO_OWNER_NOTIFIER)
      .notify({ kind: "consent_request", caseId: r.request.id, text: `Tenant ${contact} is asking about a ${label}: "${summary.slice(0, 160)}". ${next}` })
      .catch((err: unknown) => this.opts.log?.("owner alert failed:", err));
    return { requestId: r.request.id, existing: false, formProposed };
  }

  /** Proposes form links for requests that were waiting for the owner to publish one. Run on the runtime's timer. */
  async tick(): Promise<number> {
    let n = 0;
    for (const { request, template } of await this.opts.store.needingForm()) {
      if (await this.proposeForm(request, template)) n++;
    }
    return n;
  }

  async view(token: string): Promise<ConsentFormView | null> {
    return this.opts.store.form(tokenHash(token));
  }

  async sign(token: string, input: { name: string; answers: Record<string, string>; agreementSha256: string; agree: boolean; ip?: string; userAgent?: string }): Promise<SignRefusal | null> {
    if (!input.agree) return "invalid";
    const hash = tokenHash(token);
    const refused = await this.opts.store.sign(hash, input);
    if (refused) return refused;
    const v = await this.opts.store.form(hash);
    if (v) {
      await (this.opts.owner ?? NO_OWNER_NOTIFIER)
        .notify({ kind: "consent_signed", caseId: v.requestId, text: `${input.name.trim()} signed the ${v.title}. Approve or decline it in the app.` })
        .catch((err: unknown) => this.opts.log?.("owner alert failed:", err));
    }
    return null;
  }

  private async proposeForm(request: ConsentRequestRow, template: TemplateRef): Promise<boolean> {
    if (!this.opts.baseUrl) {
      this.opts.log?.("no PUBLIC_BASE_URL: form link not prepared for request", request.id.slice(0, 6));
      return false;
    }
    const token = randomBytes(24).toString("base64url");
    const link = `${this.opts.baseUrl.replace(/\/$/, "")}/f/${token}`;
    const text =
      request.language === "es"
        ? `Aquí tienes el formulario del propietario (${template.title}): ${link} Son un par de minutos. Cuando lo firmes, se lo paso.`
        : `Here's the ${template.title} from the landlord: ${link} It takes a couple of minutes. Once you sign, I'll pass it to them.`;
    try {
      await this.opts.store.proposeForm(
        request.id,
        tokenHash(token),
        { channel: "sms", to: request.tenant_contact, text, consentRequestId: request.id },
        `Send the ${template.title} to ${request.tenant_contact} (asked: "${request.summary.slice(0, 120)}")`,
      );
      return true;
    } catch (err) {
      this.opts.log?.("form not proposed:", err);
      return false;
    }
  }
}

/** The tenant's reply right after they say yes. Never says approved. */
export function requestedReply(requestType: RequestType, language: "en" | "es", outcome: RequestOutcome): string {
  const label = REQUEST_LABEL[requestType][language];
  if (language === "es") {
    if (outcome.existing) return `Ya tengo tu solicitud de ${label} con el propietario. Te aviso en cuanto responda.`;
    return outcome.formProposed
      ? `Hecho, se lo he pedido al propietario. Te mandaré un formulario corto para firmar en cuanto dé el visto bueno.`
      : `Hecho, se lo he pedido al propietario. Te aviso en cuanto responda.`;
  }
  if (outcome.existing) return `I've already got your ${label} request with the landlord. I'll let you know as soon as they reply.`;
  return outcome.formProposed
    ? "Done, I've asked the landlord. I'll send you a short form to sign once they give it the OK."
    : "Done, I've asked the landlord. I'll let you know as soon as they reply.";
}
