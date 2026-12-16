import type {
  GradeRecord,
  RoomSnapshot,
  SubmissionItem,
} from "../model/DomainTypes";
import { createExcelWorkbook } from "../util/ExcelJsHelper";
import { escapeCsvCell } from "../util/TabularParser";
import { computeItemDiff, isItemDiffFlagged } from "./DiffEngine";
import {
  areAllCriteriaCovered,
  buildDisambiguatedJudgeLabels,
  computeAggregatedItemScore,
  isPassScore,
} from "./ScoringEngine";

interface TabularExportTable {
  headers: string[];
  rows: (string | number)[][];
}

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

  const { summary, criteriaDetail } = buildResultsTables(snapshot);

  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.addRow(summary.headers);
  for (const row of summary.rows) {
    summarySheet.addRow(row);
  }

  const detailSheet = workbook.addWorksheet("CriteriaDetail");
  detailSheet.addRow(criteriaDetail.headers);
  for (const row of criteriaDetail.rows) {
    detailSheet.addRow(row);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer);
}

/**
 * Generates a ZIP archive containing summary.csv and criteria-detail.csv for the room results.
 *
 * @param snapshot complete room snapshot including config, items, and grades
 * @returns binary .zip file payload as Uint8Array
 */
export async function buildResultsCsvZipBytes(
  snapshot: RoomSnapshot,
): Promise<Uint8Array> {
  const { summary, criteriaDetail } = buildResultsTables(snapshot);
  const jszipModule = await import("jszip");
  const JSZip = jszipModule.default;
  const archive = new JSZip();

  archive.file("summary.csv", serializeExportTableToCsv(summary));
  archive.file(
    "criteria-detail.csv",
    serializeExportTableToCsv(criteriaDetail),
  );

  return archive.generateAsync({ type: "uint8array" });
}

function buildResultsTables(snapshot: RoomSnapshot): {
  summary: TabularExportTable;
  criteriaDetail: TabularExportTable;
} {
  const maxReviews = computeMaxReviewColumns(snapshot);
  const gradesByItem = groupGradesByItem(snapshot.grades);
  const judgeLabels = buildDisambiguatedJudgeLabels(snapshot.grades);

  return {
    summary: buildSummaryTable(snapshot, gradesByItem, judgeLabels, maxReviews),
    criteriaDetail: buildCriteriaDetailTable(
      snapshot,
      gradesByItem,
      judgeLabels,
    ),
  };
}

function serializeExportTableToCsv(table: TabularExportTable): string {
  const headerLine = table.headers.map((cell) => escapeCsvCell(cell)).join(",");
  const rowLines = table.rows.map((row) =>
    row.map((cell) => escapeCsvCell(String(cell))).join(","),
  );
  return [headerLine, ...rowLines].join("\n");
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

function buildSummaryTable(
  snapshot: RoomSnapshot,
  gradesByItem: Map<string, GradeRecord[]>,
  judgeLabels: Map<string, string>,
  maxReviews: number,
): TabularExportTable {
  const headers: string[] = ["ID", "Name", "Email", "Tag", "ReviewCount"];

  for (let index = 1; index <= maxReviews; index += 1) {
    headers.push(
      `Judge${String(index)}_Name`,
      `Judge${String(index)}_Score`,
      `Judge${String(index)}_Comment`,
    );
  }
  headers.push(
    "FinalScore",
    "MaxDiff",
    "DiffWarning",
    "Result",
    "DisqualifyReason",
  );

  const rows = snapshot.items.map((item) =>
    buildSummaryRow(
      item,
      gradesByItem.get(item.id) ?? [],
      snapshot,
      judgeLabels,
      maxReviews,
    ),
  );

  return { headers, rows };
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

  if (item.disqualified === true) {
    row.push("", "", "No", "Disqualified", item.disqualifiedReason ?? "");
    return row;
  }

  const finalScore = computeAggregatedItemScore(
    itemGrades,
    snapshot.config.rubric,
    snapshot.config.rules,
  );
  const diff = computeItemDiff(
    item,
    itemGrades,
    snapshot.config.rubric,
    snapshot.config.rules,
  );
  const isCoverageIncomplete =
    snapshot.config.rules.allowBlankScores === true &&
    !areAllCriteriaCovered(itemGrades, snapshot.config.rubric);
  const passStatus = isCoverageIncomplete
    ? null
    : isPassScore(finalScore, snapshot.config.rules.passCutoff);
  const warningLabel = isItemDiffFlagged(diff, snapshot.config.rules)
    ? "Yes"
    : "No";

  row.push(
    finalScore ?? "",
    itemGrades.length >= 2 && diff.totalDiff !== null ? diff.totalDiff : "",
    warningLabel,
    formatResultLabel(passStatus),
    "",
  );

  return row;
}

function formatResultLabel(passStatus: boolean | null): string {
  if (passStatus === null) {
    return "Pending";
  }
  return passStatus ? "Pass" : "Fail";
}

function buildCriteriaDetailTable(
  snapshot: RoomSnapshot,
  gradesByItem: Map<string, GradeRecord[]>,
  judgeLabels: Map<string, string>,
): TabularExportTable {
  const criteria = snapshot.config.rubric.criteria;
  const headers: string[] = [
    "ItemID",
    "ItemName",
    "Tag",
    "Status",
    "JudgeName",
    "SubmittedAt",
    "TotalScore",
    ...criteria.map(
      (criterion) => `${criterion.name} (${String(criterion.maxScore)})`,
    ),
    "Comment",
    "CriterionNotes",
  ];

  const rows: (string | number)[][] = [];
  for (const item of snapshot.items) {
    const itemGrades = gradesByItem.get(item.id) ?? [];
    const itemStatus = item.disqualified === true ? "Disqualified" : "Active";
    for (const grade of itemGrades) {
      const criterionValues = criteria.map((criterion) => {
        const score = grade.scores[criterion.id];
        return score !== undefined && Number.isFinite(score) ? score : "";
      });
      const criterionNotes = criteria
        .flatMap((criterion) => {
          const note = grade.criterionComments?.[criterion.id]?.trim() ?? "";
          return note.length > 0 ? [`[${criterion.name}]: ${note}`] : [];
        })
        .join("\n");
      rows.push([
        item.id,
        item.name,
        item.tag,
        itemStatus,
        judgeLabels.get(grade.id) ?? grade.judgeName,
        new Date(grade.submittedAt).toISOString(),
        grade.totalScore,
        ...criterionValues,
        grade.comment,
        criterionNotes,
      ]);
    }
  }

  return { headers, rows };
}
