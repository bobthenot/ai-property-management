"use client";

import { useState, type FormEvent } from "react";

import {
  CONTACT_CATEGORIES,
  CONTACT_URGENCIES,
  type ContactCategory,
  type ContactUrgency,
  type MaintenanceContactV1,
} from "@/integrations/contracts/maintenance-contacts";
import {
  draftFromContact,
  draftProblems,
  draftWarnings,
  emptyDraft,
  formatPhone,
  guessTrades,
  mergeIntoExisting,
  parseVendorText,
  priorityAllocator,
  TEMPLATE_CSV,
  toContactInput,
  TRADE_LABEL,
  TRADES,
  URGENCY_LABEL,
  urgenciesFor,
  type ParsedVendors,
  type VendorDraft,
} from "@/modules/vendors";
import { apiRequest, errorMessage } from "@/ui/api-client";
import { Field } from "@/ui/field";
import { Badge, Card, EmptyState, Notice } from "@/ui/primitives";

/**
 * Maintenance vendor setup for a solo owner: type one in (name, mobile, what
 * they do; everything else has a sensible default), or upload the list they
 * already have (spreadsheet, CSV, phone contact cards, or pasted cells), check
 * it, and save. Saved vendors are what the maintenance agent contacts.
 *
 * saveUrl null = local review: saves stay in the page.
 */
export interface VendorSetupProps {
  saveUrl: string | null;
  initial: MaintenanceContactV1[];
  properties: { id: string; label: string }[];
  countryCode: string;
  editable: boolean;
}

type Mode = { kind: "idle" } | { kind: "add" } | { kind: "edit"; contactId: string } | { kind: "upload" };

export function VendorSetup({ saveUrl, initial, properties, countryCode, editable }: VendorSetupProps) {
  const [contacts, setContacts] = useState(initial);
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const [flash, setFlash] = useState<string | null>(null);

  async function save(drafts: VendorDraft[]): Promise<{ ok: true } | { ok: false; message: string; row?: number }> {
    const next = priorityAllocator(contacts);
    const items = drafts.map((d) => toContactInput(d, countryCode, next));
    if (!saveUrl) {
      setContacts((prev) => applyLocally(prev, items));
      return { ok: true };
    }
    const r = await apiRequest<{ contacts: MaintenanceContactV1[] }>(saveUrl, { method: "POST", body: { contacts: items } });
    if (!r.ok) {
      const row = typeof r.details.row === "number" ? r.details.row : undefined;
      return { ok: false, message: errorMessage(r.code, r.correlationId), row };
    }
    setContacts((prev) => {
      const byId = new Map(prev.map((c) => [c.contactId, c]));
      for (const c of r.data.contacts) byId.set(c.contactId, c);
      return [...byId.values()].filter((c) => c.status !== "archived").sort((a, b) => a.name.localeCompare(b.name));
    });
    return { ok: true };
  }

  const done = (message: string) => {
    setMode({ kind: "idle" });
    setFlash(message);
  };
  const editing = mode.kind === "edit" ? contacts.find((c) => c.contactId === mode.contactId) : undefined;

  return (
    <div className="stack">
      {flash && (
        <Notice tone="success" role="status">
          {flash}
        </Notice>
      )}
      {editable && mode.kind === "idle" && (
        <div className="choice-cards">
          <button type="button" className="choice-card" onClick={() => { setFlash(null); setMode({ kind: "add" }); }}>
            <strong>Add a vendor</strong>
            <span>Name, mobile and what they do. Takes about 30 seconds.</span>
          </button>
          <button type="button" className="choice-card" onClick={() => { setFlash(null); setMode({ kind: "upload" }); }}>
            <strong>Upload your contacts</strong>
            <span>A spreadsheet, contact cards from your phone, or a pasted list. You check them before anything is saved.</span>
          </button>
        </div>
      )}
      {mode.kind === "add" && (
        <Card title="Add a vendor">
          <VendorForm
            initial={emptyDraft()}
            properties={properties}
            countryCode={countryCode}
            existing={contacts}
            onCancel={() => setMode({ kind: "idle" })}
            onSave={async (d) => {
              const r = await save([d]);
              if (r.ok) done(`${d.name.trim()} is saved. The assistant will contact them for ${tradeList(d.trades)} jobs.`);
              return r;
            }}
          />
        </Card>
      )}
      {mode.kind === "edit" && editing && (
        <Card title={`Edit ${editing.name}`}>
          <VendorForm
            initial={draftFromContact(editing)}
            properties={properties}
            countryCode={countryCode}
            existing={contacts}
            onCancel={() => setMode({ kind: "idle" })}
            onSave={async (d) => {
              const r = await save([d]);
              if (r.ok) done(`${d.name.trim()} is updated.`);
              return r;
            }}
          />
        </Card>
      )}
      {mode.kind === "upload" && (
        <Card title="Upload your contacts">
          <VendorUpload
            countryCode={countryCode}
            existing={contacts}
            onCancel={() => setMode({ kind: "idle" })}
            onSave={async (drafts) => {
              const r = await save(drafts);
              if (r.ok) done(`${drafts.length} vendor${drafts.length === 1 ? "" : "s"} saved.`);
              return r;
            }}
          />
        </Card>
      )}
      <Coverage contacts={contacts} />
      <Card title={`Your vendors (${contacts.length})`}>
        {contacts.length === 0 ? (
          <EmptyState title="No vendors yet">
            <p>Add the plumber, electrician or handyman you already use. When a tenant reports a repair, the assistant contacts the right one for you.</p>
          </EmptyState>
        ) : (
          <ul className="vendor-list">
            {contacts.map((c) => (
              <VendorRow
                key={c.contactId}
                contact={c}
                properties={properties}
                editable={editable && mode.kind === "idle"}
                onEdit={() => { setFlash(null); setMode({ kind: "edit", contactId: c.contactId }); }}
                onStatus={async (status) => {
                  const d = { ...draftFromContact(c), status };
                  const r = await save([d]);
                  setFlash(r.ok ? (status === "archived" ? `${c.name} is removed.` : status === "paused" ? `${c.name} is paused: no jobs go to them until you resume.` : `${c.name} is back on.`) : r.message);
                }}
              />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function tradeList(trades: ContactCategory[]): string {
  const names = trades.map((t) => TRADE_LABEL[t].toLowerCase());
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Local review only: mirror what the database does with a save. */
function applyLocally(prev: MaintenanceContactV1[], items: ReturnType<typeof toContactInput>[]): MaintenanceContactV1[] {
  const out = [...prev];
  for (const item of items) {
    const at = out.findIndex((c) => (item.contactId ? c.contactId === item.contactId : c.name.toLowerCase() === item.name.toLowerCase()));
    const prior = at >= 0 ? out[at] : undefined;
    const saved: MaintenanceContactV1 = {
      contactId: prior?.contactId ?? crypto.randomUUID(),
      partyId: prior?.partyId ?? crypto.randomUUID(),
      name: item.name,
      kind: item.kind ?? "organization",
      status: item.status ?? "active",
      version: (prior?.version ?? 0) + 1,
      allProperties: item.allProperties ?? false,
      notes: item.notes ?? null,
      methods: (item.methods ?? []).map((m, i) => ({ method: m.method, address: m.address, rank: i + 1, availability: m.availability ?? "any_time", label: m.label ?? null })),
      services: (item.services ?? []).map((s) => ({ category: s.category, urgencies: s.urgencies ?? [...CONTACT_URGENCIES], priority: s.priority ?? 1, notes: null })),
      propertyIds: item.propertyIds ?? [],
    };
    if (at >= 0) out[at] = saved;
    else out.push(saved);
  }
  return out.filter((c) => c.status !== "archived").sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Who covers what
// ---------------------------------------------------------------------------

function Coverage({ contacts }: { contacts: MaintenanceContactV1[] }) {
  const active = contacts.filter((c) => c.status === "active");
  const cells = TRADES.filter((t) => t.category !== "other").map((t) => {
    const covering = active
      .flatMap((c) => c.services.filter((s) => s.category === t.category).map((s) => ({ name: c.name, priority: s.priority, urgencies: s.urgencies })))
      .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
    return { ...t, first: covering[0]?.name, backups: covering.length - 1, emergency: covering.some((c) => c.urgencies.includes("emergency")) };
  });
  const gaps = cells.filter((c) => !c.first).length;
  return (
    <Card title="Who gets each kind of job" subtle>
      <ul className="coverage">
        {cells.map((c) => (
          <li key={c.category} className={c.first ? "covered" : "gap"}>
            <strong>{c.label}</strong>
            {c.first ? (
              <span>
                {c.first}
                {c.backups > 0 && <span className="muted"> + {c.backups} backup{c.backups === 1 ? "" : "s"}</span>}
                {!c.emergency && <span className="muted"> · no emergencies</span>}
              </span>
            ) : (
              <span className="muted">Nobody yet: these jobs come to you</span>
            )}
          </li>
        ))}
      </ul>
      {gaps > 0 && <p className="hint">Jobs with nobody on file are sent to you to decide, so nothing is missed.</p>}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// One vendor in the list
// ---------------------------------------------------------------------------

function VendorRow({
  contact: c,
  properties,
  editable,
  onEdit,
  onStatus,
}: {
  contact: MaintenanceContactV1;
  properties: { id: string; label: string }[];
  editable: boolean;
  onEdit: () => void;
  onStatus: (status: "active" | "paused" | "archived") => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const sms = c.methods.find((m) => m.method === "sms");
  const email = c.methods.find((m) => m.method === "email");
  const office = c.methods.find((m) => m.method === "phone_call" && m.address !== sms?.address);
  const where = c.allProperties
    ? "All your properties"
    : c.propertyIds.map((id) => properties.find((p) => p.id === id)?.label ?? "a property").join(", ") || "No property yet";
  const run = async (status: "active" | "paused" | "archived") => {
    setBusy(true);
    await onStatus(status);
    setBusy(false);
    setConfirmRemove(false);
  };
  return (
    <li className="vendor">
      <div className="vendor-main">
        <div className="row">
          <strong>{c.name}</strong>
          {c.status === "paused" && <Badge tone="warning">Paused</Badge>}
        </div>
        <div className="row">
          {[...c.services]
            .sort((a, b) => CONTACT_CATEGORIES.indexOf(a.category) - CONTACT_CATEGORIES.indexOf(b.category))
            .map((s) => (
              <Badge key={s.category} tone={s.priority === 1 ? "accent" : "neutral"} title={s.urgencies.map((u) => URGENCY_LABEL[u]).join(", ")}>
                {TRADE_LABEL[s.category]}
                {s.priority > 1 ? " (backup)" : ""}
                {s.urgencies.includes("emergency") ? " · 24/7" : ""}
              </Badge>
            ))}
        </div>
        <span className="muted">
          {[sms && `Text ${formatPhone(sms.address)}`, email && email.address, office && `Office ${formatPhone(office.address)}`].filter(Boolean).join(" · ") || "No way to reach them"}
          {c.methods.length > 0 && c.methods.every((m) => m.availability === "business_hours") ? " · business hours only" : ""}
        </span>
        <span className="faint">{where}</span>
      </div>
      {editable && (
        <div className="row">
          <button type="button" className="btn btn-secondary btn-small" onClick={onEdit} disabled={busy}>
            Edit
          </button>
          <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void run(c.status === "paused" ? "active" : "paused")}>
            {c.status === "paused" ? "Resume" : "Pause"}
          </button>
          {confirmRemove ? (
            <>
              <button type="button" className="btn btn-danger btn-small" disabled={busy} onClick={() => void run("archived")}>
                Remove {c.name}
              </button>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => setConfirmRemove(false)}>
                Keep
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => setConfirmRemove(true)}>
              Remove
            </button>
          )}
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Trade chips
// ---------------------------------------------------------------------------

function TradePicker({ value, onChange, compact }: { value: ContactCategory[]; onChange: (v: ContactCategory[]) => void; compact?: boolean }) {
  return (
    <div className="chips" role="group" aria-label="What they do">
      {TRADES.map((t) => {
        const on = value.includes(t.category);
        return (
          <label key={t.category} className={on ? "chip chip-on" : "chip"} title={t.example}>
            <input
              type="checkbox"
              className="visually-hidden"
              checked={on}
              onChange={() => onChange(on ? value.filter((v) => v !== t.category) : CONTACT_CATEGORIES.filter((c) => c === t.category || value.includes(c)))}
            />
            {t.label}
            {!compact && <span className="chip-hint">{t.example}</span>}
          </label>
        );
      })}
    </div>
  );
}

function takesEmergencies(d: VendorDraft): boolean {
  return d.trades.length > 0 && d.trades.some((t) => urgenciesFor(d, t).includes("emergency"));
}

function setEmergencies(d: VendorDraft, yes: boolean): VendorDraft {
  const urgencies = { ...d.urgencies };
  for (const t of d.trades) {
    const now = urgenciesFor(d, t).filter((u) => u !== "emergency");
    urgencies[t] = (yes ? [...now, "emergency"] : now.length ? now : ["routine"]) as ContactUrgency[];
  }
  return { ...d, urgencies };
}

// ---------------------------------------------------------------------------
// Add / edit one vendor
// ---------------------------------------------------------------------------

type SaveResult = { ok: true } | { ok: false; message: string; row?: number };

function VendorForm({
  initial,
  properties,
  countryCode,
  existing,
  onSave,
  onCancel,
}: {
  initial: VendorDraft;
  properties: { id: string; label: string }[];
  countryCode: string;
  existing: MaintenanceContactV1[];
  onSave: (d: VendorDraft) => Promise<SaveResult>;
  onCancel: () => void;
}) {
  const [d, setD] = useState(initial);
  const [tradesTouched, setTradesTouched] = useState(initial.trades.length > 0);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problems = draftProblems(d, countryCode);
  const err = (f: string) => (showErrors ? problems.find((p) => p.field === f)?.message : undefined);
  const sameName = !d.contactId && d.name.trim() ? existing.find((c) => c.name.toLowerCase() === d.name.trim().toLowerCase()) : undefined;
  const set = (patch: Partial<VendorDraft>) => setD((prev) => ({ ...prev, ...patch }));
  const emergencies = takesEmergencies(d);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShowErrors(true);
    if (problems.length) return;
    setBusy(true);
    setError(null);
    const r = await onSave(sameName ? mergeIntoExisting(draftFromContact(sameName), d) : d);
    setBusy(false);
    if (!r.ok) setError(r.message);
  }

  return (
    <form className="stack vendor-form" onSubmit={(e) => void submit(e)} noValidate>
      <div className="form-grid">
        <Field label="Name" hint="A company or a person, as you'd save them in your phone." error={err("name")}>
          {(p) => (
            <input
              {...p}
              className="input"
              autoComplete="off"
              value={d.name}
              placeholder="e.g. Rapid Plumbing"
              onChange={(e) => {
                const name = e.target.value;
                set(tradesTouched ? { name } : { name, trades: guessTrades(name, d.notes) });
              }}
            />
          )}
        </Field>
        <Field label="Mobile" hint="Jobs are texted here." error={err("mobile") ?? err("contact")}>
          {(p) => <input {...p} className="input" type="tel" inputMode="tel" autoComplete="off" value={d.mobile} placeholder="Their mobile number" onChange={(e) => set({ mobile: e.target.value })} />}
        </Field>
        <Field label="Email (optional)" error={err("email")}>
          {(p) => <input {...p} className="input" type="email" autoComplete="off" value={d.email} onChange={(e) => set({ email: e.target.value })} />}
        </Field>
      </div>
      {sameName && <Notice tone="info">{sameName.name} is already on your list. Saving adds these details to it.</Notice>}

      <fieldset className="stack">
        <legend>What do they do?{!tradesTouched && d.trades.length > 0 ? " (guessed from the name: change it if it's wrong)" : ""}</legend>
        <TradePicker value={d.trades} onChange={(trades) => { setTradesTouched(true); set({ trades }); }} />
        {err("trades") && <span className="error-text">{err("trades")}</span>}
      </fieldset>

      {d.trades.length > 0 && (
        <fieldset className="row">
          <legend>Can they take emergency call-outs (nights and weekends)?</legend>
          <label className="row">
            <input type="radio" name="emergencies" checked={emergencies} onChange={() => setD(setEmergencies(d, true))} /> Yes
          </label>
          <label className="row">
            <input type="radio" name="emergencies" checked={!emergencies} onChange={() => setD(setEmergencies(d, false))} /> No, everyday and urgent jobs only
          </label>
        </fieldset>
      )}

      <details className="more-options">
        <summary>More options</summary>
        <div className="stack">
          <div className="form-grid">
            <Field label="Office or landline (optional)" hint="Kept for you. The assistant only texts or emails." error={err("phone")}>
              {(p) => <input {...p} className="input" type="tel" autoComplete="off" value={d.phone} onChange={(e) => set({ phone: e.target.value })} />}
            </Field>
            <Field label="Person to ask for (optional)">
              {(p) => <input {...p} className="input" autoComplete="off" value={d.contactPerson} onChange={(e) => set({ contactPerson: e.target.value })} />}
            </Field>
            <Field label="When can we contact them?">
              {(p) => (
                <select {...p} className="select" value={d.hours} onChange={(e) => set({ hours: e.target.value as VendorDraft["hours"] })}>
                  <option value="any_time">Any time</option>
                  <option value="business_hours">Business hours only (Mon-Fri, 8am-6pm)</option>
                </select>
              )}
            </Field>
            {d.mobile.trim() && d.email.trim() && (
              <Field label="Send jobs by">
                {(p) => (
                  <select {...p} className="select" value={d.prefers} onChange={(e) => set({ prefers: e.target.value as VendorDraft["prefers"] })}>
                    <option value="sms">Text message</option>
                    <option value="email">Email</option>
                  </select>
                )}
              </Field>
            )}
          </div>

          {properties.length > 1 && (
            <fieldset className="stack">
              <legend>Which properties?</legend>
              <label className="row">
                <input type="radio" name="coverage" checked={d.allProperties} onChange={() => set({ allProperties: true })} /> All my properties
              </label>
              <label className="row">
                <input type="radio" name="coverage" checked={!d.allProperties} onChange={() => set({ allProperties: false })} /> Only some
              </label>
              {!d.allProperties && (
                <div className="chips">
                  {properties.map((p) => {
                    const on = d.propertyIds.includes(p.id);
                    return (
                      <label key={p.id} className={on ? "chip chip-on" : "chip"}>
                        <input type="checkbox" className="visually-hidden" checked={on} onChange={() => set({ propertyIds: on ? d.propertyIds.filter((x) => x !== p.id) : [...d.propertyIds, p.id] })} />
                        {p.label}
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>
          )}

          {d.trades.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <caption className="visually-hidden">Jobs per trade</caption>
                <thead>
                  <tr>
                    <th scope="col">Trade</th>
                    {CONTACT_URGENCIES.map((u) => (
                      <th scope="col" key={u}>{URGENCY_LABEL[u]}</th>
                    ))}
                    <th scope="col">Order</th>
                  </tr>
                </thead>
                <tbody>
                  {d.trades.map((t) => {
                    const us = urgenciesFor(d, t);
                    const others = existing.filter((c) => c.contactId !== d.contactId && c.status !== "archived" && c.services.some((s) => s.category === t));
                    return (
                      <tr key={t}>
                        <td>{TRADE_LABEL[t]}</td>
                        {CONTACT_URGENCIES.map((u) => (
                          <td key={u}>
                            <input
                              type="checkbox"
                              aria-label={`${TRADE_LABEL[t]}: ${URGENCY_LABEL[u]}`}
                              checked={us.includes(u)}
                              onChange={() => {
                                const next = us.includes(u) ? us.filter((x) => x !== u) : CONTACT_URGENCIES.filter((x) => x === u || us.includes(x));
                                if (next.length) set({ urgencies: { ...d.urgencies, [t]: next } });
                              }}
                            />
                          </td>
                        ))}
                        <td>
                          {others.length === 0 ? (
                            <span className="muted">Only one</span>
                          ) : (
                            <select
                              className="select"
                              aria-label={`${TRADE_LABEL[t]}: order`}
                              value={d.priority[t] === 1 ? "first" : "backup"}
                              onChange={(e) => set({ priority: { ...d.priority, [t]: e.target.value === "first" ? 1 : Math.max(2, ...others.flatMap((c) => c.services.filter((s) => s.category === t).map((s) => s.priority + 1))) } })}
                            >
                              <option value="first">First call</option>
                              <option value="backup">Backup</option>
                            </select>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <Field label="Notes (optional)" hint="Anything the assistant should know, e.g. gate code, call-out fee, ask for Sam.">
            {(p) => <textarea {...p} className="textarea" value={d.notes} maxLength={2000} onChange={(e) => set({ notes: e.target.value })} />}
          </Field>
        </div>
      </details>

      {draftWarnings(d).map((w) => (
        <Notice key={w} tone="warning">{w}</Notice>
      ))}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving…" : "Save vendor"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Upload: read, review, save
// ---------------------------------------------------------------------------

interface ReviewRow {
  key: number;
  source: number;
  include: boolean;
  draft: VendorDraft;
  /** Already on file under the same name: the upload adds to it. */
  existing?: MaintenanceContactV1;
  /** Same name earlier in this upload. */
  duplicateOf?: number;
}

const MAX_ROWS = 200;

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE_CSV], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "vendors-template.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function VendorUpload({
  countryCode,
  existing,
  onSave,
  onCancel,
}: {
  countryCode: string;
  existing: MaintenanceContactV1[];
  onSave: (drafts: VendorDraft[]) => Promise<SaveResult>;
  onCancel: () => void;
}) {
  const [pasted, setPasted] = useState("");
  const [parsed, setParsed] = useState<ParsedVendors | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function read(text: string, fileName: string) {
    setError(null);
    const result = parseVendorText(text, fileName);
    if (result.vendors.length === 0) {
      setParsed(null);
      setRows([]);
      return setError("We couldn't find any names, numbers or emails in that. Try a CSV file, contact cards (.vcf), or paste the list.");
    }
    const seen = new Map<string, number>();
    setParsed(result);
    setRows(
      result.vendors.slice(0, MAX_ROWS).map((v, i) => {
        const key = v.draft.name.trim().toLowerCase();
        const duplicateOf = seen.get(key);
        if (duplicateOf === undefined) seen.set(key, i);
        const match = existing.find((c) => c.name.toLowerCase() === key);
        return { key: i, source: v.source, include: duplicateOf === undefined, draft: v.draft, existing: match, duplicateOf };
      }),
    );
  }

  async function choose(f: File | undefined) {
    if (!f) return;
    if (/\.(xlsx|xls|numbers|ods)$/i.test(f.name)) {
      return setError("Save the spreadsheet as CSV first (File, then Save As or Download, then CSV), or select the cells, copy them and paste them in the box below.");
    }
    if (f.size > 2_000_000) return setError("That file is over 2 MB. Export just your vendors, or paste the list.");
    read(new TextDecoder().decode(await f.arrayBuffer()), f.name);
  }

  const update = (key: number, patch: Partial<VendorDraft>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, draft: { ...r.draft, ...patch } } : r)));
  const chosen = rows.filter((r) => r.include);
  const withProblems = chosen.filter((r) => draftProblems(r.draft, countryCode).length > 0);

  async function save() {
    setBusy(true);
    setError(null);
    const drafts = chosen.map((r) => (r.existing ? mergeIntoExisting(draftFromContact(r.existing), r.draft) : r.draft));
    const result = await onSave(drafts);
    setBusy(false);
    if (!result.ok) {
      const row = result.row ? chosen[result.row - 1] : undefined;
      setError(row ? `${row.draft.name}: ${result.message} Nothing was saved; fix that row and try again.` : `${result.message} Nothing was saved.`);
    }
  }

  if (!parsed) {
    return (
      <div className="stack">
        <div className="grid grid-2">
          <div className="stack">
            <label className="dropzone">
              <strong>Choose a file</strong>
              <span className="muted">A spreadsheet saved as CSV, or contact cards (.vcf)</span>
              <input type="file" accept=".csv,.tsv,.txt,.vcf,.xlsx,.xls,text/csv,text/vcard,text/x-vcard" className="visually-hidden" onChange={(e) => void choose(e.target.files?.[0])} />
            </label>
            <ul className="hint how-to">
              <li><strong>iPhone:</strong> open the contact, tap Share Contact, and email or AirDrop it to yourself. Select several in the Contacts app on a Mac to share them all at once.</li>
              <li><strong>Android or Google Contacts:</strong> select the contacts, then Export, and choose vCard or Google CSV.</li>
              <li><strong>Excel or Google Sheets:</strong> any columns are fine, as long as there&apos;s a name and a phone or email. <button type="button" className="link-button" onClick={downloadTemplate}>Download a template</button>.</li>
            </ul>
          </div>
          <div className="field">
            <label htmlFor="vendor-paste">Or paste your list</label>
            <textarea
              id="vendor-paste"
              className="textarea paste-box"
              value={pasted}
              placeholder={"Copy cells from a spreadsheet, or type one vendor per line:\nRapid Plumbing, 0412 345 678\nSparks Electrical, (555) 555-0101, jobs@sparks.example.com"}
              onChange={(e) => setPasted(e.target.value)}
            />
            <div className="row">
              <button type="button" className="btn btn-secondary" disabled={!pasted.trim()} onClick={() => read(pasted, "")}>
                Read list
              </button>
            </div>
          </div>
        </div>
        {error && (
          <Notice tone="warning" role="alert">
            {error}
          </Notice>
        )}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <p>
        We found <strong>{parsed.vendors.length}</strong> {parsed.vendors.length === 1 ? "vendor" : "vendors"}
        {parsed.skipped > 0 ? ` (${parsed.skipped} empty row${parsed.skipped === 1 ? "" : "s"} skipped)` : ""}. Trades are guessed from each name: check them, untick anyone you don&apos;t want, then save.
        {parsed.vendors.length > MAX_ROWS ? ` Only the first ${MAX_ROWS} are shown; upload the rest afterwards.` : ""}
      </p>
      <div className="table-wrap">
        <table className="table upload-review">
          <thead>
            <tr>
              <th scope="col">Add</th>
              <th scope="col">Name</th>
              <th scope="col">Mobile</th>
              <th scope="col">Email</th>
              <th scope="col">What they do</th>
              <th scope="col">24/7</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const problems = r.include ? draftProblems(r.draft, countryCode) : [];
              return (
                <tr key={r.key} className={r.include ? undefined : "row-off"}>
                  <td>
                    <input type="checkbox" aria-label={`Add ${r.draft.name}`} checked={r.include} onChange={() => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, include: !x.include } : x)))} />
                  </td>
                  <td>
                    <input className="input" aria-label="Name" value={r.draft.name} onChange={(e) => update(r.key, { name: e.target.value })} />
                    {r.existing && <span className="hint">Already on your list: adds to it</span>}
                    {r.duplicateOf !== undefined && <span className="hint">Same name as another row</span>}
                    {problems.map((p) => (
                      <span key={p.field} className="error-text">{p.message}</span>
                    ))}
                  </td>
                  <td>
                    <input className="input" aria-label="Mobile" type="tel" value={r.draft.mobile} onChange={(e) => update(r.key, { mobile: e.target.value })} />
                  </td>
                  <td>
                    <input className="input" aria-label="Email" type="email" value={r.draft.email} onChange={(e) => update(r.key, { email: e.target.value })} />
                  </td>
                  <td>
                    <TradePicker compact value={r.draft.trades} onChange={(trades) => update(r.key, { trades })} />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${r.draft.name} takes emergencies`}
                      disabled={r.draft.trades.length === 0}
                      checked={takesEmergencies(r.draft)}
                      onChange={(e) => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, draft: setEmergencies(x.draft, e.target.checked) } : x)))}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="hint">Everyone you add covers all your properties. You can change that, and who is first call, by editing a vendor afterwards.</p>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <div className="form-actions">
        <button type="button" className="btn btn-primary" disabled={busy || chosen.length === 0 || withProblems.length > 0} onClick={() => void save()}>
          {busy ? "Saving…" : `Save ${chosen.length} vendor${chosen.length === 1 ? "" : "s"}`}
        </button>
        {withProblems.length > 0 && <span className="error-text">Fix or untick {withProblems.length} row{withProblems.length === 1 ? "" : "s"} first.</span>}
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => { setParsed(null); setRows([]); }}>
          Start over
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

