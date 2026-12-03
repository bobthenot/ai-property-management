import { apiRoute } from "@/lib/api/handler";
import { DomainError } from "@/modules/governance";
import { MAX_DOCUMENT_BYTES, getProperty, uploadLease } from "@/modules/records";

/** Upload a lease (multipart: file, tenancyLabel, title). Same-origin only. */
export const POST = apiRoute({ params: ["workspaceId", "propertyId"], mutation: true }, async ({ request, supabase, params, correlationId }) => {
  await getProperty(supabase, params.workspaceId, params.propertyId);
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("multipart/form-data")) throw new DomainError(415, "unsupported_media_type");
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_DOCUMENT_BYTES + 64 * 1024) throw new DomainError(413, "payload_too_large");
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new DomainError(400, "invalid_form");
  }
  const file = form.get("file");
  const tenancyLabel = String(form.get("tenancyLabel") ?? "").trim();
  const title = String(form.get("title") ?? "").trim();
  if (!(file instanceof File)) throw new DomainError(422, "validation_failed", { fields: { file: "Choose a lease file." } });
  if (!tenancyLabel || tenancyLabel.length > 120) {
    throw new DomainError(422, "validation_failed", { fields: { tenancyLabel: "Name the tenancy, for example \"Unit 3, 2026\"." } });
  }
  const result = await uploadLease(supabase, params.propertyId, { file, tenancyLabel, ...(title ? { title: title.slice(0, 200) } : {}) }, { correlationId });
  return { status: result.duplicate ? 200 : 201, body: result };
});
