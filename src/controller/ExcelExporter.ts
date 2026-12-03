import type {
  GradeRecord,
  RoomSnapshot,
  SubmissionItem,
} from "../model/DomainTypes";
import { createExcelWorkbook } from "../util/ExcelJsHelper";
import { computeItemDiff } from "./DiffEngine";
import {
  aggregateScores,
  buildDisambiguatedJudgeLabels,
  isPassScore,
} from "./ScoringEngine";

/**
 * Generates a two-sheet Excel (.xlsx) workbook with Summary and CriteriaDetail sheets.
 *
 * @param snapshot complete room snapshot including config, items, and grades
 * @returns binary .xlsx file payload as Uint8Array
 */
export async function buildResultsWorkbookBytes(
  snapshot: RoomSnapshot,
): Promise<Uint8Array> {
  const workbook = await createExcelWorkbook();
  workbook.creator = snapshot.config.hostName;
  workbook.created = new Date();

  const maxReviews = computeMaxReviewColumns(snapshot);
  const gradesByItem = groupGradesByItem(snapshot.grades);
  const judgeLabels = buildDisambiguatedJudgeLabels(snapshot.grades);

  populateSummarySheet(
    workbook,
    snapshot,
    gradesByItem,
    judgeLabels,
    maxReviews,
  );
  populateCriteriaDetailSheet(workbook, snapshot, gradesByItem, judgeLabels);

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer);
}

function computeMaxReviewColumns(snapshot: RoomSnapshot): number {
  const gradesByItem = groupGradesByItem(snapshot.grades);
  let maxSeen = snapshot.config.rules.judgesPerItem;
  for (const list of gradesByItem.values()) {
    if (list.length > maxSeen) {
      maxSeen = list.length;
    }
  }
  return Math.max(1, maxSeen);
}

function groupGradesByItem(
  grades: readonly GradeRecord[],
): Map<string, GradeRecord[]> {
  const grouped = new Map<string, GradeRecord[]>();
  for (const grade of grades) {
    const existing = grouped.get(grade.itemId);
    if (existing !== undefined) {
      existing.push(grade);
    } else {
      grouped.set(grade.itemId, [grade]);
    }
  }
  for (const list of grouped.values()) {
    list.sort((left, right) => left.submittedAt - right.submittedAt);
  }
  return grouped;
}

function populateSummarySheet(
  workbook: Awaited<ReturnType<typeof createExcelWorkbook>>,
  snapshot: RoomSnapshot,
  gradesByItem: Map<string, GradeRecord[]>,
  judgeLabels: Map<string, string>,
  maxReviews: number,
): void {
  const sheet = workbook.addWorksheet("Summary");
  const headers: string[] = ["ID", "Name", "Email", "Tag", "ReviewCount"];

  for (let index = 1; index <= maxReviews; index += 1) {
    headers.push(
      `Judge${String(index)}_Name`,
      `Judge${String(index)}_Score`,
      `Judge${String(index)}_Comment`,
    );
  }
  headers.push("FinalScore", "MaxDiff", "DiffWarning", "Result");
  sheet.addRow(headers);

  for (const item of snapshot.items) {
    sheet.addRow(
      buildSummaryRow(
        item,
        gradesByItem.get(item.id) ?? [],
        snapshot,
        judgeLabels,
        maxReviews,
      ),
    );
  }
}

function buildSummaryRow(
  item: SubmissionItem,
  itemGrades: readonly GradeRecord[],
  snapshot: RoomSnapshot,
  judgeLabels: Map<string, string>,
  maxReviews: number,
): (string | number)[] {
  const row: (string | number)[] = [
    item.id,
    item.name,
    item.email,
    item.tag,
    itemGrades.length,
  ];

  for (let index = 0; index < maxReviews; index += 1) {
    const grade = itemGrades[index];
    if (grade !== undefined) {
      row.push(
        judgeLabels.get(grade.id) ?? grade.judgeName,
        grade.totalScore,
        grade.comment,
      );
    } else {
      row.push("", "", "");
    }
  }

  const finalScore = aggregateScores(
    itemGrades.map((grade) => grade.totalScore),
    snapshot.config.rules.aggregation,
  );
  const diff = computeItemDiff(
    item,
    itemGrades,
    snapshot.config.rubric,
    snapshot.config.rules,
  );
  const passStatus = isPassScore(finalScore, snapshot.config.rules.passCutoff);
  const warningLabel =
    diff.hasTotalDiffWarning || diff.hasCriterionDiffWarning ? "Yes" : "No";

  row.push(
    finalScore ?? "",
    itemGrades.length >= 2 ? diff.totalDiff : "",
    warningLabel,
    formatResultLabel(passStatus),
  );

  return row;
}

function formatResultLabel(passStatus: boolean | null): string {
  if (passStatus === null) {
    return "Pending";
  }
  return passStatus ? "Pass" : "Fail";
}

function populateCriteriaDetailSheet(
  workbook: Awaited<ReturnType<typeof createExcelWorkbook>>,
  snapshot: RoomSnapshot,
  gradesByItem: Map<string, GradeRecord[]>,
  judgeLabels: Map<string, string>,
): void {
  const sheet = workbook.addWorksheet("CriteriaDetail");
  const criteria = snapshot.config.rubric.criteria;
  const headers: string[] = [
    "ItemID",
    "ItemName",
    "Tag",
    "JudgeName",
    "SubmittedAt",
    "TotalScore",
    ...criteria.map(
      (criterion) => `${criterion.name} (${String(criterion.maxScore)})`,
    ),
    "Comment",
  ];
  sheet.addRow(headers);

  for (const item of snapshot.items) {
    const itemGrades = gradesByItem.get(item.id) ?? [];
    for (const grade of itemGrades) {
      const criterionValues = criteria.map(
        (criterion) => grade.scores[criterion.id] ?? 0,
      );
      sheet.addRow([
        item.id,
        item.name,
        item.tag,
        judgeLabels.get(grade.id) ?? grade.judgeName,
        new Date(grade.submittedAt).toISOString(),
        grade.totalScore,
        ...criterionValues,
        grade.comment,
      ]);
    }
  }
}
