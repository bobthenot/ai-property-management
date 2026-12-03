import type { JobView } from "./dispatch.js";

/**
 * The page a maintenance person opens from the job link (/j/<token>). Accept,
 * decline and the visit time are POST forms, never GET links, because email
 * scanners open every link in a message.
 */

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function renderJobPage(token: string, v: JobView | null, message?: string): string {
  const body = v ? jobBody(token, v) : `<h1>Job not found</h1><p>This link isn't valid. Please reply to the message you got.</p>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>Repair job</title>
<style>
:root{--bg:#fff;--fg:#1a1a1a;--muted:#5c5c5c;--line:#ddd;--accent:#1f5fbf;--note:#eef4ff}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--fg:#eee;--muted:#aaa;--line:#333;--accent:#7fb0ff;--note:#1d2633}}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.5 system-ui,sans-serif}
main{max-width:560px;margin:0 auto;padding:20px 16px 48px}
h1{font-size:1.4em;margin:0 0 4px}.muted{color:var(--muted)}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin:18px 0}dt{color:var(--muted)}dd{margin:0}
.note{background:var(--note);padding:12px 14px;border-radius:8px;margin:16px 0}
form{margin:14px 0}label{display:block;margin:10px 0 4px}
input{font:inherit;padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg);width:100%;box-sizing:border-box}
button{font:inherit;padding:12px 18px;border-radius:8px;border:0;background:var(--accent);color:#fff;margin:8px 8px 0 0;cursor:pointer}
button.secondary{background:transparent;color:var(--accent);border:1px solid var(--accent)}
.photos{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}.photos img{width:100%;border-radius:6px}
</style></head><body><main>
${message ? `<p class="note">${esc(message)}</p>` : ""}
${body}
</main></body></html>`;
}

function jobBody(token: string, v: JobView): string {
  const d = v.dispatch;
  const r = d.request;
  const action = (a: string) => `/j/${encodeURIComponent(token)}/${a}`;
  const head = `<h1>${r.urgency === "emergency" ? "EMERGENCY: " : r.urgency === "urgent" ? "Urgent: " : ""}${esc(r.summary)}</h1>
<p class="muted">Repair job ref ${esc(v.ref)}, for ${esc(d.contactName)}</p>`;
  if (!(d.status === "sent" || d.status === "accepted" || d.status === "scheduled")) {
    return `${head}<p>This job is no longer open. Thanks.</p>`;
  }
  const rows: [string, string][] = [
    ["Where", [v.propertyAddress, v.where].filter(Boolean).join(", ")],
    ["Access", v.entryPermission === "yes" ? "Tenant is OK with entry while they're out" : v.entryPermission === "no" ? "Tenant must be home" : ""],
    ["Pets", v.pets],
    ["Tenant's times", v.tenantTimes],
  ];
  const details = `<dl>${rows.filter(([, x]) => x).map(([k, x]) => `<dt>${k}</dt><dd>${esc(x)}</dd>`).join("")}</dl>`;
  const photos = v.photos.length
    ? `<h2>Photos</h2><div class="photos">${v.photos
        .map((p) => (p.mediaType.includes("hei") ? `<a href="${esc(p.url)}">Photo (HEIC)</a>` : `<a href="${esc(p.url)}"><img src="${esc(p.url)}" alt="Photo from the tenant"></a>`))
        .join("")}</div>`
    : "";
  let next = "";
  if (d.status === "sent") {
    next = `<form method="post" action="${action("accept")}"><button>I can take it</button></form>
<form method="post" action="${action("decline")}"><button class="secondary">I can't take it</button></form>`;
  } else if (d.status === "accepted") {
    const emergency = v.notice.source === "emergency";
    next = `<h2>When can you come?</h2>
<p>${emergency ? "It's an emergency, so please go as soon as you can." : `The tenant needs ${v.notice.hours} hours' notice, so the earliest is ${esc(v.earliestText)}.`}${v.tenantTimes ? ` Please pick a time within the tenant's times.` : ""}</p>
<form method="post" action="${action("time")}">
<label for="start">Arrive from</label><input id="start" name="start" type="datetime-local" required min="${esc(v.earliestLocal)}" value="${esc(v.earliestLocal)}">
<label for="end">Arrive by</label><input id="end" name="end" type="datetime-local">
<button>Book this time</button></form>`;
  } else if (v.visitText) {
    next = `<p class="note">Booked: ${esc(v.visitText)}. The tenant has been told.</p>`;
  }
  return `${head}${details}${next}${photos}`;
}
