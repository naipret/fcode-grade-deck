import type {
  CriterionDiffEntry,
  GradeRecord,
  ItemDiffSummary,
  RoomRules,
  Rubric,
  SubmissionItem,
} from "../model/DomainTypes";
import { buildDisambiguatedJudgeLabels } from "./ScoringEngine";

/**
 * Computes total and per-criterion disagreement metrics for a single submission item.
 *
 * @param item target submission item
 * @param itemGrades grades submitted for the target item
 * @param rubric active room rubric
 * @param rules active room rules containing diff thresholds
 * @returns ItemDiffSummary with warning flags and per-criterion matrix
 */
export function computeItemDiff(
  item: SubmissionItem,
  itemGrades: readonly GradeRecord[],
  rubric: Rubric,
  rules: RoomRules,
): ItemDiffSummary {
  const judgeLabels = buildDisambiguatedJudgeLabels(itemGrades);

  const criterionEntries: CriterionDiffEntry[] = rubric.criteria.map(
    (criterion) => {
      const scoresByJudge: Record<string, number | null> = {};
      const values: number[] = [];
      let sum = 0;
      for (const grade of itemGrades) {
        const rawScore = grade.scores[criterion.id];
        if (rawScore !== undefined && Number.isFinite(rawScore)) {
          scoresByJudge[judgeLabels.get(grade.id) ?? grade.judgeName] =
            rawScore;
          values.push(rawScore);
          sum += rawScore;
        } else {
          scoresByJudge[judgeLabels.get(grade.id) ?? grade.judgeName] = null;
        }
      }
      const averageScore =
        values.length > 0
          ? Math.round((sum / values.length) * 100) / 100
          : null;
      const diff = computeNumericSpread(values);
      return {
        criterion,
        scoresByJudge,
        averageScore,
        scoredCount: values.length,
        diff,
        exceedsThreshold:
          values.length >= 2 && diff >= rules.criterionDiffThreshold,
      };
    },
  );

  const maxCriterionDiff = criterionEntries.reduce(
    (maxValue, entry) => Math.max(maxValue, entry.diff),
    0,
  );

  const { totalDiff, hasTotalDiffWarning } = computeTotalDiffMetric(
    itemGrades,
    rubric,
    rules.totalDiffThreshold,
  );

  return {
    item,
    grades: [...itemGrades],
    totalDiff,
    maxCriterionDiff,
    hasTotalDiffWarning,
    hasCriterionDiffWarning: criterionEntries.some(
      (entry) => entry.exceedsThreshold,
    ),
    criterionEntries,
  };
}

function computeTotalDiffMetric(
  itemGrades: readonly GradeRecord[],
  rubric: Rubric,
  totalDiffThreshold: number,
): { totalDiff: number | null; hasTotalDiffWarning: boolean } {
  if (itemGrades.length < 2) {
    return { totalDiff: 0, hasTotalDiffWarning: false };
  }
  const everyGradeFull = itemGrades.every((grade) =>
    rubric.criteria.every((criterion) => {
      const score = grade.scores[criterion.id];
      return score !== undefined && Number.isFinite(score);
    }),
  );
  if (everyGradeFull) {
    const totals = itemGrades.map((grade) => grade.totalScore);
    const totalDiff = computeNumericSpread(totals);
    return {
      totalDiff,
      hasTotalDiffWarning: totalDiff >= totalDiffThreshold,
    };
  }
  let maxOverlapDiff: number | null = null;
  for (let i = 0; i < itemGrades.length; i += 1) {
    const left = itemGrades[i];
    if (left === undefined) {
      continue;
    }
    for (let j = i + 1; j < itemGrades.length; j += 1) {
      const right = itemGrades[j];
      if (right === undefined) {
        continue;
      }
      const pairDiff = computePairwiseOverlapDiff(left, right, rubric);
      if (
        pairDiff !== null &&
        (maxOverlapDiff === null || pairDiff > maxOverlapDiff)
      ) {
        maxOverlapDiff = pairDiff;
      }
    }
  }
  if (maxOverlapDiff === null) {
    return { totalDiff: null, hasTotalDiffWarning: false };
  }
  return {
    totalDiff: maxOverlapDiff,
    hasTotalDiffWarning: maxOverlapDiff >= totalDiffThreshold,
  };
}

function computePairwiseOverlapDiff(
  left: GradeRecord,
  right: GradeRecord,
  rubric: Rubric,
): number | null {
  let leftOverlapSum = 0;
  let rightOverlapSum = 0;
  let overlapCount = 0;
  for (const criterion of rubric.criteria) {
    const leftScore = left.scores[criterion.id];
    const rightScore = right.scores[criterion.id];
    if (
      leftScore !== undefined &&
      Number.isFinite(leftScore) &&
      rightScore !== undefined &&
      Number.isFinite(rightScore)
    ) {
      leftOverlapSum += leftScore;
      rightOverlapSum += rightScore;
      overlapCount += 1;
    }
  }
  if (overlapCount === 0) {
    return null;
  }
  return Math.round(Math.abs(leftOverlapSum - rightOverlapSum) * 100) / 100;
}

/**
 * Computes Global Diff summaries for all items with at least two grades, sorted by descending totalDiff.
 *
 * @param items all submission items in the room
 * @param grades all grades in the room
 * @param rubric active room rubric
 * @param rules active room rules
 * @returns sorted list of ItemDiffSummary entries for multi-review items
 */
export function computeGlobalDiff(
  items: readonly SubmissionItem[],
  grades: readonly GradeRecord[],
  rubric: Rubric,
  rules: RoomRules,
): ItemDiffSummary[] {
  const gradesByItem = new Map<string, GradeRecord[]>();
  for (const grade of grades) {
    const existing = gradesByItem.get(grade.itemId);
    if (existing !== undefined) {
      existing.push(grade);
    } else {
      gradesByItem.set(grade.itemId, [grade]);
    }
  }

  const summaries: ItemDiffSummary[] = [];
  for (const item of items) {
    if (item.disqualified === true) {
      continue;
    }
    const itemGrades = gradesByItem.get(item.id) ?? [];
    if (itemGrades.length < 2) {
      continue;
    }
    summaries.push(computeItemDiff(item, itemGrades, rubric, rules));
  }

  return summaries.sort((left, right) => {
    if (left.totalDiff === null && right.totalDiff === null) {
      return right.maxCriterionDiff - left.maxCriterionDiff;
    }
    if (left.totalDiff === null) {
      return 1;
    }
    if (right.totalDiff === null) {
      return -1;
    }
    if (right.totalDiff !== left.totalDiff) {
      return right.totalDiff - left.totalDiff;
    }
    return right.maxCriterionDiff - left.maxCriterionDiff;
  });
}

function computeNumericSpread(values: readonly number[]): number {
  if (values.length < 2) {
    return 0;
  }
  let minValue = Number.POSITIVE_INFINITY;
  let maxValue = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (value < minValue) {
      minValue = value;
    }
    if (value > maxValue) {
      maxValue = value;
    }
  }
  return Math.round((maxValue - minValue) * 100) / 100;
}

/**
 * Evaluates whether a submission item triggers a total or per-criterion disagreement warning.
 *
 * @param diff computed item diff summary
 * @returns true when the item exceeds either total or criterion disagreement thresholds
 */
export function isItemDiffFlagged(diff: ItemDiffSummary): boolean {
  return diff.hasTotalDiffWarning || diff.hasCriterionDiffWarning;
}

/**
 * Determines whether a submission row should receive the warning highlight based on room diff rules.
 *
 * @param diff computed item diff summary or null when fewer than two reviews exist
 * @param rules active room rules
 * @returns true when the row matches the configured diff highlight rule
 */
export function shouldHighlightDiffRow(
  diff: ItemDiffSummary | null,
  rules: RoomRules,
): boolean {
  if (diff === null) {
    return false;
  }
  const mode = rules.diffRowHighlight;
  if (mode === "none") {
    return false;
  }
  if (mode === "total") {
    return diff.hasTotalDiffWarning;
  }
  return diff.hasTotalDiffWarning || diff.hasCriterionDiffWarning;
}

/**
 * Determines whether a submission row should receive the alert highlight based on disqualification or failure status.
 *
 * @param isDisqualified whether the submission is disqualified
 * @param passStatus pass evaluation result or null when pending
 * @param rules active room rules
 * @returns true when the row matches the configured alert highlight rule
 */
export function shouldHighlightAlertRow(
  isDisqualified: boolean,
  passStatus: boolean | null,
  rules: RoomRules,
): boolean {
  const mode = rules.alertRowHighlight;
  if (mode === "none") {
    return false;
  }
  if (mode === "disqualified") {
    return isDisqualified;
  }
  return isDisqualified || passStatus === false;
}
