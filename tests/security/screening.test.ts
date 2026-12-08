import { beforeAll, describe, expect, it } from "vitest";

import { createProperty } from "@/modules/records";
import {
  consent,
  decideApplication,
  documentUrl,
  evaluateApplication,
  getApplication,
  openVacancy,
  publicVacancy,
  publishCriteria,
  saveAnswers,
  saveCriteria,
  setFact,
  startApplication,
  submit,
  uploadDocument,
  viewApplication,
  type CriteriaSet,
} from "@/modules/screening";

import { anonClient, createTestUser, createWorkspace, grant, signIn, type UserClient } from "../support/local";

/**
 * Applicant screening through the real Data API and Storage: an applicant
 * with no account applies with only a link, uploads a document under the
 * reservation policy, and the owner checks and decides. All data synthetic.
 */
let owner: UserClient;
let outsider: UserClient;
let propertyId: string;
const meta = () => ({ correlationId: crypto.randomUUID() });

const criteria: CriteriaSet = {
  requiredDocuments: ["photo_id"],
  criteria: [
    { key: "income", label: "Household income is at least 3 times the rent", kind: "income_multiple", multiple: 3, onFail: "conditions" },
    { key: "occupants", label: "No more than 2 people", kind: "max_occupants", max: 2, onFail: "deny" },
  ],
  conditions: [{ kind: "guarantor", label: "A guarantor" }],
};

beforeAll(async () => {
  const [o, x] = await Promise.all([createTestUser("screen-owner"), createTestUser("screen-outsider")]);
  const ws = (await createWorkspace("Screening")).id;
  const other = (await createWorkspace("Other")).id;
  await grant(ws, o, "owner", "Owner (test)");
  await grant(other, x, "owner", "Outsider (test)");
  owner = await signIn(o);
  outsider = await signIn(x);
  const p = await createProperty(owner, ws, {
    label: "Shared house (synthetic)", jurisdictionCode: "ES-AN", currency: "EUR", timezone: "Europe/Madrid", managementMode: "not_recorded",
  }, { ...meta(), idempotencyKey: crypto.randomUUID() });
  propertyId = p.id;
});

describe("applicant screening end to end", () => {
  it("a criteria set naming a protected attribute is refused before it is saved", async () => {
    await expect(saveCriteria(owner, propertyId, { ...criteria, criteria: [{ key: "x", label: "x", kind: "fact_yes_no", fact: "has_children", passIf: false, onFail: "deny" }] }, meta()))
      .rejects.toMatchObject({ code: "invalid_criteria" });
  });

  it("applies with a link, uploads, and the owner decides", async () => {
    const draft = await saveCriteria(owner, propertyId, criteria, meta());
    await publishCriteria(owner, draft.id, meta());
    const { token: vacancyToken } = await openVacancy(owner, { propertyId, spaceId: null, label: "Room 1", monthlyRentMinor: 60000, availableFrom: "2027-01-01" }, meta());

    const anon = anonClient();
    expect((await publicVacancy(anon, vacancyToken))?.criteria.criteria).toHaveLength(2);
    expect(await publicVacancy(anon, "x".repeat(43))).toBeNull();
    const token = await startApplication(anon, vacancyToken, { fullName: "Pat Example", phone: "+34600000001", email: "", language: "en" });
    await saveAnswers(anon, token, { household_monthly_income: 150000, occupants: 2 });
    await expect(submit(anon, token)).rejects.toMatchObject({ code: "application_incomplete" });

    const file = new File([Buffer.from("%PDF-1.4 synthetic id")], "id.pdf", { type: "application/pdf" });
    await uploadDocument(anon, token, "photo_id", file);
    let view = (await viewApplication(anon, token))!;
    expect(view.documents).toHaveLength(1);
    // Anon can't read the stored file back, or list applications.
    expect((await anon.from("applications").select("id")).data ?? []).toHaveLength(0);
    const leaked = await anon.storage.from("application-documents").list(`${view.id}`);
    expect(leaked.data ?? []).toHaveLength(0);

    await consent(anon, token, view, "Pat Example");
    await submit(anon, token);

    // Another workspace sees nothing.
    expect((await outsider.from("applications").select("id").eq("id", view.id)).data).toHaveLength(0);

    const app = await getApplication(owner, view.id);
    expect(app.status).toBe("submitted");
    expect(await documentUrl(owner, app.documents[0]!.objectKey)).toMatch(/^http/);
    await setFact(owner, app.id, { name: "household_monthly_income", value: 150000, confirm: true }, meta());
    await setFact(owner, app.id, { name: "occupants", value: 2, confirm: true }, meta());
    await evaluateApplication(owner, app.id, "2026-12-10", meta());
    const checked = await getApplication(owner, app.id);
    expect(checked.evaluation?.recommendation).toBe("approve_with_conditions");

    await expect(decideApplication(owner, app.id, { outcome: "deny", reasonKeys: ["occupants"] }, meta())).rejects.toMatchObject({ code: "reason_not_a_failed_criterion" });
    await decideApplication(owner, app.id, { outcome: "approve_with_conditions", reasonKeys: ["income"], conditions: ["guarantor"] }, meta());

    view = (await viewApplication(anon, token))!;
    expect(view.status).toBe("decided");
    expect(view.notices[0]?.body).toContain("A guarantor");
  });
});
