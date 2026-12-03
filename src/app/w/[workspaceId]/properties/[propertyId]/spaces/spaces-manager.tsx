"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { buildSpaceTree, descendantIds, flattenSpaceTree, spacePath, type Space, type SpaceNode } from "@/modules/records";
import { ACCESS_CLASSES, SPACE_KINDS } from "@/modules/records";
import { apiRequest, errorMessage, fieldErrors, newIdempotencyKey } from "@/ui/api-client";
import { ConflictPanel, type ConflictField } from "@/ui/conflict";
import { Field, Options } from "@/ui/field";
import { ACCESS_CLASS_HINT, ACCESS_CLASS_LABELS, label, SPACE_KIND_LABELS } from "@/ui/labels";
import { Badge, Card, EmptyState, Notice } from "@/ui/primitives";

interface AssetRef {
  id: string;
  label: string;
  spaceId: string | null;
}

interface Props {
  workspaceId: string;
  propertyId: string;
  spaces: Space[];
  assets: AssetRef[];
  canEdit: boolean;
}

type Draft = { label: string; kind: string; accessClass: string; parentSpaceId: string; description: string };

const FIELD_LABELS: Record<keyof Draft, string> = {
  label: "Name",
  kind: "Type",
  accessClass: "Access",
  parentSpaceId: "Located in",
  description: "Description",
};

function draftOf(space: Space | undefined, parentId: string | null): Draft {
  return {
    label: space?.label ?? "",
    kind: space?.kind ?? "bedroom",
    accessClass: space?.accessClass ?? "unassigned",
    parentSpaceId: space ? (space.parentSpaceId ?? "") : (parentId ?? ""),
    description: space?.description ?? "",
  };
}

function accessTone(access: string) {
  return access === "private" ? "accent" : access === "shared" ? "success" : "neutral";
}

export function SpacesManager({ workspaceId, propertyId, spaces, assets, canEdit }: Props) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<"view" | "create" | "edit">("view");
  const [createParentId, setCreateParentId] = useState<string | null>(null);
  const tree = useMemo(() => buildSpaceTree(spaces, assets), [spaces, assets]);
  const flat = useMemo(() => flattenSpaceTree(tree), [tree]);
  const selected = spaces.find((s) => s.id === selectedId);
  const apiBase = `/api/v1/workspaces/${workspaceId}/properties/${propertyId}/spaces`;

  function renderNodes(nodes: SpaceNode[]) {
    return (
      <ul className="tree">
        {nodes.map((node) => (
          <li key={node.id}>
            <button
              type="button"
              className="tree-item"
              aria-pressed={node.id === selectedId}
              onClick={() => {
                setSelectedId(node.id);
                setMode("view");
              }}
            >
              <span className="tree-label">{node.label}</span>
              <span className="faint">{label(SPACE_KIND_LABELS, node.kind)}</span>
              <Badge tone={accessTone(node.accessClass)}>{label(ACCESS_CLASS_LABELS, node.accessClass)}</Badge>
              {node.assetCount > 0 && (
                <span className="faint">
                  {node.assetCount} {node.assetCount === 1 ? "asset" : "assets"}
                </span>
              )}
            </button>
            {node.children.length > 0 && renderNodes(node.children)}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="split">
      <Card
        title="Spaces and rooms"
        actions={
          canEdit && (
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => {
                setCreateParentId(null);
                setMode("create");
              }}
            >
              Add space
            </button>
          )
        }
      >
        {tree.length === 0 ? (
          <EmptyState title="No spaces recorded yet">
            Add the rooms and areas you know about. A complete layout is not required; you can nest bathrooms inside bedrooms or
            rooms inside floors later.
          </EmptyState>
        ) : (
          renderNodes(tree)
        )}
        <p className="faint">{ACCESS_CLASS_HINT}</p>
      </Card>

      <div className="stack">
        {mode === "create" && canEdit && (
          <Card title={createParentId ? `Add a space inside “${spaces.find((s) => s.id === createParentId)?.label ?? ""}”` : "Add a space"}>
            <SpaceForm
              key={`create-${createParentId ?? "root"}`}
              apiBase={apiBase}
              flat={flat}
              spaces={spaces}
              parentId={createParentId}
              onCancel={() => setMode("view")}
              onSaved={(id) => {
                setSelectedId(id);
                setMode("view");
                router.refresh();
              }}
            />
          </Card>
        )}
        {mode === "edit" && selected && canEdit && (
          <Card title={`Edit “${selected.label}”`}>
            <SpaceForm
              key={`edit-${selected.id}`}
              apiBase={apiBase}
              flat={flat}
              spaces={spaces}
              space={selected}
              parentId={selected.parentSpaceId}
              onCancel={() => setMode("view")}
              onSaved={() => {
                setMode("view");
                router.refresh();
              }}
            />
          </Card>
        )}
        {mode === "view" && selected && (
          <Card
            title={selected.label}
            actions={
              canEdit && (
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => {
                      setCreateParentId(selected.id);
                      setMode("create");
                    }}
                  >
                    Add a space inside
                  </button>
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => setMode("edit")}>
                    Edit
                  </button>
                </div>
              )
            }
          >
            <dl className="facts">
              <dt>Type</dt>
              <dd>{label(SPACE_KIND_LABELS, selected.kind)}</dd>
              <dt>Access</dt>
              <dd>
                <Badge tone={accessTone(selected.accessClass)}>{label(ACCESS_CLASS_LABELS, selected.accessClass)}</Badge>
              </dd>
              <dt>Located in</dt>
              <dd>{spacePath(spaces, selected.parentSpaceId) ?? <span className="muted">The property (top level)</span>}</dd>
              <dt>Description</dt>
              <dd>{selected.description ?? <span className="muted">Not recorded</span>}</dd>
              <dt>Assets here</dt>
              <dd>
                {assets.filter((a) => a.spaceId === selected.id).map((a) => a.label).join(", ") || (
                  <span className="muted">None recorded</span>
                )}
              </dd>
              <dt>Version</dt>
              <dd className="faint">{selected.version}</dd>
            </dl>
          </Card>
        )}
        {mode === "view" && !selected && spaces.length > 0 && (
          <Card subtle>
            <p className="muted">Select a space to see its details{canEdit ? " or edit it" : ""}.</p>
          </Card>
        )}
      </div>
    </div>
  );
}

function SpaceForm({
  apiBase,
  flat,
  spaces,
  space,
  parentId,
  onCancel,
  onSaved,
}: {
  apiBase: string;
  flat: SpaceNode[];
  spaces: Space[];
  space?: Space;
  parentId: string | null;
  onCancel: () => void;
  onSaved: (id: string) => void;
}) {
  const [base, setBase] = useState<Space | undefined>(space);
  const [draft, setDraft] = useState<Draft>(() => draftOf(space, parentId));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ latest: Space; fields: ConflictField[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [idempotencyKey] = useState(newIdempotencyKey);

  const invalidParents = space ? descendantIds(spaces, space.id) : new Set<string>();
  const changedUnderneath = Boolean(space && base && space.version !== base.version && !conflict);
  const set = (key: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setDraft((d) => ({ ...d, [key]: e.target.value }));

  function display(key: keyof Draft, value: string): string {
    if (key === "kind") return label(SPACE_KIND_LABELS, value);
    if (key === "accessClass") return label(ACCESS_CLASS_LABELS, value);
    if (key === "parentSpaceId") return spacePath(spaces, value || null) ?? "Top level";
    return value;
  }

  async function submit(status?: "archived") {
    setBusy(true);
    setErrors({});
    setFormError(null);
    const body = {
      label: draft.label,
      kind: draft.kind,
      accessClass: draft.accessClass,
      parentSpaceId: draft.parentSpaceId || null,
      description: draft.description,
    };
    const result = space
      ? await apiRequest<{ space: Space }>(`${apiBase}/${space.id}`, {
          method: "PATCH",
          body: { ...body, expectedVersion: base?.version, ...(status ? { status } : {}) },
        })
      : await apiRequest<{ space: Space }>(apiBase, { method: "POST", body, idempotencyKey });
    setBusy(false);
    if (result.ok) {
      onSaved(result.data.space.id);
      return;
    }
    if (result.code === "version_conflict" && space) {
      const latest = await apiRequest<{ space: Space }>(`${apiBase}/${space.id}`);
      if (latest.ok) {
        const theirs = draftOf(latest.data.space, null);
        setConflict({
          latest: latest.data.space,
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
          entity="space"
          currentVersion={conflict.latest.version}
          fields={conflict.fields}
          onDiscard={() => {
            setBase(conflict.latest);
            setDraft(draftOf(conflict.latest, null));
            setConflict(null);
          }}
          onKeepMine={() => {
            setBase(conflict.latest);
            setConflict(null);
          }}
        />
      )}
      {changedUnderneath && (
        <Notice tone="warning">Someone else saved this space while you were editing. Saving will check for conflicts.</Notice>
      )}
      {formError && !conflict && (
        <Notice tone="danger" role="alert">
          {formError}
        </Notice>
      )}
      <div className="form-grid">
        <Field label="Name" error={errors.label} full>
          {(p) => <input {...p} className="input" value={draft.label} onChange={set("label")} maxLength={120} autoFocus />}
        </Field>
        <Field label="Type" error={errors.kind}>
          {(p) => (
            <select {...p} className="select" value={draft.kind} onChange={set("kind")}>
              <Options map={SPACE_KIND_LABELS} include={SPACE_KINDS} />
            </select>
          )}
        </Field>
        <Field label="Access" hint="Descriptive only; not a permission." error={errors.accessClass}>
          {(p) => (
            <select {...p} className="select" value={draft.accessClass} onChange={set("accessClass")}>
              <Options map={ACCESS_CLASS_LABELS} include={ACCESS_CLASSES} />
            </select>
          )}
        </Field>
        <Field label="Located in" hint="For example, a private bathroom inside a bedroom." error={errors.parentSpaceId} full>
          {(p) => (
            <select {...p} className="select" value={draft.parentSpaceId} onChange={set("parentSpaceId")}>
              <option value="">The property (top level)</option>
              {flat
                .filter((n) => !invalidParents.has(n.id))
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {"  ".repeat(n.depth)}
                    {n.label}
                  </option>
                ))}
            </select>
          )}
        </Field>
        <Field label="Description (optional)" error={errors.description} full>
          {(p) => <textarea {...p} className="textarea" value={draft.description} onChange={set("description")} maxLength={2000} />}
        </Field>
      </div>
      <div className="form-actions">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Saving…" : space ? "Save" : "Add space"}
        </button>
        <button className="btn btn-ghost" type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        {space && (
          <button
            className="btn btn-danger"
            type="button"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Archive “${space.label}”? It stays in the history but is hidden from the layout.`)) {
                void submit("archived");
              }
            }}
          >
            Archive
          </button>
        )}
      </div>
    </form>
  );
}
