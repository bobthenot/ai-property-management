/**
 * Owner alerts: how an agent tells the owner (or their property manager) that
 * a person is needed. Target customers are solo landlords, so there is no
 * staff queue; the owner is the approver and gets a text, with an optional
 * backup contact.
 *
 * An alert is a real message to a real phone. It goes through the same gates
 * as every other text: live sends must be on, and the number must be on
 * SMS_ALLOWED_NUMBERS. If the owner's number is not on the allowlist, nothing
 * is sent and the caller is told so; callers must not tell a tenant the owner
 * was told unless notify() returned sent: true.
 */

export const OWNER_ALERT_KINDS = [
  /** A new legal or accommodation case. */
  "legal_new",
  /** The tenant wrote again on an open legal case. */
  "legal_follow_up",
  /** An open legal case still has no response from the owner. */
  "legal_reminder",
  /** Sent to the backup contact when the owner has not responded. */
  "legal_backup",
] as const;
export type OwnerAlertKind = (typeof OWNER_ALERT_KINDS)[number] | (string & {});

export interface OwnerAlert {
  kind: OwnerAlertKind;
  /** The case or incident this alert is about. */
  caseId: string;
  /** Plain text, ready to send. */
  text: string;
  /** "backup" sends to the backup contact instead of the owner. */
  recipient?: "owner" | "backup";
}

export type NotifyOutcome = { sent: true } | { sent: false; reason: string };

export interface OwnerNotifier {
  notify(alert: OwnerAlert): Promise<NotifyOutcome>;
}

/** Sends a text; for the test line this is SmsAdapter.send with purpose "landlord". */
export type SendText = (to: string, body: string) => Promise<{ sent: boolean; reason?: string }>;

export interface SmsOwnerNotifierOptions {
  ownerPhone?: string;
  backupPhone?: string;
  /** SMS_ALLOWED_NUMBERS. Alerts only go to numbers on it. */
  allowedNumbers: string[];
  /** SMS_LIVE_SENDS. */
  liveSends: boolean;
  send: SendText;
}

export class SmsOwnerNotifier implements OwnerNotifier {
  constructor(private readonly opts: SmsOwnerNotifierOptions) {}

  async notify(alert: OwnerAlert): Promise<NotifyOutcome> {
    const to = alert.recipient === "backup" ? this.opts.backupPhone : this.opts.ownerPhone;
    const who = alert.recipient === "backup" ? "backup contact" : "owner";
    if (!to) return { sent: false, reason: `no ${who} phone configured` };
    if (!this.opts.liveSends) return { sent: false, reason: "live sends are disabled" };
    if (!this.opts.allowedNumbers.includes(to)) return { sent: false, reason: `${who} phone is not on the allowed list` };
    try {
      const r = await this.opts.send(to, alert.text);
      return r.sent ? { sent: true } : { sent: false, reason: r.reason ?? "not sent" };
    } catch (err) {
      return { sent: false, reason: err instanceof Error ? err.message : "send failed" };
    }
  }
}

/** Records alerts instead of sending them (tests, the terminal playground). */
export class RecordingOwnerNotifier implements OwnerNotifier {
  readonly alerts: OwnerAlert[] = [];
  constructor(private readonly outcome: NotifyOutcome = { sent: true }) {}
  async notify(alert: OwnerAlert): Promise<NotifyOutcome> {
    this.alerts.push(alert);
    return this.outcome;
  }
}

/** No owner contact configured: every alert reports not sent. */
export const NO_OWNER_NOTIFIER: OwnerNotifier = {
  notify: async () => ({ sent: false, reason: "no owner contact configured" }),
};
