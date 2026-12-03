"use client";

import { Notice } from "./primitives";

export interface ConflictField {
  key: string;
  label: string;
  mine: string;
  theirs: string;
}

/**
 * Explicit reconciliation after a 409 (contract §3): show what changed, then
 * let the user discard their edits or re-apply them on top of the latest
 * version. Nothing is overwritten silently.
 */
export function ConflictPanel({
  entity,
  currentVersion,
  fields,
  onDiscard,
  onKeepMine,
}: {
  entity: string;
  currentVersion: number;
  fields: ConflictField[];
  onDiscard: () => void;
  onKeepMine: () => void;
}) {
  return (
    <Notice tone="warning" title={`This ${entity} was changed by someone else (now version ${currentVersion}).`} role="alert">
      {fields.length > 0 ? (
        <table className="diff">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Your edit</th>
              <th scope="col">Current saved value</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f.key}>
                <th scope="row">{f.label}</th>
                <td>{f.mine || "—"}</td>
                <td>{f.theirs || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>Your edits do not overlap with the other change.</p>
      )}
      <div className="form-actions">
        <button type="button" className="btn btn-secondary btn-small" onClick={onDiscard}>
          Discard my edits and load the latest
        </button>
        <button type="button" className="btn btn-primary btn-small" onClick={onKeepMine}>
          Keep my edits on top of the latest
        </button>
      </div>
      <p className="faint">Keeping your edits does not save them: review, then select Save again.</p>
    </Notice>
  );
}
