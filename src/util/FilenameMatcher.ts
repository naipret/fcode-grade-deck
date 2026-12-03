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
