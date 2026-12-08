import { z } from "zod";

/**
 * Maintenance photos and dispatch attempts as the agent runtime reads them
 * (supabase/migrations/20261204000000_maintenance_dispatch.sql).
 */

export const DISPATCH_STATUSES = [
  "awaiting_owner",
  "sent",
  "accepted",
  "scheduled",
  "declined",
  "timed_out",
  "failed",
  "owner_declined",
  "cancelled",
] as const;
export type DispatchStatus = (typeof DISPATCH_STATUSES)[number];
export const OPEN_DISPATCH_STATUSES: DispatchStatus[] = ["awaiting_owner", "sent"];

export const DISPATCH_EVENTS = [
  "created",
  "approval_requested",
  "owner_approved",
  "owner_declined",
  "sent",
  "send_failed",
  "accepted",
  "declined",
  "timed_out",
  "cancelled",
  "tenant_notified",
  "owner_notified",
  "time_requested",
  "time_proposed",
  "time_rejected",
  "scheduled",
] as const;
export type DispatchEvent = (typeof DISPATCH_EVENTS)[number];

export const PHOTO_MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"] as const;
export type PhotoMediaType = (typeof PHOTO_MEDIA_TYPES)[number];

export const maintenancePhotoV1 = z.object({
  photoId: z.uuid(),
  objectKey: z.string(),
  mediaType: z.enum(PHOTO_MEDIA_TYPES),
  byteSize: z.number().int(),
  evidenceRef: z.string(),
  createdAt: z.string(),
});
export type MaintenancePhotoV1 = z.infer<typeof maintenancePhotoV1>;

export const maintenanceDispatchV1 = z.object({
  dispatchId: z.uuid(),
  propertyId: z.uuid(),
  requestId: z.uuid(),
  attemptNo: z.number().int(),
  contactId: z.uuid().nullable(),
  contactName: z.string(),
  method: z.enum(["sms", "email"]),
  address: z.string(),
  status: z.enum(DISPATCH_STATUSES),
  replyCode: z.string(),
  deadlineAt: z.string().nullable(),
  sentAt: z.string().nullable(),
  respondedAt: z.string().nullable(),
  visitStart: z.string().nullable(),
  visitEnd: z.string().nullable(),
  noticeHours: z.number().int().nullable(),
  createdAt: z.string(),
  version: z.number().int(),
  request: z.object({
    summary: z.string(),
    category: z.string(),
    urgency: z.enum(["routine", "urgent", "emergency"]),
    /** rule: code backs the urgency; model: only the model's reading; owner: a member set it (audit H1). */
    urgencySource: z.enum(["rule", "model", "owner"]).optional(),
    language: z.string(),
    tenantAddress: z.string(),
    spaceIds: z.array(z.string()),
    assetIds: z.array(z.string()),
    details: z.record(z.string(), z.unknown()),
    loggedAt: z.string().nullable(),
  }),
});
export type MaintenanceDispatchV1 = z.infer<typeof maintenanceDispatchV1>;
