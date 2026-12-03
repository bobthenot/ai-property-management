"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { PARTY_KINDS, PROPERTY_PARTY_ROLES, type Party, type PropertyParty } from "@/modules/records";
import { apiRequest, errorMessage, fieldErrors, newIdempotencyKey } from "@/ui/api-client";
import { Field, Options } from "@/ui/field";
import { label, PARTY_KIND_LABELS, PROPERTY_PARTY_ROLE_LABELS } from "@/ui/labels";
import { Badge, Card, EmptyState, Notice } from "@/ui/primitives";

export function RelationshipsManager({
  workspaceId,
  propertyId,
  relationships,
  parties,
  canEdit,
}: {
  workspaceId: string;
  propertyId: string;
  relationships: PropertyParty[];
  parties: Party[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const active = relationships.filter((r) => r.status === "active");
  const ended = relationships.filter((r) => r.status !== "active");

  async function end(link: PropertyParty) {
    const today = new Date().toISOString().slice(0, 10);
    const result = await apiRequest(`/api/v1/workspaces/${workspaceId}/properties/${propertyId}/relationships/${link.id}`, {
      method: "PATCH",
      body: { expectedVersion: link.version, status: "ended", effectiveTo: link.effectiveTo ?? today },
    });
    setMessage(result.ok ? null : errorMessage(result.code, result.correlationId));
    router.refresh();
  }

  return (
    <div className="split">
      <Card
        title="People and organisations"
        actions={
          canEdit && (
            <button type="button" className="btn btn-primary btn-small" onClick={() => setAdding(true)}>
              Link a contact
            </button>
          )
        }
      >
        {message && (
          <Notice tone="danger" role="alert">
            {message}
          </Notice>
        )}
        {active.length === 0 ? (
          <EmptyState title="No people or organisations linked yet">
            Link the landlord, a managing agency or contractors. Only a display name is recorded; contact details are not collected
            in this release.
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Role</th>
                  <th scope="col">Since</th>
                  {canEdit && <th scope="col">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {active.map((r) => (
                  <tr key={r.id}>
                    <td>
                      {r.partyDisplayName ?? "—"} <span className="faint">{label(PARTY_KIND_LABELS, r.partyKind)}</span>
                    </td>
                    <td>
                      <Badge tone="accent">{label(PROPERTY_PARTY_ROLE_LABELS, r.role)}</Badge>
                    </td>
                    <td>{r.effectiveFrom ?? <span className="muted">Not recorded</span>}</td>
                    {canEdit && (
                      <td>
                        <button
                          type="button"
                          className="btn btn-danger btn-small"
                          onClick={() => {
                            if (window.confirm(`End the ${label(PROPERTY_PARTY_ROLE_LABELS, r.role).toLowerCase()} relationship?`)) void end(r);
                          }}
                        >
                          End relationship
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {ended.length > 0 && (
          <details>
            <summary className="muted">Ended relationships ({ended.length})</summary>
            <ul>
              {ended.map((r) => (
                <li key={r.id}>
                  {r.partyDisplayName} — {label(PROPERTY_PARTY_ROLE_LABELS, r.role)}
                  {r.effectiveTo ? ` (until ${r.effectiveTo})` : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className="faint">A relationship records who is connected to the property. It never grants authority to act.</p>
      </Card>
      {adding && canEdit && (
        <Card title="Link a contact">
          <LinkForm
            workspaceId={workspaceId}
            propertyId={propertyId}
            parties={parties.filter((p) => p.status === "active")}
            onDone={() => {
              setAdding(false);
              router.refresh();
            }}
            onCancel={() => setAdding(false)}
          />
        </Card>
      )}
    </div>
  );
}

function LinkForm({
  workspaceId,
  propertyId,
  parties,
  onDone,
  onCancel,
}: {
  workspaceId: string;
  propertyId: string;
  parties: Party[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [partyChoice, setPartyChoice] = useState(parties.length ? parties[0]!.id : "new");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [keys] = useState(() => ({ party: newIdempotencyKey(), link: newIdempotencyKey() }));

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setErrors({});
    setFormError(null);
    let partyId = partyChoice;
    if (partyChoice === "new") {
      const created = await apiRequest<{ party: Party }>(`/api/v1/workspaces/${workspaceId}/parties`, {
        method: "POST",
        idempotencyKey: keys.party,
        body: { kind: data.get("kind"), displayName: data.get("displayName") },
      });
      if (!created.ok) {
        setBusy(false);
        setErrors(fieldErrors(created));
        setFormError(errorMessage(created.code, created.correlationId));
        return;
      }
      partyId = created.data.party.id;
    }
    const linked = await apiRequest(`/api/v1/workspaces/${workspaceId}/properties/${propertyId}/relationships`, {
      method: "POST",
      idempotencyKey: keys.link,
      body: { partyId, role: data.get("role"), effectiveFrom: data.get("effectiveFrom") },
    });
    setBusy(false);
    if (linked.ok) {
      onDone();
      return;
    }
    setErrors(fieldErrors(linked));
    setFormError(errorMessage(linked.code, linked.correlationId));
  }

  return (
    <form className="form" onSubmit={onSubmit} noValidate>
      {formError && (
        <Notice tone="danger" role="alert">
          {formError}
        </Notice>
      )}
      <div className="form-grid">
        <Field label="Contact" error={errors.partyId} full>
          {(p) => (
            <select {...p} className="select" value={partyChoice} onChange={(e) => setPartyChoice(e.target.value)}>
              {parties.map((party) => (
                <option key={party.id} value={party.id}>
                  {party.displayName} ({label(PARTY_KIND_LABELS, party.kind)})
                </option>
              ))}
              <option value="new">New contact…</option>
            </select>
          )}
        </Field>
        {partyChoice === "new" && (
          <>
            <Field label="Display name" hint="Use a fictional or role-based name in this environment." error={errors.displayName}>
              {(p) => <input {...p} className="input" name="displayName" maxLength={120} required />}
            </Field>
            <Field label="Kind" error={errors.kind}>
              {(p) => (
                <select {...p} className="select" name="kind" defaultValue="person">
                  <Options map={PARTY_KIND_LABELS} include={PARTY_KINDS} />
                </select>
              )}
            </Field>
          </>
        )}
        <Field label="Role at this property" error={errors.role}>
          {(p) => (
            <select {...p} className="select" name="role" defaultValue="landlord">
              <Options map={PROPERTY_PARTY_ROLE_LABELS} include={PROPERTY_PARTY_ROLES} />
            </select>
          )}
        </Field>
        <Field label="Since (optional)" error={errors.effectiveFrom}>
          {(p) => <input {...p} className="input" type="date" name="effectiveFrom" />}
        </Field>
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving…" : "Link contact"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
