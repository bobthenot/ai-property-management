import type { IncomingMessage, ServerResponse } from "node:http";

import type { PaperworkDesk } from "./desk.js";
import { refusalMessage, renderFormPage, thanksMessage } from "./form-page.js";
import { agreementPdf } from "../../modules/paperwork/pdf.js";

/**
 * Serves the tenant's form link from the agent runtime's HTTP server:
 *   GET  /f/<token>      the form, or the signed record
 *   POST /f/<token>      sign (form-encoded)
 *   GET  /f/<token>/pdf  the signed copy
 * Returns false for any other path.
 */

const ROUTE = /^\/f\/([A-Za-z0-9_-]{20,64})(\/pdf)?$/;
const MAX_BODY = 64 * 1024;

const HEADERS = { "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

async function readBody(req: IncomingMessage): Promise<string | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) return null;
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function handleFormRoute(req: IncomingMessage, res: ServerResponse, desk: PaperworkDesk, log: (...p: unknown[]) => void = () => undefined): Promise<boolean> {
  const m = ROUTE.exec((req.url ?? "").split("?")[0]!);
  if (!m) return false;
  const token = m[1]!;
  const html = (body: string, status = 200) => {
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", ...HEADERS, "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" });
    res.end(body);
  };
  if (m[2]) {
    if (req.method !== "GET") return (res.writeHead(405).end(), true);
    const v = await desk.view(token);
    if (!v || !v.signatures.length) return (html(renderFormPage(token, null), 404), true);
    res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="signed-${v.requestType}-agreement.pdf"`, ...HEADERS });
    res.end(agreementPdf(v));
    return true;
  }
  if (req.method === "GET") {
    const v = await desk.view(token);
    html(renderFormPage(token, v), v ? 200 : 404);
    return true;
  }
  if (req.method !== "POST") return (res.writeHead(405).end(), true);
  const raw = await readBody(req);
  if (raw === null) return (res.writeHead(413).end(), true);
  const form = new URLSearchParams(raw);
  const answers: Record<string, string> = {};
  for (const [k, val] of form) if (k.startsWith("a_")) answers[k.slice(2)] = val;
  const refused = await desk.sign(token, {
    name: form.get("name") ?? "",
    answers,
    agreementSha256: form.get("sha") ?? "",
    agree: form.get("agree") === "yes",
    ...(req.socket.remoteAddress ? { ip: req.socket.remoteAddress } : {}),
    ...(req.headers["user-agent"] ? { userAgent: String(req.headers["user-agent"]) } : {}),
  });
  const v = await desk.view(token);
  log("form link", refused ? `refused: ${refused}` : "signed");
  html(renderFormPage(token, v, refused ? refusalMessage(v, refused) : thanksMessage(v)), refused === "not_found" ? 404 : 200);
  return true;
}
