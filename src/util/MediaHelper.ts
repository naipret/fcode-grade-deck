import type { MediaKind, MediaUploadEntry } from "../model/DomainTypes";

/**
 * Defines client-side inline preview renderer categories for attached files.
 */
export type PreviewKind =
  | "pdf"
  | "docx"
  | "spreadsheet"
  | "text"
  | "image"
  | "video"
  | "audio"
  | "archive"
  | "unsupported";

const IMAGE_EXTENSIONS: readonly string[] = [
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".avif",
  ".bmp",
];

const VIDEO_EXTENSIONS: readonly string[] = [".mp4", ".webm", ".mov"];

const AUDIO_EXTENSIONS: readonly string[] = [
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".flac",
];

const SPREADSHEET_EXTENSIONS: readonly string[] = [".xlsx", ".csv"];

const UNSUPPORTED_EXTENSIONS: readonly string[] = [
  ".pptx",
  ".ppt",
  ".doc",
  ".xls",
];

const TEXT_CODE_EXTENSIONS: readonly string[] = [
  ".txt",
  ".md",
  ".markdown",
  ".json",
  ".xml",
  ".yaml",
  ".yml",
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".py",
  ".java",
  ".c",
  ".cpp",
  ".cc",
  ".h",
  ".hpp",
  ".cs",
  ".go",
  ".rs",
  ".sql",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".bat",
  ".log",
  ".ini",
  ".toml",
  ".env",
  ".gitignore",
  ".vue",
  ".svelte",
  ".php",
  ".rb",
  ".kt",
  ".swift",
  ".dart",
  ".r",
];

const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const XLSX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".docx": DOCX_MIME_TYPE,
  ".xlsx": XLSX_MIME_TYPE,
  ".csv": "text/csv",
  ".zip": "application/zip",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".json": "application/json",
  ".xml": "application/xml",
  ".yaml": "application/x-yaml",
  ".yml": "application/x-yaml",
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".jsx": "text/javascript",
  ".py": "text/x-python",
  ".java": "text/x-java-source",
  ".c": "text/x-c",
  ".cpp": "text/x-c++src",
  ".h": "text/x-c",
  ".hpp": "text/x-c++hdr",
  ".cs": "text/x-csharp",
  ".go": "text/x-go",
  ".rs": "text/x-rustsrc",
  ".sql": "application/sql",
  ".sh": "text/x-shellscript",
  ".log": "text/plain",
};

const GENERIC_BINARY_MIMES = new Set<string>([
  "application/octet-stream",
  "binary/octet-stream",
]);

const TEXT_APPLICATION_MIMES = new Set<string>([
  "application/json",
  "application/xml",
  "application/javascript",
  "application/typescript",
  "application/x-yaml",
  "application/yaml",
  "application/sql",
]);

const ACTIVE_DOCUMENT_EXTENSIONS: readonly string[] = [
  ".svg",
  ".html",
  ".htm",
  ".xhtml",
  ".xml",
];

const ACTIVE_DOCUMENT_MIMES = new Set<string>([
  "image/svg+xml",
  "text/html",
  "application/xhtml+xml",
  "application/xml",
  "text/xml",
]);

function normalizeMimeBase(mimeType: string): string {
  const semiIndex = mimeType.indexOf(";");
  const base = semiIndex >= 0 ? mimeType.slice(0, semiIndex) : mimeType;
  return base.trim().toLowerCase();
}

function extractLowerExtension(fileName: string): string {
  const trimmed = fileName.trim().toLowerCase();
  const lastSlash = Math.max(
    trimmed.lastIndexOf("/"),
    trimmed.lastIndexOf("\\"),
  );
  const baseName = lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;
  const dotIndex = baseName.lastIndexOf(".");
  if (dotIndex < 0) {
    return "";
  }
  return baseName.slice(dotIndex);
}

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
  const ext = extractLowerExtension(fileName);
  const lowerMime = normalizeMimeBase(resolveMimeType(fileName, mimeType));

  if (ext === ".pdf" || lowerMime === "application/pdf") {
    return "pdf";
  }
  if (IMAGE_EXTENSIONS.includes(ext) || lowerMime.startsWith("image/")) {
    return "image";
  }
  if (VIDEO_EXTENSIONS.includes(ext) || lowerMime.startsWith("video/")) {
    return "video";
  }
  if (fileName.trim().length > 0) {
    return "binary";
  }
  if (externalUrl.trim().length > 0) {
    return "link";
  }
  return "none";
}

/**
 * Resolves a standard MIME type from a file name when the browser omits File.type or reports a generic binary stream.
 *
 * @param fileName attached file name
 * @param providedMimeType browser-reported or server-reported MIME type
 * @returns non-empty MIME type string
 */
export function resolveMimeType(
  fileName: string,
  providedMimeType: string,
): string {
  const trimmed = providedMimeType.trim();
  const mimeBase = normalizeMimeBase(trimmed);
  const ext = extractLowerExtension(fileName);
  if (ext === ".ts" && mimeBase.startsWith("video/")) {
    return "text/typescript";
  }
  if (trimmed.length > 0 && !GENERIC_BINARY_MIMES.has(mimeBase)) {
    return trimmed;
  }
  const mapped = MIME_BY_EXTENSION[ext];
  if (mapped !== undefined) {
    return mapped;
  }
  if (TEXT_CODE_EXTENSIONS.includes(ext)) {
    return "text/plain";
  }
  return "application/octet-stream";
}

/**
 * Determines which client-side preview renderer should handle an attached file.
 *
 * @param fileName attached file name
 * @param mimeType resolved or reported MIME type
 * @returns preview renderer category
 */
export function resolvePreviewKind(
  fileName: string,
  mimeType: string,
): PreviewKind {
  const ext = extractLowerExtension(fileName);
  const mimeBase = normalizeMimeBase(resolveMimeType(fileName, mimeType));

  if (UNSUPPORTED_EXTENSIONS.includes(ext)) {
    return "unsupported";
  }
  if (ext === ".pdf" || mimeBase === "application/pdf") {
    return "pdf";
  }
  if (ext === ".docx" || mimeBase === DOCX_MIME_TYPE) {
    return "docx";
  }
  if (
    SPREADSHEET_EXTENSIONS.includes(ext) ||
    mimeBase === XLSX_MIME_TYPE ||
    mimeBase === "text/csv"
  ) {
    return "spreadsheet";
  }
  if (
    ext === ".zip" ||
    mimeBase === "application/zip" ||
    mimeBase === "application/x-zip-compressed"
  ) {
    return "archive";
  }
  return resolveMediaOrTextPreviewKind(ext, mimeBase);
}

function resolveMediaOrTextPreviewKind(
  ext: string,
  mimeBase: string,
): PreviewKind {
  if (IMAGE_EXTENSIONS.includes(ext) || mimeBase.startsWith("image/")) {
    return "image";
  }
  if (VIDEO_EXTENSIONS.includes(ext) || mimeBase.startsWith("video/")) {
    return "video";
  }
  if (AUDIO_EXTENSIONS.includes(ext) || mimeBase.startsWith("audio/")) {
    return "audio";
  }
  if (
    TEXT_CODE_EXTENSIONS.includes(ext) ||
    mimeBase.startsWith("text/") ||
    TEXT_APPLICATION_MIMES.has(mimeBase)
  ) {
    return "text";
  }
  return "unsupported";
}

/**
 * Checks whether an attached file is an SVG image so it is rendered strictly through an image element.
 *
 * @param fileName attached file name
 * @param mimeType resolved or reported MIME type
 * @returns true when the file is SVG
 */
export function isSvgMedia(fileName: string, mimeType: string): boolean {
  const ext = extractLowerExtension(fileName);
  const mimeBase = normalizeMimeBase(resolveMimeType(fileName, mimeType));
  return ext === ".svg" || mimeBase === "image/svg+xml";
}

/**
 * Checks whether an attached file is safe to open directly in a same-origin browser tab via a blob URL.
 *
 * @param fileName attached file name
 * @param mimeType resolved or reported MIME type
 * @returns false for active document formats such as SVG, HTML, and XML
 */
export function canOpenMediaInNewTab(
  fileName: string,
  mimeType: string,
): boolean {
  const ext = extractLowerExtension(fileName);
  const mimeBase = normalizeMimeBase(resolveMimeType(fileName, mimeType));
  return (
    !ACTIVE_DOCUMENT_EXTENSIONS.includes(ext) &&
    !ACTIVE_DOCUMENT_MIMES.has(mimeBase)
  );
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
