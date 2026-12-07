import type { Metadata } from "next";
import Link from "next/link";

import { canEdit, loadOrNotFound, requirePageSession, requireUuid } from "@/lib/page-session";
import { localDate } from "@/modules/money";
import { getTenancy, getWorkspace, tenancy, tenancySpaces, workspaceFormatting } from "@/modules/records";
import { CommandButton } from "@/ui/command-button";
import { Badge, Card, Notice, PageHeader } from "@/ui/primitives";
import { SimpleForm } from "@/ui/simple-form";
import { describeRent, describeState, displayTermValue } from "@/ui/tenancy/format";

import { StartAmendment } from "./start-amendment";

export const metadata: Metadata = { title: "Tenancy" };


export default async function TenancyPage({ params }: { params: Promise<{ workspaceId: string; tenancyId: string }> }) {
  const { workspaceId, tenancyId } = await params;
  requireUuid(workspaceId);
  requireUuid(tenancyId);
  const { supabase, user } = await requirePageSession();
  const format = await workspaceFormatting(supabase, workspaceId);
  const fmt = format.money;
  const [{ role }, d] = await loadOrNotFound(() => Promise.all([getWorkspace(supabase, workspaceId, user.id), getTenancy(supabase, workspaceId, tenancyId)]));
  const today = localDate(d.timezone);
  const rooms = d.row.scope === "part" ? await tenancySpaces(supabase, workspaceId, tenancyId, d.row.propertyId) : null;
  const editable = canEdit(role) && d.row.status === "active";
  const base = `/w/${workspaceId}`;
  const api = `/api/v1/workspaces/${workspaceId}/tenancies/${tenancyId}`;
  const record = d.record;
  const version = record ? (tenancy.versionAt(record, today) ?? record.versions.at(-1)!) : null;
  const terms = version?.terms ?? null;
  const state = record ? tenancy.tenancyStateAt(record, today) : null;
  const attention = record ? tenancy.tenancyAttention(record, today) : [];
  const activeNotice = d.notices.find((n) => n.status === "active");

  const termRows: [string, string, string][] = terms
    ? [
        ["Tenants", terms.tenantNames.value.join(", "), terms.tenantNames.provenance.source],
        ["Premises", terms.premisesAddress.value, terms.premisesAddress.provenance.source],
        ["Lease type", terms.termType.value === "fixed" ? "Fixed term" : "Periodic", terms.termType.provenance.source],
        ["Start", terms.startOn.value, terms.startOn.provenance.source],
        ...(terms.endOn ? [["End", terms.endOn.value, terms.endOn.provenance.source] as [string, string, string]] : []),
        ["Rent", describeRent(terms.rent.value), terms.rent.provenance.source],
        ...(terms.bond ? [["Bond in the agreement", fmt(terms.bond.value.amountMinor, terms.bond.value.currency), terms.bond.provenance.source] as [string, string, string]] : []),
        ...(terms.landlordNames ? [["Landlord", terms.landlordNames.value.join(", "), terms.landlordNames.provenance.source] as [string, string, string]] : []),
        ...(terms.paymentMethods ? [["How rent is paid", displayTermValue(terms.paymentMethods.value), terms.paymentMethods.provenance.source] as [string, string, string]] : []),
      ]
    : [];

  return (
    <main id="main" className="page">
      <PageHeader
        breadcrumbs={
          <>
            <Link href={`${base}/tenancies`}>Tenancies</Link>
            <span aria-hidden="true">›</span>
            <span>{d.row.label}</span>
          </>
        }
        title={d.row.label}
        badges={
          <>
            <Badge tone="info">{d.row.propertyLabel}</Badge>
            <Badge tone={d.row.status === "active" ? "success" : "neutral"}>{d.row.status === "active" ? "Active" : d.row.status === "ended" ? "Ended" : "Draft"}</Badge>
            {d.row.scope === "part" && <Badge>Room or part of the property</Badge>}
          </>
        }
        subtitle={state ? describeState(state) : "Not activated"}
        actions={
          record ? (
            <Link className="btn btn-secondary" href={`${base}/finances/${tenancyId}`}>
              Rent and payments
            </Link>
          ) : undefined
        }
      />
      {!record && <Notice tone="info">This tenancy has not been activated. Review its agreement from Tenancies.</Notice>}
      {attention.length > 0 && (
        <Notice tone="warning" title="Needs attention">
          <ul>
            {attention.map((a) => (
              <li key={a.kind}>{a.message}</li>
            ))}
          </ul>
        </Notice>
      )}

      <div className="split">
        <div className="stack">
          <Card title={`Agreement in force${version ? ` (version ${version.versionNo})` : ""}`}>
            {terms ? (
              <dl className="kv">
                {termRows.map(([k, v, src]) => (
                  <div key={k} style={{ display: "contents" }}>
                    <dt>{k}</dt>
                    <dd>
                      {v} {src === "owner_entered" ? <Badge tone="warning" title="Not stated in the document; entered by an owner with a reason">Entered by owner</Badge> : <Badge title="Confirmed against the agreement">From the agreement</Badge>}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="muted">No confirmed terms yet.</p>
            )}
            <p className="faint">These are the terms as agreed and confirmed. They are not assumed to be lawful or enforceable; jurisdiction rules shown here are drafts awaiting review.</p>
          </Card>

          <Card title="Agreement versions">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Version</th>
                    <th scope="col">Status</th>
                    <th scope="col">From</th>
                    <th scope="col">To</th>
                  </tr>
                </thead>
                <tbody>
                  {d.versions.map((v) => (
                    <tr key={v.id}>
                      <td>
                        {v.versionNo} · {v.title}
                      </td>
                      <td>{{ verified: "In force", superseded: "Replaced", proposed: "Under review", withdrawn: "Withdrawn" }[v.status] ?? v.status}</td>
                      <td>{v.effectiveFrom ? format.date(v.effectiveFrom) : "—"}</td>
                      <td>{v.effectiveTo ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {editable && !d.pendingVersion && (role === "owner" || role === "admin" || role === "editor") && (
              <StartAmendment workspaceId={workspaceId} propertyId={d.row.propertyId} tenancyId={tenancyId} />
            )}
            {d.pendingVersion && <Notice tone="info">An amendment (version {d.pendingVersion.versionNo}) is under review in Tenancies.</Notice>}
          </Card>
        </div>

        <div className="stack">
          {rooms && (
            <Card title="Rooms and shared spaces">
              <p className="muted">Which rooms this agreement gives exclusive use of, and which spaces it shares. A repair there is shown as affecting this agreement. This never decides who pays.</p>
              {rooms.rights.length === 0 ? (
                <Notice tone="info">None recorded yet, so repairs at this property show this agreement as &ldquo;location to confirm&rdquo;.</Notice>
              ) : (
                <ul className="action-list">
                  {rooms.rights.map((r) => (
                    <li key={r.id}>
                      <span>
                        <strong>{r.spaceLabel}</strong> <Badge tone={r.kind === "exclusive" ? "info" : "neutral"}>{r.kind === "exclusive" ? "Exclusive use" : "Shared"}</Badge> <span className="muted">from {format.date(r.effectiveFrom)}</span>
                      </span>
                      {editable && <CommandButton url={`${api}/space-rights/${r.id}/end`} body={{ expectedVersion: r.version }} label="Remove" tone="ghost" confirm={`Remove ${r.spaceLabel} from this agreement from today?`} />}
                    </li>
                  ))}
                </ul>
              )}
              {editable && rooms.spaces.length > 0 && (
                <SimpleForm
                  url={`${api}/space-rights`}
                  submitLabel="Add to this agreement"
                  fields={[
                    { name: "spaceId", label: "Room or space", type: "select", required: true, options: rooms.spaces.filter((s) => !rooms.rights.some((r) => r.spaceId === s.id)).map((s) => ({ value: s.id, label: s.label })) },
                    { name: "kind", label: "Use", type: "select", options: [{ value: "exclusive", label: "Exclusive (their room, private bathroom)" }, { value: "shared", label: "Shared (kitchen, shared bathroom, living room)" }] },
                  ]}
                />
              )}
              {editable && (
                <p className="faint">
                  Missing a kitchen or bathroom? <Link href={`${base}/properties/${d.row.propertyId}/spaces`}>Add spaces to the property</Link>.
                </p>
              )}
            </Card>
          )}

          <Card title="People on the agreement">
            {d.participants.length === 0 ? (
              <p className="muted">Added when the tenancy is activated.</p>
            ) : (
              <ul className="action-list">
                {d.participants.map((p) => (
                  <li key={p.id}>
                    <strong>{p.name}</strong>
                    <span className="muted">
                      {p.role === "leaseholder" ? "Leaseholder" : p.role === "co_tenant" ? "Co-tenant" : p.role} · from {format.date(p.effectiveFrom)}
                      {p.effectiveTo ? ` to ${format.date(p.effectiveTo)}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Bond">
            {d.bond ? (
              <p>
                {fmt(d.bond.amountMinor, d.bond.currency)} · {{ held_not_lodged: "held, not lodged", lodged: "lodged", claim_lodged: "claim lodged", refunded: "refunded" }[d.bond.status]}
                {d.bond.reference ? ` · reference ${d.bond.reference}` : ""}
                {d.bond.lodgedOn ? ` · ${format.date(d.bond.lodgedOn)}` : ""}
              </p>
            ) : (
              <p className="muted">No bond recorded.</p>
            )}
            {editable && (
              <SimpleForm
                url={`${api}/bond`}
                extra={{ expectedVersion: d.bond?.version ?? null }}
                submitLabel="Save bond"
                fields={[
                  { name: "amountMinor", label: `Amount (${d.currency})`, type: "money", required: true, defaultValue: d.bond ? String(d.bond.amountMinor / 100) : terms?.bond ? String(terms.bond.value.amountMinor / 100) : "" },
                  { name: "status", label: "Status", type: "select", options: [{ value: "held_not_lodged", label: "Held, not lodged" }, { value: "lodged", label: "Lodged" }, { value: "claim_lodged", label: "Claim lodged" }, { value: "refunded", label: "Refunded" }], defaultValue: d.bond?.status ?? "lodged" },
                  { name: "reference", label: "Lodgement reference", hint: "As on the bond authority's receipt" },
                  { name: "lodgedOn", label: "Lodged on", type: "date" },
                ]}
              />
            )}
          </Card>

          <Card title="Notices and ending">
            {d.notices.length > 0 && (
              <ul className="action-list">
                {d.notices.map((n) => (
                  <li key={n.id}>
                    <span>
                      Notice by the {n.givenBy} on {format.date(n.givenOn)}, ending {format.date(n.endsOn)} {n.status === "withdrawn" && <Badge>Withdrawn</Badge>}
                    </span>
                    {n.status === "active" && editable && (
                      <CommandButton url={`${api}/notices/${n.id}/withdraw`} body={{ expectedVersion: n.version }} label="Withdraw" tone="ghost" confirm="Record that this notice was withdrawn?" />
                    )}
                  </li>
                ))}
              </ul>
            )}
            {editable && !activeNotice && (
              <SimpleForm
                url={`${api}/notices`}
                submitLabel="Record a notice"
                fields={[
                  { name: "givenBy", label: "Given by", type: "select", options: [{ value: "tenant", label: "Tenant" }, { value: "landlord", label: "Landlord" }] },
                  { name: "givenOn", label: "Given on", type: "date", required: true },
                  { name: "endsOn", label: "Ends on", type: "date", required: true },
                ]}
              />
            )}
            {editable && (
              <details>
                <summary>Record that the tenancy has ended</summary>
                <SimpleForm
                  url={`${api}/end`}
                  extra={{ expectedVersion: d.row.version }}
                  submitLabel="End the tenancy"
                  fields={[
                    { name: "endedOn", label: "Ended on", type: "date", required: true, defaultValue: today },
                    { name: "reason", label: "Reason", type: "select", options: [{ value: "vacated", label: "Tenants moved out" }, { value: "agreement", label: "By agreement" }, { value: "tribunal_order", label: "Tribunal order" }, { value: "other", label: "Other" }] },
                  ]}
                  note={<p className="muted">Rent stops after this date. Use a notice for an ending in the future.</p>}
                />
              </details>
            )}
          </Card>
        </div>
      </div>
    </main>
  );
}
