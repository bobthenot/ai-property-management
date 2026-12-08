import { NextResponse, type NextRequest } from "next/server";

import { createAnonClient } from "@/lib/supabase/anon";
import { addPerson, applicantQuestions, consent, parseAnswer, requestAccommodation, saveAnswers, submit, uploadDocument, viewApplication, withdraw } from "@/modules/screening";

/**
 * The applicant's form posts. Plain HTML forms, POST only (link scanners
 * open every GET), each redirecting back to the application page.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string; action: string }> }) {
  const { token, action } = await params;
  const back = (m: string) => NextResponse.redirect(new URL(`/a/${encodeURIComponent(token)}?m=${m}`, request.url), 303);
  const client = createAnonClient();
  const view = await viewApplication(client, token).catch(() => null);
  if (!view) return NextResponse.redirect(new URL(`/a/${encodeURIComponent(token)}`, request.url), 303);
  const form = await request.formData();
  const text = (k: string, max: number) => String(form.get(k) ?? "").trim().slice(0, max);
  try {
    switch (action) {
      case "answers": {
        const answers: Record<string, number | boolean | string[]> = {};
        for (const q of applicantQuestions(view.vacancy.criteria, view.language)) {
          const raw = form.get(q.fact);
          if (raw === null || String(raw).trim() === "" && q.kind !== "dates") continue;
          const v = parseAnswer(q, String(raw));
          if (v === undefined) return back("invalid");
          answers[q.fact] = v;
        }
        await saveAnswers(client, token, answers);
        return back("saved");
      }
      case "person": {
        const role = form.get("role") === "guarantor" ? "guarantor" : "co_applicant";
        const name = text("fullName", 120);
        if (!name) return back("invalid");
        await addPerson(client, token, role, name);
        return back("saved");
      }
      case "upload": {
        const file = form.get("file");
        const docType = text("docType", 60);
        if (!(file instanceof File) || !/^[a-z][a-z0-9_]{0,59}$/.test(docType)) return back("invalid");
        await uploadDocument(client, token, docType, file);
        return back("uploaded");
      }
      case "consent": {
        const name = text("typedName", 120);
        if (!name || form.get("agree") !== "yes") return back("invalid");
        await consent(client, token, view, name);
        return back("saved");
      }
      case "submit":
        await submit(client, token);
        return back("submitted");
      case "withdraw":
        await withdraw(client, token);
        return back("saved");
      case "accommodation": {
        const note = text("note", 2000);
        if (!note) return back("invalid");
        await requestAccommodation(client, token, note);
        return back("saved");
      }
      default:
        return NextResponse.json({ error: { code: "not_found" } }, { status: 404 });
    }
  } catch (err) {
    const code = (err as { code?: string }).code ?? "error";
    return back(["application_incomplete", "unsupported_file_type", "file_too_large"].includes(code) ? code : code.startsWith("invalid") ? "invalid" : "error");
  }
}
