import type {
  AggregationMode,
  Criterion,
  GradeRecord,
  RoomRules,
  Rubric,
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
    const score = scores[criterion.id] ?? 0;
    rawSum += Number.isFinite(score) ? score : 0;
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
  if (mode === "trimmed_mean" && totals.length >= 3) {
    const sorted = [...totals].sort((left, right) => left - right);
    const trimmed = sorted.slice(1, sorted.length - 1);
    const sum = trimmed.reduce((acc, value) => acc + value, 0);
    return roundTwoDecimals(sum / trimmed.length);
  }
  const sum = totals.reduce((acc, value) => acc + value, 0);
  return roundTwoDecimals(sum / totals.length);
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
): GradeRecord[] {
  if (isHost || rules.visibility === "public") {
    return [...itemGrades];
  }
  if (itemGrades.length >= rules.judgesPerItem) {
    return [...itemGrades];
  }
  const normalizedViewer = viewerJudgeName.trim().toLowerCase();
  return itemGrades.filter(
    (grade) => grade.judgeName.trim().toLowerCase() === normalizedViewer,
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
