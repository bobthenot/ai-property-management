"use client";

import { useEffect, useId, useRef, useState } from "react";

import type { AddressSuggestion } from "@/integrations/maps/provider";
import type { ResolvedAddress, SuggestedPropertySettings } from "@/modules/locale";
import { apiRequest, errorMessage } from "@/ui/api-client";

export interface PickedAddress {
  address: ResolvedAddress;
  suggested: SuggestedPropertySettings;
}

/**
 * Maps search for a property's address. The owner types, picks a
 * suggestion, and `onPick` receives the full address plus the country
 * settings it implies. Calls go through our API, which holds the maps key.
 * If search is not available, it says so and the owner types the address in
 * the fields below instead.
 */
export function AddressSearch({ workspaceId, onPick, autoFocus }: { workspaceId: string; onPick: (picked: PickedAddress) => void; autoFocus?: boolean }) {
  const id = useId();
  const [text, setText] = useState("");
  const [results, setResults] = useState<{ q: string; items: AddressSuggestion[] }>({ q: "", items: [] });
  const [active, setActive] = useState(-1);
  const [note, setNote] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One session per search-and-pick (billing groups them).
  const session = useRef<string>(crypto.randomUUID());
  const base = `/api/v1/workspaces/${workspaceId}/address-lookup`;

  useEffect(() => {
    const q = text.trim();
    if (q.length < 3 || q === picked) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const r = await apiRequest<{ suggestions: AddressSuggestion[] }>(`${base}?${new URLSearchParams({ q, session: session.current })}`);
      if (cancelled) return;
      if (!r.ok) {
        setResults({ q, items: [] });
        setNote(errorMessage(r.code, r.correlationId));
        return;
      }
      setNote(r.data.suggestions.length ? null : "No matching address. Check the spelling or type it in the fields below.");
      setResults({ q, items: r.data.suggestions });
      setActive(-1);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [text, picked, base]);

  // Only show suggestions for what is in the box now.
  const suggestions = results.q === text.trim() && text.trim() !== picked ? results.items : [];

  async function pick(s: AddressSuggestion) {
    setBusy(true);
    setResults({ q: "", items: [] });
    const r = await apiRequest<PickedAddress>(`${base}?${new URLSearchParams({ placeId: s.placeId, session: session.current })}`);
    setBusy(false);
    session.current = crypto.randomUUID();
    if (!r.ok) {
      setNote(errorMessage(r.code, r.correlationId));
      return;
    }
    const label = r.data.address.formattedAddress || s.text;
    setPicked(label);
    setText(label);
    setNote(null);
    onPick(r.data);
  }

  const listId = `${id}-list`;
  return (
    <div className="field field-full address-search">
      <label htmlFor={id}>Find the address</label>
      <input
        id={id}
        className="input"
        type="search"
        role="combobox"
        aria-expanded={suggestions.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        aria-describedby={`${id}-hint`}
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder="Start typing the street address"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setPicked(null);
        }}
        onKeyDown={(e) => {
          if (!suggestions.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, suggestions.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && active >= 0) {
            e.preventDefault();
            void pick(suggestions[active]!);
          } else if (e.key === "Escape") {
            setResults({ q: "", items: [] });
          }
        }}
      />
      {suggestions.length > 0 && (
        <ul id={listId} role="listbox" className="address-suggestions card">
          {suggestions.map((s, i) => (
            <li
              key={s.placeId}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? "active" : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                void pick(s);
              }}
            >
              <strong>{s.mainText}</strong>
              {s.secondaryText && <span className="muted"> {s.secondaryText}</span>}
            </li>
          ))}
        </ul>
      )}
      <span className="hint" id={`${id}-hint`}>
        {busy ? "Looking up the address…" : (note ?? "Picking an address fills in the country, currency, date format and time zone. You can change them before saving.")}
      </span>
    </div>
  );
}
