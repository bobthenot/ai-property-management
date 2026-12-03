import { useId, type ReactNode } from "react";

/** Accessible form field: label, optional hint and error wired via aria. */
export function Field({
  label,
  hint,
  error,
  full,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  full?: boolean;
  children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={full ? "field field-full" : "field"}>
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {hint && (
        <span className="hint" id={hintId}>
          {hint}
        </span>
      )}
      {error && (
        <span className="error" id={errorId} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export function Options({ map, include }: { map: Record<string, string>; include?: readonly string[] }) {
  const keys = include ?? Object.keys(map);
  return (
    <>
      {keys.map((key) => (
        <option key={key} value={key}>
          {map[key] ?? key}
        </option>
      ))}
    </>
  );
}
