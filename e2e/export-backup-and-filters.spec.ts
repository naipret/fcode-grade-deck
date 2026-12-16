import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import {
  attachErrorCollectors,
  completeJudgeNameModal,
  createRoomViaWizard,
  openItemGrading,
} from "./helpers/appActions";

test.describe("Dashboard filters, Excel export, and JSON backup", () => {
  test("filters submissions, exports readable XLSX results, and prefills wizard from JSON backup", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await page.goto("/");
    await completeJudgeNameModal(page, "Export Host");

    const { roomId } = await createRoomViaWizard(page, {
      title: "Export Backup Room",
      roomPassword: "export-room-pw",
      hostPassword: "export-host-pw",
      criterionName: "Impact",
      criterionMaxScore: 10,
      judgesPerItem: 1,
      passCutoff: 5,
      manualItems: [
        { id: "EXP-1", name: "Gamma Project" },
        { id: "EXP-2", name: "Delta Project" },
      ],
    });

    await openItemGrading(page, "EXP-1");
    await page.getByRole("textbox", { name: "Impact", exact: true }).fill("8");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Export Backup Room" }),
    ).toBeVisible();

    await page.getByLabel("Search submissions").fill("Delta");
    await expect(page.getByText("Delta Project")).toBeVisible();
    await expect(page.getByText("Gamma Project")).toHaveCount(0);
    await page.getByLabel("Search submissions").fill("");

    await page.getByRole("button", { name: "Complete" }).click();
    await expect(page.getByText("Gamma Project")).toBeVisible();
    await expect(page.getByText("Delta Project")).toHaveCount(0);

    await page.getByRole("button", { name: "Ungraded" }).click();
    await expect(page.getByText("Delta Project")).toBeVisible();
    await expect(page.getByText("Gamma Project")).toHaveCount(0);

    await page.getByRole("button", { name: "All" }).click();
    await expect(
      page.locator("div.rounded-xl", { hasText: "Final score ≥ 5" }),
    ).toContainText("1 / 1");

    await page.getByRole("button", { name: "Manage" }).click();
    await page.getByRole("button", { name: "Rules" }).click();
    await page.locator("#manage-rule-cutoff").fill("9");
    await page
      .locator("#manage-rule-alert-row-highlight")
      .selectOption("fail_and_disqualified");
    await page.getByRole("button", { name: "Save" }).click();

    await page.getByRole("button", { name: "Dashboard" }).click();
    await expect(
      page.locator("div.rounded-xl", { hasText: "Final score ≥ 9" }),
    ).toContainText("0 / 1");
    await expect(page.locator("tbody tr", { hasText: "EXP-1" })).toHaveClass(
      /bg-error\/10/,
    );

    await page.getByRole("button", { name: "Manage" }).click();

    await page.getByRole("button", { name: "Export", exact: true }).click();
    const exportDialog = page.locator("dialog[open]");
    await expect(
      exportDialog.getByRole("heading", { name: "Export Results" }),
    ).toBeVisible();
    await expect(
      exportDialog.getByRole("button", { name: /Excel \(\.xlsx\)/ }),
    ).toBeVisible();
    await expect(
      exportDialog.getByRole("button", { name: /CSV \(\.zip\)/ }),
    ).toBeVisible();

    const [xlsxDownload] = await Promise.all([
      page.waitForEvent("download"),
      exportDialog.getByRole("button", { name: /Excel \(\.xlsx\)/ }).click(),
    ]);
    expect(xlsxDownload.suggestedFilename()).toBe(`${roomId}-grades.xlsx`);
    const xlsxPath = await xlsxDownload.path();
    expect(xlsxPath.length).toBeGreaterThan(0);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(xlsxPath);
    expect(workbook.worksheets.length).toBeGreaterThanOrEqual(2);
    const firstSheetText = JSON.stringify(
      workbook.worksheets[0]?.getSheetValues() ?? [],
    );
    expect(firstSheetText).toContain("Gamma Project");

    await page.getByRole("button", { name: "Export", exact: true }).click();
    const [zipDownload] = await Promise.all([
      page.waitForEvent("download"),
      page
        .locator("dialog[open]")
        .getByRole("button", { name: /CSV \(\.zip\)/ })
        .click(),
    ]);
    expect(zipDownload.suggestedFilename()).toBe(`${roomId}-grades-csv.zip`);
    const zipPath = await zipDownload.path();
    expect(zipPath.length).toBeGreaterThan(0);

    const zipArchive = await JSZip.loadAsync(readFileSync(zipPath));
    expect(Object.keys(zipArchive.files).sort()).toEqual([
      "criteria-detail.csv",
      "summary.csv",
    ]);
    const summaryCsv = await zipArchive.file("summary.csv")?.async("string");
    const detailCsv = await zipArchive
      .file("criteria-detail.csv")
      ?.async("string");
    expect(summaryCsv).toContain("Gamma Project");
    expect(detailCsv).toContain("Gamma Project");

    const [backupDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Backup" }).click(),
    ]);
    expect(backupDownload.suggestedFilename()).toBe(`${roomId}-backup.json`);
    const backupPath = await backupDownload.path();
    expect(backupPath.length).toBeGreaterThan(0);
    const backupJson = JSON.parse(readFileSync(backupPath, "utf8")) as Record<
      string,
      unknown
    >;
    expect(backupJson).toHaveProperty("config");
    expect(backupJson).toHaveProperty("items");

    await page.getByRole("link", { name: "Create" }).click();
    await page
      .locator("dialog[open]")
      .getByRole("button", { name: "Leave" })
      .click();
    await expect(page.locator("#host-room-title")).toBeVisible();

    await page
      .locator('input[accept=".json"]')
      .nth(1)
      .setInputFiles(backupPath);
    await expect(page.getByText(`Loaded backup ${roomId}.`)).toBeVisible();
    await expect(page.locator("#host-room-title")).toHaveValue(
      "Export Backup Room",
    );
    await expect(page.getByLabel("Criterion 1", { exact: true })).toHaveValue(
      "Impact",
    );

    errors.assertNoErrors();
  });
});
