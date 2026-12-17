import { MAX_CRITERION_COMMENT_LENGTH } from "../config/AppLimits";
import { RubricSchema } from "../model/DomainSchemas";
import type {
  AggregationMode,
  Criterion,
  GradeRecord,
  RoomRules,
  RoomSnapshot,
  Rubric,
  RubricRescaleMode,
  SubmissionItem,
} from "../model/DomainTypes";

/**
 * Clamps a numeric score against a criterion's upper bound and optional lower bound.
 *
 * @param value raw numeric score entered by a judge
 * @param criterion target criterion definition
 * @returns finite score bounded by maxScore and nullable minScore
 */
export function clampCriterionScore(
  value: number,
  criterion: Criterion,
): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const upperCapped = Math.min(value, criterion.maxScore);
  if (criterion.minScore === null) {
    return upperCapped;
  }
  return Math.max(upperCapped, criterion.minScore);
}

/**
 * Computes the total score across all rubric criteria for a single evaluation.
 *
 * @param scores map of criterion identifiers to numeric scores
 * @param rubric room rubric definition
 * @param allowNegativeScores whether negative raw totals are preserved or floored at zero
 * @returns computed total score rounded to two decimal places
 */
export function computeGradeTotal(
  scores: Record<string, number>,
  rubric: Rubric,
  allowNegativeScores: boolean,
): number {
  let rawSum = 0;
  for (const criterion of rubric.criteria) {
    const score = scores[criterion.id];
    if (score !== undefined && Number.isFinite(score)) {
      rawSum += score;
    }
  }
  const bounded = allowNegativeScores ? rawSum : Math.max(0, rawSum);
  return roundTwoDecimals(bounded);
}

/**
 * Aggregates multiple judge total scores according to the configured aggregation mode.
 *
 * @param totals list of total scores from submitted reviews
 * @param mode configured aggregation strategy
 * @returns aggregated score rounded to two decimals, or null when no totals exist
 */
export function aggregateScores(
  totals: readonly number[],
  mode: AggregationMode,
): number | null {
  if (totals.length === 0) {
    return null;
  }
  if (mode === "sum") {
    const total = totals.reduce((acc, value) => acc + value, 0);
    return roundTwoDecimals(total);
  }
  const sum = totals.reduce((acc, value) => acc + value, 0);
  return roundTwoDecimals(sum / totals.length);
}

/**
 * Counts how many rubric criteria have been scored by at least one judge on an item.
 *
 * @param itemGrades grades submitted for a single item
 * @param rubric active room rubric
 * @returns count of distinct rubric criteria with at least one finite score
 */
export function countCoveredCriteria(
  itemGrades: readonly GradeRecord[],
  rubric: Rubric,
): number {
  let covered = 0;
  for (const criterion of rubric.criteria) {
    const isScored = itemGrades.some((grade) => {
      const score = grade.scores[criterion.id];
      return score !== undefined && Number.isFinite(score);
    });
    if (isScored) {
      covered += 1;
    }
  }
  return covered;
}

/**
 * Checks whether every rubric criterion has been scored by at least one judge.
 *
 * @param itemGrades grades submitted for a single item
 * @param rubric active room rubric
 * @returns true when all rubric criteria are covered
 */
export function areAllCriteriaCovered(
  itemGrades: readonly GradeRecord[],
  rubric: Rubric,
): boolean {
  return countCoveredCriteria(itemGrades, rubric) === rubric.criteria.length;
}

/**
 * Computes the aggregated item score, using per-criterion means when any judge left criteria blank.
 *
 * @param itemGrades grades submitted for a single item
 * @param rubric active room rubric
 * @param rules active room rules
 * @returns aggregated score rounded to two decimals, or null when no grades exist
 */
export function computeAggregatedItemScore(
  itemGrades: readonly GradeRecord[],
  rubric: Rubric,
  rules: RoomRules,
): number | null {
  if (itemGrades.length === 0) {
    return null;
  }
  const everyGradeFull = itemGrades.every((grade) =>
    rubric.criteria.every((criterion) => {
      const score = grade.scores[criterion.id];
      return score !== undefined && Number.isFinite(score);
    }),
  );
  if (everyGradeFull) {
    return aggregateScores(
      itemGrades.map((grade) => grade.totalScore),
      rules.aggregation,
    );
  }
  let rawSum = 0;
  let hasAnyScoredCriterion = false;
  for (const criterion of rubric.criteria) {
    let criterionSum = 0;
    let criterionCount = 0;
    for (const grade of itemGrades) {
      const score = grade.scores[criterion.id];
      if (score !== undefined && Number.isFinite(score)) {
        criterionSum += score;
        criterionCount += 1;
      }
    }
    if (criterionCount > 0) {
      hasAnyScoredCriterion = true;
      rawSum +=
        rules.aggregation === "sum"
          ? criterionSum
          : criterionSum / criterionCount;
    }
  }
  if (!hasAnyScoredCriterion) {
    return null;
  }
  const bounded = rules.allowNegativeScores ? rawSum : Math.max(0, rawSum);
  return roundTwoDecimals(bounded);
}

/**
 * Filters item grades according to room visibility rules and viewer identity.
 *
 * @param itemGrades all grades submitted for a single item
 * @param rules active room rules
 * @param viewerJudgeName current user display name
 * @param isHost whether the current viewer is the room host
 * @returns grades visible to the current viewer
 */
export function filterVisibleGrades(
  itemGrades: readonly GradeRecord[],
  rules: RoomRules,
  viewerJudgeName: string,
  isHost: boolean,
  viewerJudgeId?: string,
  rubric?: Rubric,
): GradeRecord[] {
  if (isHost || rules.visibility === "public") {
    return [...itemGrades];
  }
  const canRevealBlind =
    itemGrades.length >= rules.judgesPerItem &&
    (rules.allowBlankScores !== true ||
      rubric === undefined ||
      areAllCriteriaCovered(itemGrades, rubric));
  if (canRevealBlind) {
    return [...itemGrades];
  }
  const normalizedViewer = resolveJudgeKey({
    judgeId: viewerJudgeId,
    judgeName: viewerJudgeName,
  });
  return itemGrades.filter(
    (grade) =>
      resolveJudgeKey({
        judgeId: grade.judgeId,
        judgeName: grade.judgeName,
      }) === normalizedViewer,
  );
}

/**
 * Filters a full room snapshot for a specific viewer so Blind Mode grades stay hidden at the transport boundary.
 *
 * @param snapshot authoritative room snapshot
 * @param viewerJudgeName viewer display name
 * @param isHost whether the viewer has host privileges
 * @param viewerJudgeId optional stable viewer identifier
 * @returns viewer-scoped snapshot with accurate per-item grade counts
 */
export function filterSnapshotForViewer(
  snapshot: RoomSnapshot,
  viewerJudgeName: string,
  isHost: boolean,
  viewerJudgeId?: string,
): RoomSnapshot {
  const counts: Record<string, number> = {};
  const grouped = new Map<string, GradeRecord[]>();
  for (const grade of snapshot.grades) {
    counts[grade.itemId] = (counts[grade.itemId] ?? 0) + 1;
    const list = grouped.get(grade.itemId);
    if (list !== undefined) {
      list.push(grade);
    } else {
      grouped.set(grade.itemId, [grade]);
    }
  }

  if (isHost || snapshot.config.rules.visibility === "public") {
    return {
      ...snapshot,
      gradeCountsByItem: counts,
    };
  }

  const visibleGrades: GradeRecord[] = [];
  for (const itemGrades of grouped.values()) {
    visibleGrades.push(
      ...filterVisibleGrades(
        itemGrades,
        snapshot.config.rules,
        viewerJudgeName,
        false,
        viewerJudgeId,
        snapshot.config.rubric,
      ),
    );
  }

  return {
    ...snapshot,
    grades: visibleGrades,
    gradeCountsByItem: counts,
  };
}

/**
 * Resolves a stable grading identity while supporting records created before judge IDs existed.
 *
 * @param identity judge identifier and display name
 * @returns normalized judge identifier or normalized display name fallback
 */
export function resolveJudgeKey(identity: {
  judgeId?: string;
  judgeName: string;
}): string {
  const normalizedId = identity.judgeId?.trim().toLowerCase();
  if (normalizedId !== undefined && normalizedId.length > 0) {
    return normalizedId;
  }
  return identity.judgeName.trim().toLowerCase();
}

/**
 * Builds display labels that distinguish judges sharing the same display name.
 *
 * @param grades grade records displayed together
 * @returns map from grade ID to disambiguated judge label
 */
export function buildDisambiguatedJudgeLabels(
  grades: readonly GradeRecord[],
): Map<string, string> {
  const identitiesByName = new Map<string, Set<string>>();
  for (const grade of grades) {
    const nameKey = grade.judgeName.trim().toLowerCase();
    const identities = identitiesByName.get(nameKey) ?? new Set<string>();
    identities.add(resolveJudgeKey(grade));
    identitiesByName.set(nameKey, identities);
  }
  const suffixLengths = new Map<string, number>();
  for (const [nameKey, identities] of identitiesByName) {
    if (identities.size < 2) {
      continue;
    }
    const identityKeys = [...identities];
    const maximumLength = Math.max(
      ...identityKeys.map((identityKey) => identityKey.length),
    );
    let suffixLength = Math.min(4, maximumLength);
    while (
      suffixLength < maximumLength &&
      identityKeys.some((identityKey) =>
        identityKeys.some(
          (otherKey) =>
            otherKey !== identityKey &&
            otherKey.slice(-suffixLength) === identityKey.slice(-suffixLength),
        ),
      )
    ) {
      suffixLength += 1;
    }
    suffixLengths.set(nameKey, suffixLength);
  }
  return new Map(
    grades.map((grade) => {
      const nameKey = grade.judgeName.trim().toLowerCase();
      const identities = identitiesByName.get(nameKey);
      const label =
        identities !== undefined && identities.size > 1
          ? `${grade.judgeName} · ${resolveJudgeKey(grade).slice(-(suffixLengths.get(nameKey) ?? 4))}`
          : grade.judgeName;
      return [grade.id, label];
    }),
  );
}

/**
 * Evaluates Pass or Fail status against the configured score cutoff.
 *
 * @param finalScore aggregated final score or null when ungraded
 * @param passCutoff minimum passing threshold
 * @returns true for Pass, false for Fail, or null when ungraded
 */
export function isPassScore(
  finalScore: number | null,
  passCutoff: number,
): boolean | null {
  if (finalScore === null) {
    return null;
  }
  return finalScore >= passCutoff;
}

/**
 * Computes maximum positive rubric points across all criteria.
 *
 * @param rubric room rubric definition
 * @returns sum of positive criterion maximums
 */
export function computeRubricMaxTotal(rubric: Rubric): number {
  let sum = 0;
  for (const criterion of rubric.criteria) {
    if (criterion.maxScore > 0) {
      sum += criterion.maxScore;
    }
  }
  return roundTwoDecimals(sum);
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Validates that every criterion score is finite, within rubric bounds, and non-negative when negative scores are disabled.
 *
 * @param scores map of criterion identifiers to numeric scores
 * @param rubric room rubric definition
 * @param allowNegativeScores whether negative criterion scores are allowed
 * @throws Error when any score is invalid, negative while disallowed, or out of range
 */
export function validateGradeScores(
  scores: Record<string, number>,
  rubric: Rubric,
  allowNegativeScores: boolean,
  allowBlankScores = false,
): void {
  const criteriaById = new Map(
    rubric.criteria.map((criterion) => [criterion.id, criterion]),
  );
  for (const [key, value] of Object.entries(scores)) {
    const criterion = criteriaById.get(key);
    if (criterion === undefined) {
      throw new Error(`Unknown criterion score key: ${key}.`);
    }
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid score for ${criterion.name}.`);
    }
    const effectiveMin = allowNegativeScores
      ? criterion.minScore
      : Math.max(0, criterion.minScore ?? 0);
    if (effectiveMin !== null && value < effectiveMin) {
      throw new Error(
        `Score for ${criterion.name} must be at least ${String(effectiveMin)}.`,
      );
    }
    if (value > criterion.maxScore) {
      throw new Error(
        `Score for ${criterion.name} must be at most ${String(criterion.maxScore)}.`,
      );
    }
  }
  if (allowBlankScores) {
    if (Object.keys(scores).length === 0) {
      throw new Error("Score at least one criterion before saving.");
    }
    return;
  }
  for (const criterion of rubric.criteria) {
    const score = scores[criterion.id] ?? 0;
    if (!Number.isFinite(score)) {
      throw new Error(`Invalid score for ${criterion.name}.`);
    }
    const effectiveMin = allowNegativeScores
      ? criterion.minScore
      : Math.max(0, criterion.minScore ?? 0);
    if (effectiveMin !== null && score < effectiveMin) {
      throw new Error(
        `Score for ${criterion.name} must be at least ${String(effectiveMin)}.`,
      );
    }
    if (score > criterion.maxScore) {
      throw new Error(
        `Score for ${criterion.name} must be at most ${String(criterion.maxScore)}.`,
      );
    }
  }
}

/**
 * Validates, trims, and normalizes per-criterion comment entries against the room rubric.
 *
 * @param criterionComments raw per-criterion notes map
 * @param rubric room rubric definition
 * @returns sanitized map with empty entries removed
 * @throws Error when a key does not match a rubric criterion or exceeds the length limit
 */
export function sanitizeCriterionComments(
  criterionComments: Record<string, string> | undefined,
  rubric: Rubric,
): Record<string, string> {
  if (criterionComments === undefined) {
    return {};
  }
  const validCriterionIds = new Set(
    rubric.criteria.map((criterion) => criterion.id),
  );
  const sanitized: Record<string, string> = {};
  for (const [criterionId, note] of Object.entries(criterionComments)) {
    if (!validCriterionIds.has(criterionId)) {
      throw new Error(`Unknown criterion note key: ${criterionId}.`);
    }
    const trimmed = note.trim();
    if (trimmed.length > MAX_CRITERION_COMMENT_LENGTH) {
      throw new Error(
        `Criterion note exceeds ${String(MAX_CRITERION_COMMENT_LENGTH)} characters.`,
      );
    }
    if (trimmed.length > 0) {
      sanitized[criterionId] = trimmed;
    }
  }
  return sanitized;
}

/**
 * Checks whether a submission satisfies the required comment rule via either the overall comment or any criterion note.
 *
 * @param comment overall judge comment
 * @param criterionComments optional per-criterion notes map
 * @returns true when at least one non-empty trimmed comment exists
 */
export function hasRequiredComment(
  comment: string,
  criterionComments?: Record<string, string>,
): boolean {
  if (comment.trim().length > 0) {
    return true;
  }
  if (criterionComments === undefined) {
    return false;
  }
  return Object.values(criterionComments).some(
    (note) => note.trim().length > 0,
  );
}

/**
 * Validates a full mid-session rubric update including criterion additions, removals, reordering, and bound edits.
 *
 * @param existing current room rubric
 * @param incoming candidate updated rubric
 * @returns normalized rubric with trimmed text fields and unique criterion identifiers
 * @throws Error when rubric ID changes, names are empty, or criterion identifiers are duplicated
 */
export function validateRubricUpdate(
  existing: Rubric,
  incoming: Rubric,
): Rubric {
  const parsed = RubricSchema.parse(incoming);
  if (parsed.id !== existing.id) {
    throw new Error("Rubric identifier cannot be changed mid-session.");
  }
  const seenIds = new Set<string>();
  const nextCriteria: Criterion[] = [];
  for (const candidate of parsed.criteria) {
    const trimmedId = candidate.id.trim();
    if (seenIds.has(trimmedId)) {
      throw new Error(`Duplicate criterion identifier: ${trimmedId}.`);
    }
    seenIds.add(trimmedId);
    const trimmedCriterionName = candidate.name.trim();
    if (trimmedCriterionName.length === 0) {
      throw new Error(`Criterion name is required for ${trimmedId}.`);
    }
    if (!Number.isFinite(candidate.maxScore)) {
      throw new Error(`Invalid maximum score for ${trimmedCriterionName}.`);
    }
    if (candidate.minScore !== null && !Number.isFinite(candidate.minScore)) {
      throw new Error(`Invalid minimum score for ${trimmedCriterionName}.`);
    }
    if (
      candidate.minScore !== null &&
      candidate.minScore > candidate.maxScore
    ) {
      throw new Error(
        `Minimum score cannot exceed maximum score for ${trimmedCriterionName}.`,
      );
    }
    nextCriteria.push({
      id: trimmedId,
      category: candidate.category.trim(),
      name: trimmedCriterionName,
      description: candidate.description.trim(),
      notes: candidate.notes.trim(),
      maxScore: candidate.maxScore,
      minScore: candidate.minScore,
    });
  }
  return {
    id: existing.id,
    criteria: nextCriteria,
  };
}

/**
 * Checks whether a rubric update introduces structural changes requiring an active grading lock.
 *
 * @param existing current room rubric
 * @param next candidate updated rubric
 * @returns true when criteria are added, deleted, or have modified score bounds
 */
export function requiresGradingLockForRubricUpdate(
  existing: Rubric,
  next: Rubric,
): boolean {
  if (existing.criteria.length !== next.criteria.length) {
    return true;
  }
  const existingById = new Map(
    existing.criteria.map((criterion) => [criterion.id, criterion]),
  );
  for (const nextCriterion of next.criteria) {
    const previous = existingById.get(nextCriterion.id);
    if (previous === undefined) {
      return true;
    }
    if (
      previous.minScore !== nextCriterion.minScore ||
      previous.maxScore !== nextCriterion.maxScore
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a submission list update adds or removes submissions, requiring an active grading lock.
 *
 * @param existing current room submissions
 * @param next candidate updated submissions
 * @returns true when any submission is added or removed
 */
export function requiresGradingLockForItemsUpdate(
  existing: readonly SubmissionItem[],
  next: readonly SubmissionItem[],
): boolean {
  if (existing.length !== next.length) {
    return true;
  }
  const existingIds = new Set(existing.map((item) => item.id));
  for (const item of next) {
    if (!existingIds.has(item.id)) {
      return true;
    }
  }
  return false;
}

/**
 * Finds criteria whose score bounds changed and that already have at least one submitted numeric score.
 *
 * @param previous current room rubric before editing
 * @param next candidate updated rubric
 * @param grades existing submitted grade records
 * @returns criteria from the next rubric whose bounds changed with existing scores
 */
export function detectCriterionBoundsChanges(
  previous: Rubric,
  next: Rubric,
  grades: readonly GradeRecord[],
): Criterion[] {
  const previousById = new Map(
    previous.criteria.map((criterion) => [criterion.id, criterion]),
  );
  const changed: Criterion[] = [];
  for (const nextCriterion of next.criteria) {
    const prevCriterion = previousById.get(nextCriterion.id);
    if (prevCriterion === undefined) {
      continue;
    }
    const boundsChanged =
      prevCriterion.minScore !== nextCriterion.minScore ||
      prevCriterion.maxScore !== nextCriterion.maxScore;
    if (!boundsChanged) {
      continue;
    }
    const hasExistingScore = grades.some((grade) => {
      const value = grade.scores[nextCriterion.id];
      return value !== undefined && Number.isFinite(value);
    });
    if (hasExistingScore) {
      changed.push(nextCriterion);
    }
  }
  return changed;
}

function isRangeSignFlip(
  oldCriterion: Criterion,
  nextCriterion: Criterion,
): boolean {
  const oldMin = oldCriterion.minScore ?? 0;
  const oldMax = oldCriterion.maxScore;
  const newMin = nextCriterion.minScore ?? 0;
  const newMax = nextCriterion.maxScore;
  if (oldMin >= 0 && newMax <= 0) {
    return true;
  }
  if (oldMax <= 0 && newMin >= 0) {
    return true;
  }
  if (oldMax > 0 && newMax < 0) {
    return true;
  }
  if (oldMax < 0 && newMax > 0) {
    return true;
  }
  return false;
}

function toEffectiveCriterion(
  criterion: Criterion,
  allowNegativeScores: boolean,
): Criterion {
  if (allowNegativeScores) {
    return criterion;
  }
  return {
    ...criterion,
    minScore: Math.max(0, criterion.minScore ?? 0),
  };
}

function adjustScoreForBoundChange(
  score: number,
  oldCriterion: Criterion,
  nextCriterion: Criterion,
  allowNegativeScores: boolean,
  rescaleMode: RubricRescaleMode,
): number {
  const boundsUnchanged =
    oldCriterion.minScore === nextCriterion.minScore &&
    oldCriterion.maxScore === nextCriterion.maxScore;
  if (boundsUnchanged) {
    return score;
  }
  const effectiveOld = toEffectiveCriterion(oldCriterion, allowNegativeScores);
  const effectiveNext = toEffectiveCriterion(
    nextCriterion,
    allowNegativeScores,
  );
  if (rescaleMode === "clamp") {
    return roundTwoDecimals(clampCriterionScore(score, effectiveNext));
  }
  if (oldCriterion.minScore === null || nextCriterion.minScore === null) {
    return roundTwoDecimals(clampCriterionScore(score, effectiveNext));
  }
  const effectiveOldMin = effectiveOld.minScore ?? 0;
  const effectiveNextMin = effectiveNext.minScore ?? 0;
  const oldSpan = effectiveOld.maxScore - effectiveOldMin;
  if (oldSpan <= 0 || isRangeSignFlip(effectiveOld, effectiveNext)) {
    return roundTwoDecimals(clampCriterionScore(score, effectiveNext));
  }
  const newSpan = effectiveNext.maxScore - effectiveNextMin;
  const ratio = (score - effectiveOldMin) / oldSpan;
  const scaled = effectiveNextMin + ratio * newSpan;
  const rounded = roundTwoDecimals(scaled);
  return roundTwoDecimals(clampCriterionScore(rounded, effectiveNext));
}

/**
 * Reconciles all existing grade records after a rubric update by dropping deleted criteria, adjusting changed bounds, and recomputing totals.
 *
 * @param grades existing submitted grade records
 * @param previousRubric rubric prior to the update
 * @param nextRubric validated updated rubric
 * @param allowNegativeScores whether negative totals are allowed
 * @param rescaleMode strategy for adjusting scores when criterion bounds change
 * @returns updated grade records aligned with the next rubric
 */
export function reconcileGradesForRubricUpdate(
  grades: readonly GradeRecord[],
  previousRubric: Rubric,
  nextRubric: Rubric,
  allowNegativeScores: boolean,
  rescaleMode: RubricRescaleMode = "clamp",
): GradeRecord[] {
  const previousById = new Map(
    previousRubric.criteria.map((criterion) => [criterion.id, criterion]),
  );
  const nextById = new Map(
    nextRubric.criteria.map((criterion) => [criterion.id, criterion]),
  );
  return grades.map((grade) => {
    const nextScores: Record<string, number> = {};
    for (const [criterionId, rawScore] of Object.entries(grade.scores)) {
      const nextCriterion = nextById.get(criterionId);
      if (nextCriterion === undefined || !Number.isFinite(rawScore)) {
        continue;
      }
      const oldCriterion = previousById.get(criterionId);
      nextScores[criterionId] =
        oldCriterion !== undefined
          ? adjustScoreForBoundChange(
              rawScore,
              oldCriterion,
              nextCriterion,
              allowNegativeScores,
              rescaleMode,
            )
          : roundTwoDecimals(
              clampCriterionScore(
                rawScore,
                toEffectiveCriterion(nextCriterion, allowNegativeScores),
              ),
            );
    }
    const nextCriterionComments: Record<string, string> = {};
    if (grade.criterionComments !== undefined) {
      for (const [criterionId, note] of Object.entries(
        grade.criterionComments,
      )) {
        if (nextById.has(criterionId)) {
          nextCriterionComments[criterionId] = note;
        }
      }
    }
    const totalScore = computeGradeTotal(
      nextScores,
      nextRubric,
      allowNegativeScores,
    );
    return {
      ...grade,
      scores: nextScores,
      totalScore,
      ...(Object.keys(nextCriterionComments).length > 0
        ? { criterionComments: nextCriterionComments }
        : { criterionComments: undefined }),
    };
  });
}

/**
 * Sorts grade records in ascending chronological order from oldest to most recent.
 *
 * @param grades grade records to sort
 * @returns new array sorted by updated timestamp, then submitted timestamp, then grade ID
 */
export function sortGradesChronologically(
  grades: readonly GradeRecord[],
): GradeRecord[] {
  return [...grades].sort((left, right) => {
    const leftTime = left.updatedAt || left.submittedAt;
    const rightTime = right.updatedAt || right.submittedAt;
    if (leftTime !== rightTime) {
      return leftTime - rightTime;
    }
    if (left.submittedAt !== right.submittedAt) {
      return left.submittedAt - right.submittedAt;
    }
    return left.id.localeCompare(right.id);
  });
}

/**
 * Selects visible reviews for compact or expanded display, keeping the most recent entries in ascending order when collapsed.
 *
 * @param sortedGrades grade records already sorted oldest to newest
 * @param expanded whether all reviews should be shown
 * @param maxCollapsed maximum number of recent reviews shown while collapsed
 * @returns displayed grade slice and count of hidden older reviews
 */
export function selectDisplayedReviews(
  sortedGrades: readonly GradeRecord[],
  expanded: boolean,
  maxCollapsed = 3,
): { readonly displayed: GradeRecord[]; readonly hiddenCount: number } {
  const safeLimit = Math.max(1, maxCollapsed);
  const hiddenCount = Math.max(0, sortedGrades.length - safeLimit);
  if (expanded || hiddenCount === 0) {
    return { displayed: [...sortedGrades], hiddenCount };
  }
  return {
    displayed: sortedGrades.slice(-safeLimit),
    hiddenCount,
  };
}
