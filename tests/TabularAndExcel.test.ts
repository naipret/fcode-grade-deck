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
import { RoomRulesSchema } from "../src/model/DomainSchemas";
import type { RoomSnapshot, SubmissionItem } from "../src/model/DomainTypes";
import { createExcelWorkbook } from "../src/util/ExcelJsHelper";
import {
  buildItemsFromRows,
  buildRubricFromRows,
  buildRubricWorkbookBytes,
  buildSubmissionsWorkbookBytes,
  inferColumnMapping,
  inferRubricColumnMapping,
  listXlsxSheetNames,
  loadXlsxWorkbook,
  parseCsvText,
  parseLoadedXlsxWorkbook,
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

  it("round-trips RoomRules JSON configuration and enforces blank scores aggregation constraint", () => {
    const defaults = createDefaultRoomRules();
    defaults.judgesPerItem = 3;
    defaults.aggregation = "sum";
    defaults.visibility = "blind";
    const serialized = serializeRoomRules(defaults);
    const parsed = parseRoomRulesJson(serialized);
    expect(parsed.judgesPerItem).toBe(3);
    expect(parsed.aggregation).toBe("sum");
    expect(parsed.visibility).toBe("blind");

    const blankRules = {
      ...createDefaultRoomRules(),
      allowBlankScores: true,
      aggregation: "average" as const,
    };
    expect(
      parseRoomRulesJson(serializeRoomRules(blankRules)).allowBlankScores,
    ).toBe(true);
    expect(() =>
      RoomRulesSchema.parse({
        ...createDefaultRoomRules(),
        allowBlankScores: true,
        aggregation: "sum",
      }),
    ).toThrow(/average/i);
  });

  it("supports multi-sheet selection and cached workbook parsing without reloading bytes", async () => {
    const workbook = await createExcelWorkbook();
    const overviewSheet = workbook.addWorksheet("Overview");
    overviewSheet.addRow(["Title", "Spring Contest"]);

    const rubricSheet = workbook.addWorksheet("Rubric");
    rubricSheet.addRow(["Category", "Name", "Max Score"]);
    rubricSheet.addRow(["Design", "Visual Polish", 15]);

    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    const sheetNames = await listXlsxSheetNames(bytes);
    expect(sheetNames).toEqual(["Overview", "Rubric"]);

    const loaded = await loadXlsxWorkbook(bytes);
    const parsedOverview = parseLoadedXlsxWorkbook(loaded, {
      sheetName: "Overview",
      headerRow: 1,
    });
    expect(parsedOverview.headers).toEqual(["Title", "Spring Contest"]);

    const parsedRubric = parseLoadedXlsxWorkbook(loaded, {
      sheetName: "Rubric",
      headerRow: 1,
    });
    expect(parsedRubric.headers).toEqual(["Category", "Name", "Max Score"]);
    expect(parsedRubric.rows).toEqual([
      { Category: "Design", Name: "Visual Polish", "Max Score": "15" },
    ]);

    const viaBytes = await parseTabularBytes(bytes, "multi.xlsx", {
      sheetName: "Rubric",
      headerRow: 1,
    });
    expect(viaBytes.rows).toHaveLength(1);
    expect(() =>
      parseLoadedXlsxWorkbook(loaded, { sheetName: "Missing", headerRow: 1 }),
    ).toThrow(/Worksheet "Missing" was not found/);
  });

  it("preserves accurate 1-based headerRow numbers for both XLSX and CSV with leading empty rows", async () => {
    const csv = [
      "",
      "Contest Rubric Export",
      "",
      "Category,Name,Max Score",
      "Tech,Architecture,25",
      "",
      "Tech,Testing,15",
    ].join("\n");

    const parsedCsv = await parseTabularBytes(
      new TextEncoder().encode(csv),
      "offset.csv",
      { headerRow: 4 },
    );
    expect(parsedCsv.headers).toEqual(["Category", "Name", "Max Score"]);
    expect(parsedCsv.rows).toEqual([
      { Category: "Tech", Name: "Architecture", "Max Score": "25" },
      { Category: "Tech", Name: "Testing", "Max Score": "15" },
    ]);

    const workbook = await createExcelWorkbook();
    const sheet = workbook.addWorksheet("OffsetSheet");
    sheet.getRow(2).getCell(1).value = "Metadata Banner";
    sheet.getRow(4).values = [undefined, "ID", "Name", "Tag"];
    sheet.getRow(6).values = [undefined, "S-1", "Team One", "AI"];
    const xlsxBytes = new Uint8Array(await workbook.xlsx.writeBuffer());

    const parsedXlsx = await parseTabularBytes(xlsxBytes, "offset.xlsx", {
      headerRow: 4,
    });
    expect(parsedXlsx.headers).toEqual(["ID", "Name", "Tag"]);
    expect(parsedXlsx.rows).toEqual([
      { ID: "S-1", Name: "Team One", Tag: "AI" },
    ]);
  });

  it("normalizes sparse Excel rows, resolves merged cells via master, and drops blank separator columns", async () => {
    const workbook = await createExcelWorkbook();
    const sheet = workbook.addWorksheet("MergedSparse");

    sheet.getRow(1).getCell(1).value = "Category";
    sheet.getRow(1).getCell(2).value = "Criterion";
    sheet.getRow(1).getCell(4).value = "Max Score";
    sheet.getRow(1).getCell(5).value = "Notes";

    sheet.getRow(2).getCell(1).value = "Engineering";
    sheet.getRow(2).getCell(2).value = "Code Quality";
    sheet.getRow(2).getCell(4).value = 20;

    sheet.getRow(3).getCell(2).value = "Reliability";
    sheet.getRow(3).getCell(4).value = 15;
    sheet.getRow(3).getCell(5).value = "Include tests";
    sheet.mergeCells("A2:A3");

    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    const parsed = await parseTabularBytes(bytes, "merged.xlsx");

    expect(parsed.headers).toEqual([
      "Category",
      "Criterion",
      "Max Score",
      "Notes",
    ]);
    expect(parsed.rows).toEqual([
      {
        Category: "Engineering",
        Criterion: "Code Quality",
        "Max Score": "20",
        Notes: "",
      },
      {
        Category: "Engineering",
        Criterion: "Reliability",
        "Max Score": "15",
        Notes: "Include tests",
      },
    ]);
  });

  it("resolves horizontal merged header cells via master and drops blank separator columns in CSV", async () => {
    const workbook = await createExcelWorkbook();
    const sheet = workbook.addWorksheet("HorizontalMerge");
    sheet.getRow(1).getCell(1).value = "Evaluation";
    sheet.getRow(1).getCell(3).value = "Max Score";
    sheet.mergeCells("A1:B1");
    sheet.getRow(2).getCell(1).value = "Design";
    sheet.getRow(2).getCell(2).value = "Clarity";
    sheet.getRow(2).getCell(3).value = 20;

    const xlsxBytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    const parsedXlsx = await parseTabularBytes(
      xlsxBytes,
      "horizontal-merge.xlsx",
    );
    expect(parsedXlsx.headers).toEqual([
      "Evaluation",
      "Evaluation (2)",
      "Max Score",
    ]);
    expect(parsedXlsx.rows).toEqual([
      {
        Evaluation: "Design",
        "Evaluation (2)": "Clarity",
        "Max Score": "20",
      },
    ]);

    const csv = [
      "Header Banner,,,",
      "",
      "ID,,Name,Tag",
      "SUB-1,,Alice,AI",
    ].join("\r\n");
    const parsedCsv = await parseTabularBytes(
      new TextEncoder().encode(csv),
      "separator.csv",
      { headerRow: 3 },
    );
    expect(parsedCsv.headers).toEqual(["ID", "Name", "Tag"]);
    expect(parsedCsv.rows).toEqual([{ ID: "SUB-1", Name: "Alice", Tag: "AI" }]);
  });

  it("throws clear errors when headerRow is out of range for CSV or XLSX", async () => {
    const csvBytes = new TextEncoder().encode("ID,Name\n1,Alice\n");
    await expect(
      parseTabularBytes(csvBytes, "bounds.csv", { headerRow: 0 }),
    ).rejects.toThrow(/at least 1/);
    await expect(
      parseTabularBytes(csvBytes, "bounds.csv", { headerRow: 5 }),
    ).rejects.toThrow(/out of range/i);

    const workbook = await createExcelWorkbook();
    const sheet = workbook.addWorksheet("Data");
    sheet.addRow(["ID", "Name"]);
    sheet.addRow(["1", "Alice"]);
    const xlsxBytes = new Uint8Array(await workbook.xlsx.writeBuffer());

    await expect(
      parseTabularBytes(xlsxBytes, "bounds.xlsx", { headerRow: -1 }),
    ).rejects.toThrow(/at least 1/);
    await expect(
      parseTabularBytes(xlsxBytes, "bounds.xlsx", { headerRow: 3 }),
    ).rejects.toThrow(/out of range/i);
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

  it("exports Pending result, blank TotalDiff, and blank omitted cells in allowBlankScores mode", async () => {
    const rubric = createMultiCriteriaTestRubric();
    const rules = {
      ...createDefaultRoomRules(),
      allowBlankScores: true,
      aggregation: "average" as const,
    };
    const snapshot: RoomSnapshot = {
      config: {
        roomId: "room-blank-xlsx",
        title: "Blank Export",
        hostName: "HostUser",
        createdAt: 1000,
        rules,
        rubric,
      },
      items: [
        {
          id: "TEAM-2",
          name: "Split Team",
          email: "split@example.test",
          tag: "AI",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
      ],
      grades: [
        {
          id: "TEAM-2:j1",
          itemId: "TEAM-2",
          judgeName: "Judge1",
          scores: { "hack-problem": 0 },
          totalScore: 0,
          comment: "",
          submittedAt: 2000,
          updatedAt: 2000,
        },
        {
          id: "TEAM-2:j2",
          itemId: "TEAM-2",
          judgeName: "Judge2",
          scores: { "hack-tech": 25 },
          totalScore: 25,
          comment: "",
          submittedAt: 3000,
          updatedAt: 3000,
        },
      ],
      locks: [],
      connectedPeers: 2,
      hostOnline: true,
    };

    const zipBytes = await buildResultsCsvZipBytes(snapshot);
    const zip = await JSZip.loadAsync(zipBytes);
    const summaryCsv = await zip.file("summary.csv")?.async("string");
    const detailCsv = await zip.file("criteria-detail.csv")?.async("string");
    const summaryMatrix = parseCsvText(summaryCsv ?? "");
    const detailMatrix = parseCsvText(detailCsv ?? "");

    expect(summaryMatrix[1]).toContain("Pending");
    expect(summaryMatrix[1]).toContain("25");
    const maxDiffIndex = summaryMatrix[0]?.indexOf("MaxDiff") ?? -1;
    expect(maxDiffIndex).toBeGreaterThan(-1);
    expect(summaryMatrix[1]?.[maxDiffIndex]).toBe("");

    const problemCol =
      detailMatrix[0]?.findIndex((h) => h.startsWith("Problem Fit")) ?? -1;
    const techCol =
      detailMatrix[0]?.findIndex((h) => h.startsWith("Technical Execution")) ??
      -1;
    expect(detailMatrix[1]?.[problemCol]).toBe("0");
    expect(detailMatrix[1]?.[techCol]).toBe("");
    expect(detailMatrix[2]?.[problemCol]).toBe("");
    expect(detailMatrix[2]?.[techCol]).toBe("25");
  });

  it("exports Disqualified result, reason, blank FinalScore and MaxDiff, and Status in CriteriaDetail", async () => {
    const rubric = createMultiCriteriaTestRubric();
    const rules = createDefaultRoomRules();
    const snapshot: RoomSnapshot = {
      config: {
        roomId: "room-dq-xlsx",
        title: "DQ Export",
        hostName: "HostUser",
        createdAt: 1000,
        rules,
        rubric,
      },
      items: [
        {
          id: "TEAM-DQ",
          name: "Absent Team",
          email: "absent@example.test",
          tag: "AI",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
          disqualified: true,
          disqualifiedReason: "Absent",
          disqualifiedAt: 4000,
          disqualifiedBy: "HostUser",
        },
      ],
      grades: [
        {
          id: "TEAM-DQ:j1",
          itemId: "TEAM-DQ",
          judgeName: "Judge1",
          scores: {
            "hack-problem": 10,
            "hack-tech": 10,
            "hack-innovation": 10,
            "hack-ux": 10,
            "hack-pitch": 10,
          },
          totalScore: 50,
          comment: "Before DQ",
          submittedAt: 2000,
          updatedAt: 2000,
        },
      ],
      locks: [],
      connectedPeers: 1,
      hostOnline: true,
    };

    const zipBytes = await buildResultsCsvZipBytes(snapshot);
    const zip = await JSZip.loadAsync(zipBytes);
    const summaryCsv = await zip.file("summary.csv")?.async("string");
    const detailCsv = await zip.file("criteria-detail.csv")?.async("string");
    const summaryMatrix = parseCsvText(summaryCsv ?? "");
    const detailMatrix = parseCsvText(detailCsv ?? "");

    const headers = summaryMatrix[0] ?? [];
    const row = summaryMatrix[1] ?? [];
    expect(row[headers.indexOf("Result")]).toBe("Disqualified");
    expect(row[headers.indexOf("DisqualifyReason")]).toBe("Absent");
    expect(row[headers.indexOf("FinalScore")]).toBe("");
    expect(row[headers.indexOf("MaxDiff")]).toBe("");

    const detailHeaders = detailMatrix[0] ?? [];
    const detailRow = detailMatrix[1] ?? [];
    expect(detailRow[detailHeaders.indexOf("Status")]).toBe("Disqualified");
  });
});
