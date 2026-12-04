/**
 * Maximum number of bytes decoded for inline text and code previews.
 */
export const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;

/**
 * Represents decoded text content and truncation metadata for inline previewing.
 */
export interface TextPreviewResult {
  text: string;
  lines: string[];
  truncated: boolean;
  displayedBytes: number;
  totalBytes: number;
}

/**
 * Decodes raw file bytes as UTF-8 text while enforcing an upper byte limit.
 *
 * @param bytes raw file bytes
 * @param maxBytes maximum bytes to decode
 * @returns decoded text lines and truncation metrics
 */
export function decodeTextPreview(
  bytes: Uint8Array,
  maxBytes: number = MAX_TEXT_PREVIEW_BYTES,
): TextPreviewResult {
  const totalBytes = bytes.byteLength;
  const truncated = totalBytes > maxBytes;
  const slice = truncated ? bytes.subarray(0, maxBytes) : bytes;
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const text = decoder.decode(slice);
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.length === 0 ? [] : normalized.split("\n");
  return {
    text: normalized,
    lines,
    truncated,
    displayedBytes: slice.byteLength,
    totalBytes,
  };
}
