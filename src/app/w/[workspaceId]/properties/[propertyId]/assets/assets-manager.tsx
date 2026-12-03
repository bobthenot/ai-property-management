"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import {
  ASSET_CATEGORIES,
  ASSET_CONDITIONS,
  buildSpaceTree,
  flattenSpaceTree,
  spacePath,
  type Asset,
  type Space,
} from "@/modules/records";
import { apiRequest, errorMessage, fieldErrors, newIdempotencyKey } from "@/ui/api-client";
import { ConflictPanel, type ConflictField } from "@/ui/conflict";
import { Field, Options } from "@/ui/field";
import {
  ACCESS_CLASS_LABELS,
  ASSET_CATEGORY_LABELS,
  ASSET_CONDITION_LABELS,
  ASSET_STATUS_LABELS,
  label,
} from "@/ui/labels";
import { Badge, Card, EmptyState, Notice } from "@/ui/primitives";

type Draft = {
  label: string;
  category: string;
  spaceId: string;
  condition: string;
  description: string;
  manufacturer: string;
  model: string;
  installedOn: string;
  warrantyExpiresOn: string;
};

const FIELD_LABELS: Record<keyof Draft, string> = {
  label: "Name",
  category: "Category",
  spaceId: "Location",
  condition: "Condition",
  description: "Description",
  manufacturer: "Manufacturer",
  model: "Model",
  installedOn: "Installed on",
  warrantyExpiresOn: "Warranty until",
};

function draftOf(asset?: Asset): Draft {
  return {
    label: asset?.label ?? "",
    category: asset?.category ?? "appliance",
    spaceId: asset?.spaceId ?? "",
    condition: asset?.condition ?? "unknown",
    description: asset?.description ?? "",
    manufacturer: asset?.manufacturer ?? "",
    model: asset?.model ?? "",
    installedOn: asset?.installedOn ?? "",
    warrantyExpiresOn: asset?.warrantyExpiresOn ?? "",
  };
}

export function AssetsManager({
  workspaceId,
  propertyId,
  assets,
  spaces,
  canEdit,
}: {
  workspaceId: string;
  propertyId: string;
  assets: Asset[];
  spaces: Space[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const selected = assets.find((a) => a.id === selectedId);
  const flatSpaces = useMemo(() => flattenSpaceTree(buildSpaceTree(spaces)), [spaces]);
  const apiBase = `/api/v1/workspaces/${workspaceId}/properties/${propertyId}/assets`;

  const accessOf = (spaceId: string | null) => spaces.find((s) => s.id === spaceId)?.accessClass;

  return (
    <div className="split">
      <Card
        title="Assets"
        actions={
          canEdit && (
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => {
                setCreating(true);
                setSelectedId(null);
              }}
            >
              Add asset
            </button>
          )
        }
      >
        {assets.length === 0 ? (
          <EmptyState title="No assets recorded yet">
            Record the appliances, fixtures and furniture you know about. Unknown details can stay blank; nothing is guessed.
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Asset</th>
                  <th scope="col">Location</th>
                  <th scope="col">Condition</th>
                </tr>
              </thead>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.id} aria-selected={a.id === selectedId}>
                    <td>
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => {
                          setSelectedId(a.id);
                          setCreating(false);
                        }}
                      >
                        {a.label}
                      </button>
                      <div className="faint">{label(ASSET_CATEGORY_LABELS, a.category)}</div>
                    </td>
                    <td>
                      {spacePath(spaces, a.spaceId) ?? <span className="muted">Not recorded</span>}{" "}
                      {accessOf(a.spaceId) && accessOf(a.spaceId) !== "unassigned" && (
                        <Badge tone={accessOf(a.spaceId) === "shared" ? "success" : "accent"}>
                          {label(ACCESS_CLASS_LABELS, accessOf(a.spaceId))}
                        </Badge>
                      )}
                    </td>
                    <td>
                      <Badge tone={a.condition === "not_working" ? "danger" : a.condition === "poor" ? "warning" : "neutral"}>
                        {label(ASSET_CONDITION_LABELS, a.condition)}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <div className="stack">
        {creating && canEdit && (
          <Card title="Add an asset">
            <AssetForm
              key="create"
              apiBase={apiBase}
              spaces={spaces}
              flatSpaces={flatSpaces}
              onCancel={() => setCreating(false)}
              onSaved={(id) => {
                setCreating(false);
                setSelectedId(id);
                router.refresh();
              }}
            />
          </Card>
        )}
        {selected && !creating && (
          <Card title={selected.label}>
            {canEdit ? (
              <AssetForm
                key={selected.id}
                apiBase={apiBase}
                asset={selected}
                spaces={spaces}
                flatSpaces={flatSpaces}
                onCancel={() => setSelectedId(null)}
                onSaved={() => router.refresh()}
              />
            ) : (
              <dl className="facts">
                <dt>Category</dt>
                <dd>{label(ASSET_CATEGORY_LABELS, selected.category)}</dd>
                <dt>Location</dt>
                <dd>{spacePath(spaces, selected.spaceId) ?? "Not recorded"}</dd>
                <dt>Condition</dt>
                <dd>{label(ASSET_CONDITION_LABELS, selected.condition)}</dd>
                <dt>Status</dt>
                <dd>{label(ASSET_STATUS_LABELS, selected.status)}</dd>
              </dl>
            )}
          </Card>
        )}
        {!selected && !creating && assets.length > 0 && (
          <Card subtle>
            <p className="muted">Select an asset to see {canEdit ? "or edit " : ""}its details.</p>
          </Card>
        )}
      </div>
    </div>
  );
}

function AssetForm({
  apiBase,
  asset,
  spaces,
  flatSpaces,
  onCancel,
  onSaved,
}: {
  apiBase: string;
  asset?: Asset;
  spaces: Space[];
  flatSpaces: ReturnType<typeof flattenSpaceTree>;
  onCancel: () => void;
  onSaved: (id: string) => void;
}) {
  const [base, setBase] = useState<Asset | undefined>(asset);
  const [draft, setDraft] = useState<Draft>(() => draftOf(asset));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [conflict, setConflict] = useState<{ latest: Asset; fields: ConflictField[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const changedUnderneath = Boolean(asset && base && asset.version !== base.version && !conflict);
  const set = (key: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [key]: e.target.value }));
  };

  function display(key: keyof Draft, value: string) {
    if (key === "category") return label(ASSET_CATEGORY_LABELS, value);
    if (key === "condition") return label(ASSET_CONDITION_LABELS, value);
    if (key === "spaceId") return spacePath(spaces, value || null) ?? "Not recorded";
    return value;
  }

  async function submit(status?: "retired") {
    setBusy(true);
    setErrors({});
    setFormError(null);
    const body = {
      label: draft.label,
      category: draft.category,
      spaceId: draft.spaceId || null,
      condition: draft.condition,
      description: draft.description,
      manufacturer: draft.manufacturer,
      model: draft.model,
      installedOn: draft.installedOn,
      warrantyExpiresOn: draft.warrantyExpiresOn,
    };
    const result = asset
      ? await apiRequest<{ asset: Asset }>(`${apiBase}/${asset.id}`, {
          method: "PATCH",
          body: { ...body, expectedVersion: base?.version, ...(status ? { status } : {}) },
        })
      : await apiRequest<{ asset: Asset }>(apiBase, { method: "POST", body, idempotencyKey });
    setBusy(false);
    if (result.ok) {
      if (asset) {
        setBase(result.data.asset);
        setSaved(true);
      }
      onSaved(result.data.asset.id);
      return;
    }
    if (result.code === "version_conflict" && asset) {
      const latest = await apiRequest<{ asset: Asset }>(`${apiBase}/${asset.id}`);
      if (latest.ok) {
        const theirs = draftOf(latest.data.asset);
        setConflict({
          latest: latest.data.asset,
          fields: (Object.keys(FIELD_LABELS) as (keyof Draft)[])
            .filter((k) => draft[k] !== theirs[k])
            .map((k) => ({ key: k, label: FIELD_LABELS[k], mine: display(k, draft[k]), theirs: display(k, theirs[k]) })),
        });
        return;
      }
    }
    setErrors(fieldErrors(result));
    setFormError(errorMessage(result.code, result.correlationId));
  }

  return (
    <form
      className="form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {conflict && (
        <ConflictPanel
          entity="asset"
          currentVersion={conflict.latest.version}
          fields={conflict.fields}
          onDiscard={() => {
            setBase(conflict.latest);
            setDraft(draftOf(conflict.latest));
            setConflict(null);
          }}
          onKeepMine={() => {
            setBase(conflict.latest);
            setConflict(null);
          }}
        />
      )}
      {changedUnderneath && <Notice tone="warning">Someone else saved this asset while you were editing. Saving will check for conflicts.</Notice>}
      {saved && !changedUnderneath && <Notice tone="success" role="status">Saved.</Notice>}
      {formError && !conflict && (
        <Notice tone="danger" role="alert">
          {formError}
        </Notice>
      )}
      <div className="form-grid">
        <Field label="Name" error={errors.label} full>
          {(p) => <input {...p} className="input" value={draft.label} onChange={set("label")} maxLength={120} />}
        </Field>
        <Field label="Category" error={errors.category}>
          {(p) => (
            <select {...p} className="select" value={draft.category} onChange={set("category")}>
              <Options map={ASSET_CATEGORY_LABELS} include={ASSET_CATEGORIES} />
            </select>
          )}
        </Field>
        <Field label="Condition" error={errors.condition}>
          {(p) => (
            <select {...p} className="select" value={draft.condition} onChange={set("condition")}>
              <Options map={ASSET_CONDITION_LABELS} include={ASSET_CONDITIONS} />
            </select>
          )}
        </Field>
        <Field label="Location" hint="Leave as not recorded if you are unsure." error={errors.spaceId} full>
          {(p) => (
            <select {...p} className="select" value={draft.spaceId} onChange={set("spaceId")}>
              <option value="">Not recorded</option>
              {flatSpaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {"  ".repeat(s.depth)}
                  {s.label} ({label(ACCESS_CLASS_LABELS, s.accessClass)})
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Manufacturer (optional)" error={errors.manufacturer}>
          {(p) => <input {...p} className="input" value={draft.manufacturer} onChange={set("manufacturer")} maxLength={120} />}
        </Field>
        <Field label="Model (optional)" error={errors.model}>
          {(p) => <input {...p} className="input" value={draft.model} onChange={set("model")} maxLength={120} />}
        </Field>
        <Field label="Installed on (optional)" error={errors.installedOn}>
          {(p) => <input {...p} className="input" type="date" value={draft.installedOn} onChange={set("installedOn")} />}
        </Field>
        <Field label="Warranty until (optional)" error={errors.warrantyExpiresOn}>
          {(p) => <input {...p} className="input" type="date" value={draft.warrantyExpiresOn} onChange={set("warrantyExpiresOn")} />}
        </Field>
        <Field label="Description (optional)" error={errors.description} full>
          {(p) => <textarea {...p} className="textarea" value={draft.description} onChange={set("description")} maxLength={2000} />}
        </Field>
      </div>
      <div className="form-actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Saving…" : asset ? "Save" : "Add asset"}
        </button>
        <button className="btn btn-ghost" type="button" onClick={onCancel} disabled={busy}>
          {asset ? "Close" : "Cancel"}
        </button>
        {asset && asset.status === "active" && (
          <button
            className="btn btn-danger"
            type="button"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Mark “${asset.label}” as retired? Its history is kept.`)) void submit("retired");
            }}
          >
            Retire
          </button>
        )}
      </div>
      {asset && <p className="faint">Version {base?.version}. Moves and condition changes are kept in the activity history.</p>}
    </form>
  );
}
