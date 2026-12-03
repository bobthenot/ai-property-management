import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";

import type { MediaRef } from "../../integrations/channels/types.js";
import {
  PHOTO_MEDIA_TYPES,
  maintenancePhotoV1,
  type MaintenancePhotoV1,
  type PhotoMediaType,
} from "../../integrations/contracts/maintenance-dispatch.js";
import { call, type AgentClient } from "../../integrations/supabase/agent-db.js";
import type { LlmImage } from "../llm.js";
import { photoRef } from "./intake.js";

/**
 * Photos tenants text in (MMS).
 *
 *   1. download   the provider's media URL, once, as soon as the text arrives
 *                 (Telnyx keeps inbound media for a limited time)
 *   2. look       the maintenance agent sees the image (Claude vision) to judge
 *                 what is wrong and how urgent it is
 *   3. store      private bucket maintenance-photos + a maintenance_photos row,
 *                 once the request exists
 *   4. share      maintenance people get a short-lived signed link
 *
 * The evidence ref on the proposal (evidence:sms_media/...) is the same one
 * the intake records, so a photo is stored once per request.
 */

export const PHOTO_BUCKET = "maintenance-photos";
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
/** At most this many photos are taken from one text. */
export const MAX_PHOTOS_PER_TEXT = 5;

/** Media types Claude can look at. HEIC is stored but not shown to the model. */
const VISION_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

export interface DownloadedPhoto {
  evidenceRef: string;
  mediaType: PhotoMediaType;
  bytes: Buffer;
  sha256: string;
}

export interface MediaFetcher {
  fetch(m: MediaRef): Promise<{ bytes: Buffer; contentType: string }>;
}

/**
 * Downloads provider media over HTTPS. Tries without credentials first (Telnyx
 * inbound media URLs are pre-signed) and retries with the API key as a bearer
 * token only if the provider answers 401 or 403.
 */
export class HttpMediaFetcher implements MediaFetcher {
  constructor(
    private readonly opts: { bearerToken?: string; maxBytes?: number; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
  ) {}

  async fetch(m: MediaRef): Promise<{ bytes: Buffer; contentType: string }> {
    const url = new URL(m.url);
    if (url.protocol !== "https:") throw new Error("media URL must be https");
    const f = this.opts.fetchImpl ?? fetch;
    const get = (auth: boolean) =>
      f(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000),
        ...(auth && this.opts.bearerToken ? { headers: { Authorization: `Bearer ${this.opts.bearerToken}` } } : {}),
      });
    let res = await get(false);
    if ((res.status === 401 || res.status === 403) && this.opts.bearerToken) res = await get(true);
    if (!res.ok) throw new Error(`media download failed: HTTP ${res.status}`);
    const max = this.opts.maxBytes ?? MAX_PHOTO_BYTES;
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > max) throw new Error("media too large");
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > max) throw new Error("media too large");
    if (bytes.length === 0) throw new Error("media empty");
    const contentType = (res.headers.get("content-type") ?? m.contentType).split(";")[0]!.trim().toLowerCase();
    return { bytes, contentType };
  }
}

/** Sniffs the image type from its first bytes, so a mislabelled file can't pass as an image. */
export function sniffImageType(bytes: Buffer): PhotoMediaType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString("latin1"))) return "image/gif";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString("latin1") === "ftyp") {
    const brand = bytes.subarray(8, 12).toString("latin1");
    if (/^(heic|heix|hevc|hevx)$/.test(brand)) return "image/heic";
    if (/^(mif1|msf1|heif)$/.test(brand)) return "image/heif";
  }
  return null;
}

/** Downloads the images on one text. Failures are reported, never thrown: the text is still answered. */
export async function downloadPhotos(
  media: MediaRef[],
  fetcher: MediaFetcher,
): Promise<{ photos: DownloadedPhoto[]; failures: string[] }> {
  const photos: DownloadedPhoto[] = [];
  const failures: string[] = [];
  for (const m of media.filter((x) => x.contentType.startsWith("image/")).slice(0, MAX_PHOTOS_PER_TEXT)) {
    const ref = photoRef(m);
    if (!ref) continue;
    try {
      const { bytes } = await fetcher.fetch(m);
      const mediaType = sniffImageType(bytes);
      if (!mediaType || !(PHOTO_MEDIA_TYPES as readonly string[]).includes(mediaType)) {
        failures.push("not a supported image");
        continue;
      }
      photos.push({ evidenceRef: ref, mediaType, bytes, sha256: createHash("sha256").update(bytes).digest("hex") });
    } catch (err) {
      failures.push(err instanceof Error ? err.message : "download failed");
    }
  }
  return { photos, failures };
}

/** The photos Claude can look at, as base64 image blocks. */
export function visionImages(photos: DownloadedPhoto[]): LlmImage[] {
  return photos
    .filter((p) => VISION_TYPES.has(p.mediaType))
    .map((p) => ({ mediaType: p.mediaType as LlmImage["mediaType"], data: p.bytes.toString("base64") }));
}

export interface PhotoStore {
  /** Stores a photo for a request (idempotent on its evidence ref). */
  save(requestId: string, photo: DownloadedPhoto): Promise<MaintenancePhotoV1>;
  list(requestId: string): Promise<MaintenancePhotoV1[]>;
  /** A short-lived link to the photo, for a maintenance person or the owner. */
  signedUrl(objectKey: string, expiresInSeconds: number): Promise<string>;
}

export class SupabasePhotoStore implements PhotoStore {
  constructor(
    private readonly db: AgentClient,
    private readonly workspaceId: string,
    private readonly propertyId: string,
  ) {}

  async save(requestId: string, photo: DownloadedPhoto): Promise<MaintenancePhotoV1> {
    const existing = (await this.list(requestId)).find((p) => p.evidenceRef === photo.evidenceRef);
    if (existing) return existing;
    const photoId = randomUUID();
    const key = `${this.workspaceId}/${this.propertyId}/${requestId}/${photoId}`;
    const up = await this.db.storage.from(PHOTO_BUCKET).upload(key, photo.bytes, { contentType: photo.mediaType, upsert: false });
    if (up.error) throw new Error(`photo upload failed: ${up.error.message}`);
    const row = await call(this.db, "agent_save_maintenance_photo", {
      p_property_id: this.propertyId,
      p_request_id: requestId,
      p_photo: { photoId, mediaType: photo.mediaType, byteSize: photo.bytes.length, sha256: photo.sha256, evidenceRef: photo.evidenceRef },
    });
    return maintenancePhotoV1.parse(row);
  }

  async list(requestId: string): Promise<MaintenancePhotoV1[]> {
    const rows = await call(this.db, "agent_maintenance_photos", { p_property_id: this.propertyId, p_request_id: requestId });
    return z.array(maintenancePhotoV1).parse(rows);
  }

  async signedUrl(objectKey: string, expiresInSeconds: number): Promise<string> {
    const { data, error } = await this.db.storage.from(PHOTO_BUCKET).createSignedUrl(objectKey, expiresInSeconds);
    if (error || !data) throw new Error(`signed URL failed: ${error?.message ?? "no data"}`);
    return data.signedUrl;
  }
}

/** For tests and dry runs. */
export class InMemoryPhotoStore implements PhotoStore {
  readonly photos = new Map<string, MaintenancePhotoV1[]>();
  readonly bytes = new Map<string, Buffer>();

  async save(requestId: string, photo: DownloadedPhoto): Promise<MaintenancePhotoV1> {
    const list = this.photos.get(requestId) ?? [];
    const existing = list.find((p) => p.evidenceRef === photo.evidenceRef);
    if (existing) return existing;
    const photoId = randomUUID();
    const row: MaintenancePhotoV1 = {
      photoId,
      objectKey: `ws/prop/${requestId}/${photoId}`,
      mediaType: photo.mediaType,
      byteSize: photo.bytes.length,
      evidenceRef: photo.evidenceRef,
      createdAt: new Date().toISOString(),
    };
    list.push(row);
    this.photos.set(requestId, list);
    this.bytes.set(row.objectKey, photo.bytes);
    return row;
  }

  async list(requestId: string): Promise<MaintenancePhotoV1[]> {
    return [...(this.photos.get(requestId) ?? [])];
  }

  async signedUrl(objectKey: string, expiresInSeconds: number): Promise<string> {
    return `https://storage.invalid/${objectKey}?expires=${expiresInSeconds}`;
  }
}
