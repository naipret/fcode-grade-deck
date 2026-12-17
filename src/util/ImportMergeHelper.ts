import type { Criterion, SubmissionItem } from "../model/DomainTypes";

/**
 * Strategy for resolving imported rows that match existing records.
 */
export type ImportDuplicateMode = "skip" | "overwrite" | "copy";

/**
 * Summary produced when merging imported submissions against existing submissions.
 */
export interface MergedSubmissionsResult {
  readonly items: SubmissionItem[];
  readonly affectedItems: SubmissionItem[];
  readonly addedCount: number;
  readonly overwrittenCount: number;
  readonly copiedCount: number;
  readonly skippedCount: number;
}

/**
 * Summary produced when merging imported rubric criteria against existing criteria.
 */
export interface MergedCriteriaResult {
  readonly criteria: Criterion[];
  readonly addedCount: number;
  readonly overwrittenCount: number;
  readonly copiedCount: number;
  readonly skippedCount: number;
  readonly boundsChangedCriterionIds: string[];
}

/**
 * Normalizes a submission ID for case-insensitive duplicate comparison.
 *
 * @param id raw submission identifier
 * @returns lowercase trimmed submission identifier
 */
export function normalizeSubmissionIdKey(id: string): string {
  return id.trim().toLowerCase();
}

/**
 * Normalizes a rubric criterion category and name pair for case-insensitive duplicate comparison.
 *
 * @param category criterion category label
 * @param name criterion display name
 * @returns composite normalized lookup key
 */
export function normalizeCriterionKey(category: string, name: string): string {
  return `${category.trim().toLowerCase()}\0${name.trim().toLowerCase()}`;
}

/**
 * Counts how many incoming submissions match an existing submission ID.
 *
 * @param existingItems currently stored submissions
 * @param incomingItems parsed submissions from an import file
 * @returns number of incoming rows matching an existing submission ID
 */
export function countSubmissionDuplicates(
  existingItems: readonly SubmissionItem[],
  incomingItems: readonly SubmissionItem[],
): number {
  const existingKeys = new Set(
    existingItems
      .map((item) => normalizeSubmissionIdKey(item.id))
      .filter((key) => key.length > 0),
  );
  let count = 0;
  for (const item of incomingItems) {
    const key = normalizeSubmissionIdKey(item.id);
    if (key.length > 0 && existingKeys.has(key)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Counts how many incoming rubric criteria match an existing criterion category and name.
 *
 * @param existingCriteria currently stored rubric criteria
 * @param incomingCriteria parsed criteria from an import file
 * @returns number of incoming rows matching an existing criterion
 */
export function countCriterionDuplicates(
  existingCriteria: readonly Criterion[],
  incomingCriteria: readonly Criterion[],
): number {
  const existingKeys = new Set(
    existingCriteria.map((criterion) =>
      normalizeCriterionKey(criterion.category, criterion.name),
    ),
  );
  let count = 0;
  for (const criterion of incomingCriteria) {
    const key = normalizeCriterionKey(criterion.category, criterion.name);
    if (existingKeys.has(key)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Merges incoming submissions into an existing list using the chosen duplicate resolution strategy.
 *
 * @param existingItems currently stored submissions
 * @param incomingItems parsed submissions from an import file
 * @param mode duplicate handling strategy
 * @returns merged submission list, affected items for file matching, and operation counts
 */
export function mergeImportedSubmissions(
  existingItems: readonly SubmissionItem[],
  incomingItems: readonly SubmissionItem[],
  mode: ImportDuplicateMode,
): MergedSubmissionsResult {
  const nextItems = [...existingItems];
  const indexByKey = new Map<string, number>();
  const usedKeys = new Set<string>();
  existingItems.forEach((item, index) => {
    const key = normalizeSubmissionIdKey(item.id);
    if (key.length > 0) {
      indexByKey.set(key, index);
      usedKeys.add(key);
    }
  });

  const affectedById = new Map<string, SubmissionItem>();
  let addedCount = 0;
  let overwrittenCount = 0;
  let copiedCount = 0;
  let skippedCount = 0;

  for (const candidate of incomingItems) {
    const key = normalizeSubmissionIdKey(candidate.id);
    if (key.length === 0) {
      skippedCount += 1;
      continue;
    }

    if (!usedKeys.has(key)) {
      indexByKey.set(key, nextItems.length);
      usedKeys.add(key);
      nextItems.push(candidate);
      affectedById.set(candidate.id, candidate);
      addedCount += 1;
      continue;
    }

    if (mode === "skip") {
      skippedCount += 1;
      continue;
    }

    if (mode === "overwrite") {
      const existingIndex = indexByKey.get(key);
      const existing =
        existingIndex !== undefined ? nextItems[existingIndex] : undefined;
      if (existingIndex === undefined || existing === undefined) {
        skippedCount += 1;
        continue;
      }
      const updated = overwriteSubmissionMetadata(existing, candidate);
      nextItems[existingIndex] = updated;
      affectedById.set(updated.id, updated);
      overwrittenCount += 1;
      continue;
    }

    const copiedId = createUniqueSubmissionId(candidate.id, usedKeys);
    const copiedKey = normalizeSubmissionIdKey(copiedId);
    const copied: SubmissionItem = {
      ...candidate,
      id: copiedId,
    };
    indexByKey.set(copiedKey, nextItems.length);
    usedKeys.add(copiedKey);
    nextItems.push(copied);
    affectedById.set(copied.id, copied);
    copiedCount += 1;
  }

  return {
    items: nextItems,
    affectedItems: Array.from(affectedById.values()),
    addedCount,
    overwrittenCount,
    copiedCount,
    skippedCount,
  };
}

/**
 * Merges incoming rubric criteria into an existing list using the chosen duplicate resolution strategy.
 *
 * @param existingCriteria currently stored rubric criteria
 * @param incomingCriteria parsed criteria from an import file
 * @param mode duplicate handling strategy
 * @returns merged criteria list, operation counts, and IDs of overwritten criteria with changed bounds
 */
export function mergeImportedCriteria(
  existingCriteria: readonly Criterion[],
  incomingCriteria: readonly Criterion[],
  mode: ImportDuplicateMode,
): MergedCriteriaResult {
  const nextCriteria = [...existingCriteria];
  const originalById = new Map<string, Criterion>();
  const indexByKey = new Map<string, number>();
  const usedKeys = new Set<string>();
  const usedIds = new Set<string>();

  existingCriteria.forEach((criterion, index) => {
    const key = normalizeCriterionKey(criterion.category, criterion.name);
    originalById.set(criterion.id, criterion);
    indexByKey.set(key, index);
    usedKeys.add(key);
    usedIds.add(criterion.id);
  });

  const boundsChangedSet = new Set<string>();
  let addedCount = 0;
  let overwrittenCount = 0;
  let copiedCount = 0;
  let skippedCount = 0;
  let idCounter = existingCriteria.length + 1;

  for (const candidate of incomingCriteria) {
    const key = normalizeCriterionKey(candidate.category, candidate.name);
    if (!usedKeys.has(key)) {
      const uniqueId = createUniqueCriterionId(
        candidate.id,
        usedIds,
        idCounter,
      );
      idCounter += 1;
      usedIds.add(uniqueId);
      indexByKey.set(key, nextCriteria.length);
      usedKeys.add(key);
      nextCriteria.push({ ...candidate, id: uniqueId });
      addedCount += 1;
      continue;
    }

    if (mode === "skip") {
      skippedCount += 1;
      continue;
    }

    if (mode === "overwrite") {
      const existingIndex = indexByKey.get(key);
      const existing =
        existingIndex !== undefined ? nextCriteria[existingIndex] : undefined;
      if (existingIndex === undefined || existing === undefined) {
        skippedCount += 1;
        continue;
      }
      const updated: Criterion = {
        ...candidate,
        id: existing.id,
      };
      const original = originalById.get(existing.id) ?? existing;
      if (
        original.minScore !== updated.minScore ||
        original.maxScore !== updated.maxScore
      ) {
        boundsChangedSet.add(existing.id);
      } else {
        boundsChangedSet.delete(existing.id);
      }
      nextCriteria[existingIndex] = updated;
      overwrittenCount += 1;
      continue;
    }

    const copiedName = createUniqueCriterionName(
      candidate.category,
      candidate.name,
      usedKeys,
    );
    const copiedKey = normalizeCriterionKey(candidate.category, copiedName);
    const uniqueId = createUniqueCriterionId(candidate.id, usedIds, idCounter);
    idCounter += 1;
    usedIds.add(uniqueId);
    indexByKey.set(copiedKey, nextCriteria.length);
    usedKeys.add(copiedKey);
    nextCriteria.push({
      ...candidate,
      id: uniqueId,
      name: copiedName,
    });
    copiedCount += 1;
  }

  return {
    criteria: nextCriteria,
    addedCount,
    overwrittenCount,
    copiedCount,
    skippedCount,
    boundsChangedCriterionIds: Array.from(boundsChangedSet),
  };
}

function overwriteSubmissionMetadata(
  existing: SubmissionItem,
  candidate: SubmissionItem,
): SubmissionItem {
  const existingUploadedMedia =
    existing.media !== null && existing.media.kind !== "link"
      ? existing.media
      : null;
  const preservedMedia = existingUploadedMedia ?? candidate.media;
  const nextFileReference =
    candidate.fileReference.trim().length > 0
      ? candidate.fileReference
      : existingUploadedMedia !== null
        ? existing.fileReference.trim().length > 0
          ? existing.fileReference
          : existingUploadedMedia.fileName
        : candidate.fileReference;

  return {
    ...existing,
    name: candidate.name,
    email: candidate.email,
    tag: candidate.tag,
    externalUrl: candidate.externalUrl,
    fileReference: nextFileReference,
    metadata: candidate.metadata,
    media: preservedMedia,
  };
}

function createUniqueSubmissionId(
  baseId: string,
  usedKeys: ReadonlySet<string>,
): string {
  const trimmed = baseId.trim();
  let suffix = 2;
  while (suffix < 10000) {
    const candidate = `${trimmed}-${String(suffix)}`;
    if (!usedKeys.has(normalizeSubmissionIdKey(candidate))) {
      return candidate;
    }
    suffix += 1;
  }
  return `${trimmed}-${String(Date.now())}`;
}

function createUniqueCriterionName(
  category: string,
  baseName: string,
  usedKeys: ReadonlySet<string>,
): string {
  const trimmed = baseName.trim();
  let suffix = 2;
  while (suffix < 10000) {
    const candidate = `${trimmed} (${String(suffix)})`;
    if (!usedKeys.has(normalizeCriterionKey(category, candidate))) {
      return candidate;
    }
    suffix += 1;
  }
  return `${trimmed} (${String(Date.now())})`;
}

function createUniqueCriterionId(
  preferredId: string,
  usedIds: ReadonlySet<string>,
  seed: number,
): string {
  const trimmed = preferredId.trim();
  if (trimmed.length > 0 && !usedIds.has(trimmed)) {
    return trimmed;
  }
  let suffix = seed;
  while (suffix < seed + 10000) {
    const candidate = `criterion-${String(Date.now())}-${String(suffix)}`;
    if (!usedIds.has(candidate)) {
      return candidate;
    }
    suffix += 1;
  }
  return `criterion-${String(Date.now())}-${String(Math.random()).slice(2, 8)}`;
}

/**
 * Formats a concise human-readable summary of an import operation.
 *
 * @param options singular and plural nouns plus counts for added, overwritten, copied, skipped, and attached files
 * @returns formatted status sentence
 */
export function formatImportSummary(options: {
  readonly nounSingular: string;
  readonly nounPlural: string;
  readonly addedCount: number;
  readonly overwrittenCount: number;
  readonly copiedCount: number;
  readonly skippedCount: number;
  readonly attachedFileCount?: number;
}): string {
  const changedCount =
    options.addedCount + options.overwrittenCount + options.copiedCount;
  if (changedCount === 0) {
    return `No ${options.nounPlural} changed (${String(options.skippedCount)} ${options.skippedCount === 1 ? "duplicate" : "duplicates"} skipped).`;
  }
  const parts: string[] = [];
  if (options.addedCount > 0) {
    parts.push(
      `${String(options.addedCount)} ${options.addedCount === 1 ? options.nounSingular : options.nounPlural} added`,
    );
  }
  if (options.overwrittenCount > 0) {
    parts.push(`${String(options.overwrittenCount)} overwritten`);
  }
  if (options.copiedCount > 0) {
    parts.push(
      `${String(options.copiedCount)} ${options.copiedCount === 1 ? "copy" : "copies"} added`,
    );
  }
  if (
    options.attachedFileCount !== undefined &&
    options.attachedFileCount > 0
  ) {
    parts.push(
      `${String(options.attachedFileCount)} ${options.attachedFileCount === 1 ? "file" : "files"} attached`,
    );
  }
  if (options.skippedCount > 0) {
    parts.push(`${String(options.skippedCount)} skipped`);
  }
  return `Import applied: ${parts.join(", ")}.`;
}
