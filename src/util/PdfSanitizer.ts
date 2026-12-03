const PDF_MAGIC_BYTES: readonly number[] = [0x25, 0x50, 0x44, 0x46, 0x2d];
const MAX_PDF_HEADER_SCAN_BYTES = 4096;

/**
 * Finds the byte index of the first %PDF- signature near the start of a buffer.
 *
 * @param bytes raw file bytes
 * @returns zero-based byte offset of %PDF- or -1 when absent
 */
export function findPdfHeaderOffset(bytes: Uint8Array): number {
  const scanLimit = Math.min(bytes.length, MAX_PDF_HEADER_SCAN_BYTES);
  const signatureLength = PDF_MAGIC_BYTES.length;
  if (scanLimit < signatureLength) {
    return -1;
  }
  for (
    let startOffset = 0;
    startOffset <= scanLimit - signatureLength;
    startOffset += 1
  ) {
    if (matchesPdfSignatureAt(bytes, startOffset)) {
      return startOffset;
    }
  }
  return -1;
}

function matchesPdfSignatureAt(bytes: Uint8Array, offset: number): boolean {
  for (let index = 0; index < PDF_MAGIC_BYTES.length; index += 1) {
    if (bytes[offset + index] !== PDF_MAGIC_BYTES[index]) {
      return false;
    }
  }
  return true;
}

/**
 * Strips any leading garbage, BOM, or newline bytes appearing before %PDF-.
 *
 * @param bytes raw PDF byte array
 * @returns clean Uint8Array starting at %PDF-, or original bytes when signature is already at index 0 or missing
 */
export function sanitizePdfBytes(bytes: Uint8Array): Uint8Array {
  const headerOffset = findPdfHeaderOffset(bytes);
  if (headerOffset <= 0) {
    return bytes;
  }
  return bytes.slice(headerOffset);
}

/**
 * Determines whether a media file represents a PDF document.
 *
 * @param fileName original file name
 * @param mimeType detected MIME type
 * @returns true when the file extension or MIME type indicates PDF
 */
export function isPdfMedia(fileName: string, mimeType: string): boolean {
  const lowerName = fileName.trim().toLowerCase();
  const lowerMime = mimeType.trim().toLowerCase();
  return lowerName.endsWith(".pdf") || lowerMime === "application/pdf";
}
