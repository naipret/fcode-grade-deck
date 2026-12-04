/**
 * Maximum archive entries returned for inline ZIP file list previews.
 */
export const MAX_ARCHIVE_PREVIEW_ENTRIES = 500;

/**
 * Represents one file or directory entry inside a ZIP archive.
 */
export interface ArchiveEntryInfo {
  path: string;
  isDirectory: boolean;
  uncompressedSize: number | null;
  modifiedAt: string;
}

/**
 * Summarizes the contents and totals of a parsed ZIP archive.
 */
export interface ArchivePreviewSummary {
  entries: ArchiveEntryInfo[];
  totalEntryCount: number;
  fileCount: number;
  folderCount: number;
  totalUncompressedBytes: number;
  truncated: boolean;
}

interface JsZipEntryInternal {
  _data?: {
    uncompressedSize?: number;
  };
}

function readUncompressedSize(entry: unknown): number | null {
  if (typeof entry !== "object" || entry === null) {
    return null;
  }
  const internal = entry as JsZipEntryInternal;
  const size = internal._data?.uncompressedSize;
  return typeof size === "number" && Number.isFinite(size) && size >= 0
    ? size
    : null;
}

/**
 * Inspects a ZIP archive in memory and returns a bounded sorted list of its entries.
 *
 * @param bytes raw ZIP archive bytes
 * @param maxEntries maximum entries included in the preview list
 * @returns archive entry list and aggregate counts
 * @throws Error when the payload is not a valid ZIP archive
 */
export async function parseZipArchivePreview(
  bytes: Uint8Array,
  maxEntries: number = MAX_ARCHIVE_PREVIEW_ENTRIES,
): Promise<ArchivePreviewSummary> {
  const jszipModule = await import("jszip");
  const JSZip = jszipModule.default;
  const archive = await JSZip.loadAsync(bytes);

  const allEntries: ArchiveEntryInfo[] = [];
  let fileCount = 0;
  let folderCount = 0;
  let totalUncompressedBytes = 0;

  archive.forEach((relativePath, zipObject) => {
    const isDirectory = zipObject.dir;
    const uncompressedSize = isDirectory
      ? null
      : readUncompressedSize(zipObject);
    if (isDirectory) {
      folderCount += 1;
    } else {
      fileCount += 1;
      if (uncompressedSize !== null) {
        totalUncompressedBytes += uncompressedSize;
      }
    }
    const modifiedAt =
      zipObject.date instanceof Date && !Number.isNaN(zipObject.date.getTime())
        ? zipObject.date.toISOString().slice(0, 16).replace("T", " ")
        : "";
    allEntries.push({
      path: relativePath,
      isDirectory,
      uncompressedSize,
      modifiedAt,
    });
  });

  allEntries.sort((left, right) => left.path.localeCompare(right.path));

  const totalEntryCount = allEntries.length;
  const truncated = totalEntryCount > maxEntries;

  return {
    entries: truncated ? allEntries.slice(0, maxEntries) : allEntries,
    totalEntryCount,
    fileCount,
    folderCount,
    totalUncompressedBytes,
    truncated,
  };
}
