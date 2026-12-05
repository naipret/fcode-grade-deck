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
  const totals = itemGrades.map((grade) => grade.totalScore);
  const totalDiff = computeNumericSpread(totals);
  const judgeLabels = buildDisambiguatedJudgeLabels(itemGrades);

  const criterionEntries: CriterionDiffEntry[] = rubric.criteria.map(
    (criterion) => {
      const scoresByJudge: Record<string, number | null> = {};
      const values: number[] = [];
      for (const grade of itemGrades) {
        const rawScore = grade.scores[criterion.id];
        if (rawScore !== undefined && Number.isFinite(rawScore)) {
          scoresByJudge[judgeLabels.get(grade.id) ?? grade.judgeName] =
            rawScore;
          values.push(rawScore);
        } else {
          scoresByJudge[judgeLabels.get(grade.id) ?? grade.judgeName] = null;
        }
      }
      const diff = computeNumericSpread(values);
      return {
        criterion,
        scoresByJudge,
        diff,
        exceedsThreshold:
          itemGrades.length >= 2 && diff >= rules.criterionDiffThreshold,
      };
    },
  );

  const maxCriterionDiff = criterionEntries.reduce(
    (maxValue, entry) => Math.max(maxValue, entry.diff),
    0,
  );

  return {
    item,
    grades: [...itemGrades],
    totalDiff,
    maxCriterionDiff,
    hasTotalDiffWarning:
      itemGrades.length >= 2 && totalDiff >= rules.totalDiffThreshold,
    hasCriterionDiffWarning: criterionEntries.some(
      (entry) => entry.exceedsThreshold,
    ),
    criterionEntries,
  };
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
    const itemGrades = gradesByItem.get(item.id) ?? [];
    if (itemGrades.length < 2) {
      continue;
    }
    summaries.push(computeItemDiff(item, itemGrades, rubric, rules));
  }

  return summaries.sort((left, right) => {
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
 * Evaluates whether a submission item should be flagged according to the room's diffWarningMode rule.
 *
 * @param diff computed item diff summary
 * @param rules active room rules
 * @returns true when the item triggers the configured diff warning
 */
export function isItemDiffFlagged(
  diff: ItemDiffSummary,
  rules: RoomRules,
): boolean {
  if ((rules.diffWarningMode ?? "total_and_criterion") === "total_only") {
    return diff.hasTotalDiffWarning;
  }
  return diff.hasTotalDiffWarning || diff.hasCriterionDiffWarning;
}
