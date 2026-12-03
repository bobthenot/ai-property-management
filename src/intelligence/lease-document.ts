import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import type { LlmDocument } from "./llm.js";

/**
 * Loads a lease (PDF or plain text) for the lease agent. Until M2 lease
 * versions and M3 private document storage exist, the file stays on the
 * builder's machine (for example in local-data/, which git ignores). Never
 * commit a real lease.
 */
export function loadLeaseDocument(path: string, title?: string): LlmDocument {
  const ext = extname(path).toLowerCase();
  const buf = readFileSync(path);
  if (ext === ".pdf") {
    if (buf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error(`${path} is not a PDF`);
    return { title: title ?? basename(path, ext), kind: "pdf", data: buf.toString("base64") };
  }
  if (ext === ".txt" || ext === ".md") {
    return { title: title ?? basename(path, ext), kind: "text", data: buf.toString("utf8") };
  }
  throw new Error(`Unsupported lease file type ${ext}: use .pdf, .txt or .md`);
}
