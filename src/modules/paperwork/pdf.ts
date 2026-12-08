import type { ConsentFormView } from "./templates";

/**
 * The signed copy as a PDF, built from the locked records (the published
 * template never changes and signatures are append-only, so the same record
 * always gives the same document). Text only, Helvetica, A4; no dependencies.
 */

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 56;

type Line = { text: string; size: number; bold?: boolean; gap?: number };

/** Helvetica is about this wide per point of font size, on average. */
function wrap(text: string, size: number, width = PAGE_W - 2 * MARGIN): string[] {
  const max = Math.max(20, Math.floor(width / (size * 0.5)));
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!line) line = word;
      else if (line.length + 1 + word.length <= max) line += ` ${word}`;
      else {
        out.push(line);
        line = word;
      }
      while (line.length > max) {
        out.push(line.slice(0, max));
        line = line.slice(max);
      }
    }
    out.push(line);
  }
  return out;
}

/** A PDF string in WinAnsi (Latin-1); characters outside it become "?". */
function pdfString(s: string): string {
  let out = "(";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === "(" || ch === ")" || ch === "\\") out += `\\${ch}`;
    else if (c >= 32 && c < 127) out += ch;
    else if (c >= 160 && c <= 255) out += `\\${c.toString(8).padStart(3, "0")}`;
    else if (ch === "’" || ch === "‘") out += "'";
    else if (ch === "“" || ch === "”") out += '"';
    else out += "?";
  }
  return `${out})`;
}

export function renderPdf(lines: Line[]): Buffer {
  const pages: string[] = [];
  let ops: string[] = [];
  let y = PAGE_H - MARGIN;
  for (const l of lines) {
    for (const [i, t] of wrap(l.text, l.size).entries()) {
      const step = l.size * 1.35 + (i === 0 ? (l.gap ?? 0) : 0);
      if (y - step < MARGIN) {
        pages.push(ops.join("\n"));
        ops = [];
        y = PAGE_H - MARGIN;
      }
      y -= step;
      ops.push(`BT /${l.bold ? "F2" : "F1"} ${l.size} Tf ${MARGIN} ${y.toFixed(1)} Td ${pdfString(t)} Tj ET`);
    }
  }
  pages.push(ops.join("\n"));

  const objects: string[] = [];
  const add = (body: string) => objects.push(body); // the 1-based object number
  const catalog = add("");
  const pagesObj = add("");
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids: number[] = [];
  for (const [i, content] of pages.entries()) {
    const footer = `BT /F1 8 Tf ${MARGIN} 30 Td ${pdfString(`Page ${i + 1} of ${pages.length}`)} Tj ET`;
    const stream = `${content}\n${footer}`;
    const c = add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`));
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;

  let pdf = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets: number[] = [];
  for (const [i, body] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

const fmt = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

/** The signed agreement: answers, the exact words signed, both signatures, and how to check them. */
export function agreementPdf(v: ConsentFormView): Buffer {
  const es = v.language === "es";
  const tenant = v.signatures.find((s) => s.signerKind === "tenant");
  const owner = v.signatures.find((s) => s.signerKind === "owner");
  const lines: Line[] = [
    { text: v.title, size: 18, bold: true },
    { text: v.propertyLabel, size: 11, gap: 4 },
  ];
  if (tenant) {
    lines.push({ text: es ? "Datos del inquilino" : "Tenant's details", size: 12, bold: true, gap: 16 });
    for (const q of v.questions) {
      const a = tenant.answers[q.key];
      if (a) lines.push({ text: `${q.label.replace(/[?:¿]\s*$/, "")}: ${q.kind === "yes_no" ? (a === "yes" ? (es ? "Sí" : "Yes") : "No") : a}`, size: 10, gap: 2 });
    }
  }
  lines.push({ text: es ? "Acuerdo" : "Agreement", size: 12, bold: true, gap: 16 });
  for (const p of v.agreement.split("\n")) lines.push({ text: p, size: 10, gap: 4 });
  lines.push({ text: es ? "Firmas" : "Signatures", size: 12, bold: true, gap: 16 });
  lines.push({
    text: tenant
      ? `${es ? "Inquilino" : "Tenant"}: ${tenant.signerName}, ${fmt(tenant.signedAt)}. ${es ? "Firmado electrónicamente escribiendo su nombre y marcando \"Acepto\"." : 'Signed electronically by typing their name and ticking "I agree".'}`
      : `${es ? "Inquilino" : "Tenant"}: ${es ? "sin firmar" : "not signed yet"}`,
    size: 10,
    gap: 4,
  });
  lines.push({
    text: owner
      ? `${es ? "Propietario" : "Landlord"}: ${owner.signerName}, ${fmt(owner.signedAt)}. ${es ? "Aprobado en la aplicación." : "Approved in the app."}`
      : v.status === "declined"
        ? `${es ? "Propietario" : "Landlord"}: ${es ? "rechazado" : "declined"}${v.decidedAt ? `, ${fmt(v.decidedAt)}` : ""}.`
        : `${es ? "Propietario" : "Landlord"}: ${es ? "pendiente de aprobación" : "waiting for approval"}`,
    size: 10,
    gap: 4,
  });
  lines.push({ text: `${es ? "Registro" : "Record"} ${v.requestId} · ${es ? "formulario" : "form"} v${v.templateVersion}`, size: 8, gap: 20 });
  lines.push({ text: `${es ? "SHA-256 del texto del acuerdo" : "SHA-256 of the agreement text"}: ${v.agreementSha256}`, size: 8, gap: 2 });
  return renderPdf(lines);
}
