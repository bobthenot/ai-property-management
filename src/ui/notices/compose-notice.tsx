"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { NOTICE_TEMPLATES, fillTemplate, templateFor, type NoticeLang } from "@/modules/notice-templates";
import { apiRequest, errorMessage, newIdempotencyKey } from "@/ui/api-client";
import { Notice } from "@/ui/primitives";

/** Writes a notice from a template. It is saved as a draft; the owner approves the exact text next. */
export function ComposeNotice({ url, spaces, tenancies }: { url: string; spaces: { id: string; label: string }[]; tenancies: { id: string; label: string }[] }) {
  const router = useRouter();
  const [key, setKey] = useState(NOTICE_TEMPLATES[0]!.key);
  const [values, setValues] = useState<Record<string, string>>({});
  const [langs, setLangs] = useState<NoticeLang[]>(["en"]);
  const [scope, setScope] = useState<"property" | "spaces" | "tenancies">("property");
  const [ids, setIds] = useState<string[]>([]);
  const [urgent, setUrgent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = templateFor(key)!;
  const options = scope === "spaces" ? spaces : tenancies;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await apiRequest(url, {
      method: "POST",
      idempotencyKey: newIdempotencyKey(),
      body: { template: key, values, languages: langs, audience: scope === "property" ? { scope } : { scope, ids }, urgent },
    });
    setBusy(false);
    if (!r.ok) {
      const plain: Record<string, string> = {
        template_blanks: "Fill in every box first.",
        empty_audience: "Pick at least one room or tenancy.",
        text_too_long: "The message is too long for a text. Shorten it.",
      };
      return setError(plain[r.code] ?? errorMessage(r.code, r.correlationId));
    }
    setValues({});
    router.refresh();
  }

  return (
    <form className="stack" onSubmit={(e) => void submit(e)}>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="n-template">Kind of notice</label>
          <select id="n-template" className="select" value={key} onChange={(e) => { setKey(e.target.value); setValues({}); }}>
            {NOTICE_TEMPLATES.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
          </select>
        </div>
        {t.fields.map((f) => (
          <div className="field" key={f.name}>
            <label htmlFor={`n-${f.name}`}>{f.label}</label>
            {f.name === "body" ? (
              <textarea id={`n-${f.name}`} className="input" rows={3} maxLength={400} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} required />
            ) : (
              <input id={`n-${f.name}`} className="input" maxLength={200} placeholder={f.placeholder} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} required />
            )}
          </div>
        ))}
      </div>
      <div className="form-grid">
        <div className="field">
          <label>Send to</label>
          <select className="select" value={scope} onChange={(e) => { setScope(e.target.value as typeof scope); setIds([]); }}>
            <option value="property">Everyone at this property</option>
            <option value="spaces">Tenants of some rooms or units</option>
            <option value="tenancies">Some tenancies</option>
          </select>
        </div>
        {scope !== "property" && (
          <div className="field">
            <label>{scope === "spaces" ? "Rooms or units" : "Tenancies"}</label>
            <select className="select" multiple value={ids} onChange={(e) => setIds([...e.target.selectedOptions].map((o) => o.value))}>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label>Languages</label>
          {(["en", "es"] as const).map((l) => (
            <label key={l} className="row">
              <input type="checkbox" checked={langs.includes(l)} onChange={(e) => setLangs(e.target.checked ? [...langs, l] : langs.filter((x) => x !== l))} />
              {l === "en" ? "English" : "Spanish"}
            </label>
          ))}
        </div>
        <div className="field">
          <label className="row">
            <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
            Urgent: send now, even at night
          </label>
        </div>
      </div>
      {t.entry && <Notice tone="warning">Someone will go into the homes. Check each tenant gets the notice their lease requires before the visit.</Notice>}
      {langs.map((l) => (
        <p key={l} className="faint">
          {l === "en" ? "English" : "Spanish"} preview: {fillTemplate(t, l, values)}
        </p>
      ))}
      {error && <Notice tone="danger">{error}</Notice>}
      <div>
        <button className="btn btn-primary" disabled={busy || !langs.length}>
          {busy ? "Saving…" : "Save as draft and review"}
        </button>
      </div>
    </form>
  );
}
