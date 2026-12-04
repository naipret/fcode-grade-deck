import type { SubmissionItem } from "../model/DomainTypes";

/**
 * Result of matching uploaded media files against submission items.
 */
export interface FileMatchResult<T extends { name: string }> {
  matched: { itemId: string; file: T }[];
  unmatchedFiles: T[];
  unmatchedItemIds: string[];
}

/**
 * Normalizes a string by removing Vietnamese diacritics, stripping punctuation, and collapsing whitespace.
 *
 * @param value raw file name, stem, or identifier
 * @returns lowercase ASCII alphanumeric token string
 */
export function normalizeForMatching(value: string): string {
  const withoutExtension = stripExtension(value.trim());
  const replacedVietnameseD = withoutExtension
    .replaceAll("\u0111", "d")
    .replaceAll("\u0110", "d");
  const decomposed = replacedVietnameseD.normalize("NFD");
  const withoutCombiningMarks = decomposed.replaceAll(/[\u0300-\u036f]/g, "");
  const normalizedDashes = withoutCombiningMarks
    .replaceAll("\u2013", " ")
    .replaceAll("\u2014", " ")
    .replaceAll("&", " ");
  return normalizedDashes
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, " ")
    .trim();
}

function stripExtension(fileName: string): string {
  const lastDot = fileName.lastIndexOf(".");
  if (lastDot <= 0) {
    return fileName;
  }
  return fileName.slice(0, lastDot);
}

function compactToken(value: string): string {
  return normalizeForMatching(value).replaceAll(" ", "");
}

function extractLeadingIdToken(value: string): string {
  const normalized = normalizeForMatching(value);
  const firstSpace = normalized.indexOf(" ");
  if (firstSpace <= 0) {
    return normalized;
  }
  return normalized.slice(0, firstSpace);
}

/**
 * Matches uploaded media files to submission items using fileReference, exact normalized stem, ID prefix, or name match.
 *
 * @param items configured submission items
 * @param files uploaded files carrying at least a name property
 * @returns matched item-file pairs, unmatched files, and unmatched item identifiers
 */
export function matchFilesToItems<T extends { name: string }>(
  items: readonly SubmissionItem[],
  files: readonly T[],
): FileMatchResult<T> {
  const matched: { itemId: string; file: T }[] = [];
  const usedItemIds = new Set<string>();
  const usedFileIndices = new Set<number>();

  const matchStrategies: ((
    item: SubmissionItem,
    fileName: string,
  ) => boolean)[] = [
    matchesExactFileName,
    matchesNormalizedReference,
    matchesIdPrefix,
    matchesNormalizedName,
  ];

  for (const strategy of matchStrategies) {
    applyStrategyPass(
      items,
      files,
      strategy,
      usedItemIds,
      usedFileIndices,
      matched,
    );
  }

  const unmatchedFiles = files.filter(
    (_file, index) => !usedFileIndices.has(index),
  );
  const unmatchedItemIds = items
    .filter((item) => !usedItemIds.has(item.id))
    .map((item) => item.id);

  return { matched, unmatchedFiles, unmatchedItemIds };
}

function applyStrategyPass<T extends { name: string }>(
  items: readonly SubmissionItem[],
  files: readonly T[],
  predicate: (item: SubmissionItem, fileName: string) => boolean,
  usedItemIds: Set<string>,
  usedFileIndices: Set<number>,
  matched: { itemId: string; file: T }[],
): void {
  for (let fileIndex = 0; fileIndex < files.length; fileIndex += 1) {
    if (usedFileIndices.has(fileIndex)) {
      continue;
    }
    const file = files[fileIndex];
    if (file === undefined) {
      continue;
    }
    const candidate = items.find(
      (item) => !usedItemIds.has(item.id) && predicate(item, file.name),
    );
    if (candidate !== undefined) {
      usedItemIds.add(candidate.id);
      usedFileIndices.add(fileIndex);
      matched.push({ itemId: candidate.id, file });
    }
  }
}

function matchesExactFileName(item: SubmissionItem, fileName: string): boolean {
  const ref = item.fileReference.trim();
  if (ref.length === 0) {
    return false;
  }
  const refBase = extractBaseFileName(ref).toLowerCase();
  const fileBase = extractBaseFileName(fileName).toLowerCase();
  return refBase === fileBase;
}

function matchesNormalizedReference(
  item: SubmissionItem,
  fileName: string,
): boolean {
  const ref = item.fileReference.trim();
  if (ref.length === 0) {
    return false;
  }
  const refCompact = compactToken(extractBaseFileName(ref));
  const fileCompact = compactToken(extractBaseFileName(fileName));
  return refCompact.length > 0 && refCompact === fileCompact;
}

function matchesIdPrefix(item: SubmissionItem, fileName: string): boolean {
  const idToken = compactToken(item.id);
  if (idToken.length < 2) {
    return false;
  }
  const fileCompact = compactToken(extractBaseFileName(fileName));
  const leadingToken = extractLeadingIdToken(extractBaseFileName(fileName));
  if (leadingToken === idToken) {
    return true;
  }
  return fileCompact.startsWith(idToken);
}

function matchesNormalizedName(
  item: SubmissionItem,
  fileName: string,
): boolean {
  const nameCompact = compactToken(item.name);
  if (nameCompact.length < 3) {
    return false;
  }
  const fileCompact = compactToken(extractBaseFileName(fileName));
  return fileCompact.includes(nameCompact);
}

function extractBaseFileName(pathOrName: string): string {
  const normalized = pathOrName.replaceAll("\\", "/");
  const lastSlash = normalized.lastIndexOf("/");
  if (lastSlash === -1) {
    return normalized;
  }
  return normalized.slice(lastSlash + 1);
}

/**
 * Filters a selected directory file list to files located directly inside the chosen root folder.
 *
 * @param files files returned by a directory picker or file input
 * @returns files directly inside the selected folder, excluding nested subdirectories
 */
export function filterDirectFolderFiles<
  T extends { name: string; webkitRelativePath?: string },
>(files: readonly T[]): T[] {
  return files.filter((file) => {
    const relativePath = (file.webkitRelativePath ?? "").trim();
    if (relativePath.length === 0) {
      return true;
    }
    const segments = relativePath
      .replaceAll("\\", "/")
      .split("/")
      .filter((segment) => segment.length > 0);
    return segments.length <= 2;
  });
}

/**
 * Extracts the display name of the selected root folder from directory picker files.
 *
 * @param files files returned by a directory picker
 * @returns root folder name or empty string when relative paths are unavailable
 */
export function extractSelectedFolderName(
  files: readonly { webkitRelativePath?: string }[],
): string {
  for (const file of files) {
    const relativePath = (file.webkitRelativePath ?? "").trim();
    if (relativePath.length === 0) {
      continue;
    }
    const normalized = relativePath.replaceAll("\\", "/");
    const firstSlash = normalized.indexOf("/");
    if (firstSlash > 0) {
      return normalized.slice(0, firstSlash);
    }
  }
  return "";
}

/**
 * Matches files directly inside a selected folder strictly against each item's mapped fileReference filename.
 *
 * @param items configured submission items with fileReference values
 * @param folderFiles files returned from a folder picker
 * @returns matched item-file pairs, unmatched direct folder files, and unmatched item identifiers
 */
export function matchFolderFilesByReference<
  T extends { name: string; webkitRelativePath?: string },
>(
  items: readonly SubmissionItem[],
  folderFiles: readonly T[],
): FileMatchResult<T> {
  const directFiles = filterDirectFolderFiles(folderFiles);
  const fileByLowerName = new Map<string, { file: T; index: number }>();

  for (let index = 0; index < directFiles.length; index += 1) {
    const file = directFiles[index];
    if (file === undefined) {
      continue;
    }
    const key = extractBaseFileName(file.name).toLowerCase();
    if (!fileByLowerName.has(key)) {
      fileByLowerName.set(key, { file, index });
    }
  }

  const matched: { itemId: string; file: T }[] = [];
  const usedFileIndices = new Set<number>();
  const matchedItemIds = new Set<string>();

  for (const item of items) {
    const ref = item.fileReference.trim();
    if (ref.length === 0) {
      continue;
    }
    const targetName = extractBaseFileName(ref).toLowerCase();
    const entry = fileByLowerName.get(targetName);
    if (entry !== undefined) {
      matched.push({ itemId: item.id, file: entry.file });
      usedFileIndices.add(entry.index);
      matchedItemIds.add(item.id);
    }
  }

  const unmatchedFiles = directFiles.filter(
    (_file, index) => !usedFileIndices.has(index),
  );
  const unmatchedItemIds = items
    .filter((item) => !matchedItemIds.has(item.id))
    .map((item) => item.id);

  return { matched, unmatchedFiles, unmatchedItemIds };
}
