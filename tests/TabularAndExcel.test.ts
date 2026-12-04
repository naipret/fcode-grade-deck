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
import { buildResultsWorkbookBytes } from "../src/controller/ExcelExporter";
import type { RoomSnapshot } from "../src/model/DomainTypes";
import { createExcelWorkbook } from "../src/util/ExcelJsHelper";
import {
  buildItemsFromRows,
  inferColumnMapping,
  parseRubricCsv,
  parseRubricJson,
  parseTabularBytes,
  serializeRubricCsv,
  serializeRubricJson,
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
  });
});
