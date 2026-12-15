import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import {
  createDefaultRoomRules,
  parseRoomRulesJson,
  serializeRoomRules,
} from "../src/config/DefaultRules";
import {
  createMultiCriteriaTestRubric,
  createPenaltyTestRubric,
} from "./helpers/TestRubrics";
import {
  buildResultsCsvZipBytes,
  buildResultsWorkbookBytes,
} from "../src/controller/ExcelExporter";
import type { RoomSnapshot, SubmissionItem } from "../src/model/DomainTypes";
import { createExcelWorkbook } from "../src/util/ExcelJsHelper";
import {
  buildItemsFromRows,
  buildRubricFromRows,
  buildRubricWorkbookBytes,
  buildSubmissionsWorkbookBytes,
  inferColumnMapping,
  inferRubricColumnMapping,
  parseCsvText,
  parseRubricCsv,
  parseRubricJson,
  parseTabularBytes,
  serializeRubricCsv,
  serializeRubricJson,
  serializeSubmissionsCsv,
} from "../src/util/TabularParser";

describe("TabularParser and Rules Config", () => {
  it("imports CSV datasets with flexible column mapping and First/Last Name combination", async () => {
    const csv = [
      "\ufeffStudent ID,First Name,Last Name,Personal Email,Cohort,Portfolio URL,Attachment",
      'SUB-01,An,"Nguyen, Van",an@example.test,Cohort Alpha,https://example.test/an,SUB-01_An.PDF',
      "SUB-02,Binh,Tran,binh@example.test,Cohort Beta,,SUB-02_Binh.pdf",
    ].join("\n");

    const parsed = await parseTabularBytes(
      new TextEncoder().encode(csv),
      "candidates.csv",
    );
    const mapping = inferColumnMapping(parsed.headers);
    expect(mapping.id).toBe("Student ID");
    expect(mapping.email).toBe("Personal Email");
    expect(mapping.fileReference).toBe("Attachment");

    const items = buildItemsFromRows(parsed.rows, mapping);
    expect(items).toHaveLength(2);
    expect(items[0]?.id).toBe("SUB-01");
    expect(items[0]?.name).toBe("Nguyen, Van An");
    expect(items[0]?.externalUrl).toBe("https://example.test/an");
  });

  it("imports XLSX datasets cleanly", async () => {
    const workbook = await createExcelWorkbook();
    const sheet = workbook.addWorksheet("Submissions");
    sheet.addRow(["ID", "Full Name", "Email", "Tag", "File"]);
    sheet.addRow([
      "PRJ-01",
      "Team Horizon",
      "horizon@example.test",
      "Web",
      "horizon.pdf",
    ]);
    const xlsxBuffer = await workbook.xlsx.writeBuffer();

    const parsed = await parseTabularBytes(
      new Uint8Array(xlsxBuffer),
      "submissions.xlsx",
    );
    const mapping = inferColumnMapping(parsed.headers);
    const items = buildItemsFromRows(parsed.rows, mapping);
    expect(items).toHaveLength(1);
    expect(items[0]?.id).toBe("PRJ-01");
    expect(items[0]?.name).toBe("Team Horizon");
    expect(items[0]?.tag).toBe("Web");
  });

  it("round-trips Rubric CSV and JSON including open-ended ? penalties", () => {
    const original = createPenaltyTestRubric();
    const csv = serializeRubricCsv(original);
    const fromCsv = parseRubricCsv(csv, original.name);
    expect(fromCsv.criteria).toHaveLength(original.criteria.length);
    const openPenalty = fromCsv.criteria.find(
      (criterion) => criterion.minScore === null,
    );
    expect(openPenalty).toBeDefined();

    const json = serializeRubricJson(original);
    const fromJson = parseRubricJson(json);
    expect(fromJson.criteria[0]?.name).toBe(original.criteria[0]?.name);
  });

  it("round-trips Rubric XLSX with column mapping including open-ended ? penalties", async () => {
    const original = createPenaltyTestRubric();
    const xlsxBytes = await buildRubricWorkbookBytes(original);
    const parsed = await parseTabularBytes(xlsxBytes, "rubric.xlsx");
    const mapping = inferRubricColumnMapping(parsed.headers);
    expect(mapping.name).toBe("name");
    expect(mapping.maxScore).toBe("maxScore");
    expect(mapping.minScore).toBe("minScore");

    const rebuilt = buildRubricFromRows(parsed.rows, mapping, original.name);
    expect(rebuilt.criteria).toHaveLength(original.criteria.length);
    expect(
      rebuilt.criteria.find((criterion) => criterion.minScore === null),
    ).toBeDefined();
    expect(rebuilt.criteria[0]?.name).toBe(original.criteria[0]?.name);
  });

  it("defaults empty maxScore cleanly and deduplicates duplicate headers", async () => {
    const csv = [
      "name,maxScore,Notes,Notes",
      "Clarity,,First note,Second note",
      "Impact,,Only first,",
    ].join("\n");

    const parsed = await parseTabularBytes(
      new TextEncoder().encode(csv),
      "rubric-edge.csv",
    );
    expect(parsed.headers).toEqual(["name", "maxScore", "Notes", "Notes (2)"]);
    expect(parsed.rows[0]?.Notes).toBe("First note");
    expect(parsed.rows[0]?.["Notes (2)"]).toBe("Second note");

    const mapping = inferRubricColumnMapping(parsed.headers);
    expect(mapping.name).toBe("name");

    const rubric = buildRubricFromRows(parsed.rows, mapping, "Edge Rubric");
    expect(rubric.criteria[0]?.maxScore).toBe(10);
    expect(rubric.criteria[1]?.maxScore).toBe(10);
  });

  it("round-trips Submissions XLSX and CSV exports cleanly", async () => {
    const items: SubmissionItem[] = [
      {
        id: "SUB-10",
        name: "Alice Nguyen",
        email: "alice@example.test",
        tag: "Design",
        externalUrl: "https://example.test/portfolio",
        fileReference: "pdfs/sample-resume-01.pdf",
        metadata: {},
        media: null,
      },
    ];

    const csv = serializeSubmissionsCsv(items);
    const parsedCsv = await parseTabularBytes(
      new TextEncoder().encode(csv),
      "submissions.csv",
    );
    const csvItems = buildItemsFromRows(
      parsedCsv.rows,
      inferColumnMapping(parsedCsv.headers),
    );
    expect(csvItems[0]?.id).toBe("SUB-10");
    expect(csvItems[0]?.fileReference).toBe("pdfs/sample-resume-01.pdf");

    const xlsxBytes = await buildSubmissionsWorkbookBytes(items);
    const parsedXlsx = await parseTabularBytes(xlsxBytes, "submissions.xlsx");
    const xlsxItems = buildItemsFromRows(
      parsedXlsx.rows,
      inferColumnMapping(parsedXlsx.headers),
    );
    expect(xlsxItems[0]?.id).toBe("SUB-10");
    expect(xlsxItems[0]?.name).toBe("Alice Nguyen");
    expect(xlsxItems[0]?.fileReference).toBe("pdfs/sample-resume-01.pdf");
  });

  it("round-trips RoomRules JSON configuration", () => {
    const defaults = createDefaultRoomRules();
    defaults.judgesPerItem = 3;
    defaults.aggregation = "trimmed_mean";
    defaults.visibility = "blind";
    const serialized = serializeRoomRules(defaults);
    const parsed = parseRoomRulesJson(serialized);
    expect(parsed.judgesPerItem).toBe(3);
    expect(parsed.aggregation).toBe("trimmed_mean");
    expect(parsed.visibility).toBe("blind");
  });
});

describe("ExcelExporter", () => {
  it("builds a two-sheet .xlsx workbook containing Summary and CriteriaDetail", async () => {
    const rubric = createMultiCriteriaTestRubric();
    const rules = createDefaultRoomRules();
    const snapshot: RoomSnapshot = {
      config: {
        roomId: "room-xlsx",
        title: "Hackathon Finals",
        hostName: "HostUser",
        createdAt: 1000,
        rules,
        rubric,
      },
      items: [
        {
          id: "TEAM-1",
          name: "Alpha Builders",
          email: "alpha@example.test",
          tag: "AI",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
      ],
      grades: [
        {
          id: "TEAM-1:judge-a4f2",
          itemId: "TEAM-1",
          judgeName: "Minh",
          judgeId: "judge-a4f2",
          scores: {
            "hack-problem": 20,
            "hack-tech": 25,
            "hack-innovation": 15,
            "hack-ux": 12,
            "hack-pitch": 8,
          },
          totalScore: 80,
          comment: "Strong execution",
          criterionComments: {
            "hack-problem": "Clear problem statement",
            "hack-tech": "Clean architecture",
          },
          submittedAt: 2000,
          updatedAt: 2000,
        },
        {
          id: "TEAM-1:judge-b7c9",
          itemId: "TEAM-1",
          judgeName: "Minh",
          judgeId: "judge-b7c9",
          scores: {
            "hack-problem": 18,
            "hack-tech": 22,
            "hack-innovation": 14,
            "hack-ux": 10,
            "hack-pitch": 6,
          },
          totalScore: 70,
          comment: "Solid prototype",
          submittedAt: 3000,
          updatedAt: 3000,
        },
      ],
      locks: [],
      connectedPeers: 2,
      hostOnline: true,
    };

    const bytes = await buildResultsWorkbookBytes(snapshot);
    const workbook = await createExcelWorkbook();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await workbook.xlsx.load(copy.buffer);

    const summarySheet = workbook.getWorksheet("Summary");
    const detailSheet = workbook.getWorksheet("CriteriaDetail");
    expect(summarySheet).toBeDefined();
    expect(detailSheet).toBeDefined();
    expect(summarySheet?.rowCount).toBe(2);
    expect(detailSheet?.rowCount).toBe(3);

    const summaryRowValues = summarySheet?.getRow(2).values as unknown[];
    expect(summaryRowValues).toContain("TEAM-1");
    expect(summaryRowValues).toContain(75);
    expect(summaryRowValues).toContain("Pass");
    expect(summaryRowValues).toContain("Minh · a4f2");
    expect(summaryRowValues).toContain("Minh · b7c9");

    const zipBytes = await buildResultsCsvZipBytes(snapshot);
    const zip = await JSZip.loadAsync(zipBytes);
    expect(Object.keys(zip.files).sort()).toEqual([
      "criteria-detail.csv",
      "summary.csv",
    ]);

    const summaryCsv = await zip.file("summary.csv")?.async("string");
    const detailCsv = await zip.file("criteria-detail.csv")?.async("string");
    expect(summaryCsv).toBeDefined();
    expect(detailCsv).toBeDefined();

    const summaryMatrix = parseCsvText(summaryCsv ?? "");
    const detailMatrix = parseCsvText(detailCsv ?? "");
    expect(summaryMatrix).toHaveLength(2);
    expect(summaryMatrix[1]).toContain("TEAM-1");
    expect(summaryMatrix[1]).toContain("75");
    expect(summaryMatrix[1]).toContain("Pass");
    expect(summaryMatrix[1]).toContain("Minh · a4f2");
    expect(detailMatrix).toHaveLength(3);
    expect(detailMatrix[0]).toContain("ItemID");
    expect(detailMatrix[0]).toContain("CriterionNotes");
    expect(detailMatrix[1]).toContain("Strong execution");
    expect(detailMatrix[1]).toContain(
      "[Problem Fit]: Clear problem statement\n[Technical Execution]: Clean architecture",
    );
    const detailSheetRow2 = detailSheet?.getRow(2).values as unknown[];
    expect(detailSheetRow2).toContain(
      "[Problem Fit]: Clear problem statement\n[Technical Execution]: Clean architecture",
    );
  });
});
