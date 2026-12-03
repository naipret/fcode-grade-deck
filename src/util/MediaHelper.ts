import type { MediaKind, MediaUploadEntry } from "../model/DomainTypes";

const IMAGE_EXTENSIONS: readonly string[] = [
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
];

const VIDEO_EXTENSIONS: readonly string[] = [".mp4", ".webm", ".mov"];

/**
 * Reads a media entry's file payload only when the transport is ready to persist or send it.
 *
 * @param entry media metadata and optional file or byte payload
 * @returns media bytes
 * @throws Error when the entry contains no payload
 */
export async function readMediaUploadBytes(
  entry: MediaUploadEntry,
): Promise<Uint8Array> {
  if (entry.bytes !== undefined) {
    return entry.bytes;
  }
  if (entry.file !== undefined) {
    return new Uint8Array(await entry.file.arrayBuffer());
  }
  throw new Error(`Media payload missing for item ${entry.itemId}.`);
}

/**
 * Classifies a submission's media type from file name, MIME type, and external URL.
 *
 * @param fileName attached file name or empty string
 * @param mimeType detected MIME type or empty string
 * @param externalUrl optional external submission link
 * @returns resolved MediaKind classification
 */
export function detectMediaKind(
  fileName: string,
  mimeType: string,
  externalUrl: string,
): MediaKind {
  const lowerName = fileName.trim().toLowerCase();
  const lowerMime = mimeType.trim().toLowerCase();

  if (lowerName.endsWith(".pdf") || lowerMime === "application/pdf") {
    return "pdf";
  }
  if (
    IMAGE_EXTENSIONS.some((ext) => lowerName.endsWith(ext)) ||
    lowerMime.startsWith("image/")
  ) {
    return "image";
  }
  if (
    VIDEO_EXTENSIONS.some((ext) => lowerName.endsWith(ext)) ||
    lowerMime.startsWith("video/")
  ) {
    return "video";
  }
  if (lowerName.length > 0) {
    return "binary";
  }
  if (externalUrl.trim().length > 0) {
    return "link";
  }
  return "none";
}

/**
 * Resolves a standard MIME type from a file name when the browser omits File.type.
 *
 * @param fileName attached file name
 * @param providedMimeType browser-reported MIME type
 * @returns non-empty MIME type string
 */
export function resolveMimeType(
  fileName: string,
  providedMimeType: string,
): string {
  const trimmed = providedMimeType.trim();
  if (trimmed.length > 0) {
    return trimmed;
  }
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".pdf")) {
    return "application/pdf";
  }
  if (lower.endsWith(".png")) {
    return "image/png";
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (lower.endsWith(".webp")) {
    return "image/webp";
  }
  if (lower.endsWith(".mp4")) {
    return "video/mp4";
  }
  if (lower.endsWith(".webm")) {
    return "video/webm";
  }
  return "application/octet-stream";
}

/**
 * Formats a byte length into a concise human-readable unit string.
 *
 * @param byteLength non-negative byte size
 * @returns formatted size string such as 124 KB or 2.4 MB
 */
export function formatByteSize(byteLength: number): string {
  if (byteLength < 1024) {
    return `${String(byteLength)} B`;
  }
  const kilobytes = byteLength / 1024;
  if (kilobytes < 1024) {
    return `${kilobytes.toFixed(1)} KB`;
  }
  const megabytes = kilobytes / 1024;
  return `${megabytes.toFixed(2)} MB`;
}
