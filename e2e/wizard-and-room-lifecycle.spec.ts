import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";
import {
  attachErrorCollectors,
  completeJudgeNameModal,
  createRoomViaWizard,
} from "./helpers/appActions";

test.describe("Wizard and room lifecycle", () => {
  test("supports judge onboarding, rename, theme toggle, and sidebar collapse", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);

    await page.goto("/");
    await completeJudgeNameModal(page, "Initial Judge");
    await expect(
      page.getByRole("heading", { name: "Welcome, Initial Judge" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Initial Judge" }).click();
    await page.locator("#dialog-judge-name").fill("Renamed Judge");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(
      page.getByRole("heading", { name: "Welcome, Renamed Judge" }),
    ).toBeVisible();

    const initialTheme = await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    );
    await page
      .getByRole("button", { name: /Switch to (dark|light) theme/ })
      .click();
    const toggledTheme = await page.evaluate(() =>
      document.documentElement.getAttribute("data-theme"),
    );
    expect(toggledTheme).not.toBe(initialTheme);

    await page.getByTitle("Collapse sidebar").click();
    await expect(page.getByTitle("Expand sidebar")).toBeVisible();
    await page.getByTitle("Expand sidebar").click();
    await expect(page.getByTitle("Collapse sidebar")).toBeVisible();

    errors.assertNoErrors();
  });

  test("validates wizard steps incrementally and imports CSV roster via column mapping", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const tempDir = mkdtempSync(join(tmpdir(), "grade-deck-e2e-wizard-"));
    const csvPath = join(tempDir, "candidates.csv");
    writeFileSync(
      csvPath,
      "ID,Name,Email,Tag\nCAND-1,Alice Tran,alice@example.com,Web\nCAND-2,Bob Le,bob@example.com,AI\n",
      "utf8",
    );

    try {
      await page.goto("/");
      await completeJudgeNameModal(page, "Wizard Host");
      await page.goto("/#/host");

      await page.locator("#host-room-title").fill("Validation Room");
      await page.getByRole("button", { name: "3. Rules" }).click();
      await page.getByRole("button", { name: "Launch" }).click();
      await expect(page.locator("#host-room-password")).toHaveAttribute(
        "aria-invalid",
        "true",
      );
      await expect(page.locator("#host-host-password")).toHaveAttribute(
        "aria-invalid",
        "true",
      );

      await page.locator("#host-room-password").fill("room-123");
      await expect(page.locator("#host-room-password")).toHaveAttribute(
        "aria-invalid",
        "false",
      );
      await page.locator("#host-host-password").fill("host-123");
      await expect(page.locator("#host-host-password")).toHaveAttribute(
        "aria-invalid",
        "false",
      );

      await page.getByRole("button", { name: "Launch" }).click();
      await expect(
        page.getByText("Add at least one rubric criterion in Step 1."),
      ).toBeVisible();

      await page.getByRole("button", { name: "Add", exact: true }).click();
      const criterionDialog = page.locator("dialog[open]");
      await criterionDialog.locator("#wizard-criterion-name").fill("   ");
      await criterionDialog
        .getByRole("button", { name: "Add", exact: true })
        .click();
      await expect(
        criterionDialog.getByText("Criterion name is required."),
      ).toBeVisible();
      await criterionDialog.locator("#wizard-criterion-name").fill("Design");
      await criterionDialog
        .getByRole("button", { name: "Add", exact: true })
        .click();
      await expect(criterionDialog).toHaveCount(0);
      await expect(
        page.getByText("Criteria (1 criterion, 1 category)"),
      ).toBeVisible();
      await expect(page.locator("tbody tr").first()).toContainText("Design");

      await page.getByRole("button", { name: "Next" }).click();
      await expect(page.locator("#host-room-title")).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Files", exact: true }),
      ).toBeVisible();

      await page.getByRole("button", { name: "Next" }).click();
      await page.getByRole("button", { name: "Launch" }).click();
      await expect(
        page.getByText("Add or upload at least one submission in Step 2."),
      ).toBeVisible();

      await page.locator('input[accept=".xlsx,.csv"]').setInputFiles(csvPath);
      await expect(
        page.getByRole("heading", { name: "Map Submission Columns" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Apply" }).click();
      await expect(page.getByText("Imported 2 submissions.")).toBeVisible();

      await page.getByRole("button", { name: "Next" }).click();
      await page.getByRole("button", { name: "Launch" }).click();
      await expect(
        page.getByRole("heading", { name: "Validation Room" }),
      ).toBeVisible();
      await expect(page.getByText("Alice Tran")).toBeVisible();
      await expect(page.getByText("Bob Le")).toBeVisible();

      errors.assertNoErrors();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("enforces host password on saved room resume and delete", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page, [401, 403]);

    await page.goto("/");
    await completeJudgeNameModal(page, "Lifecycle Host");

    const { roomId } = await createRoomViaWizard(page, {
      title: "Lifecycle Room",
      roomPassword: "room-pw",
      hostPassword: "host-pw",
      criterionName: "Clarity",
      manualItems: [{ id: "SUB-1", name: "First Candidate" }],
    });

    await page.getByRole("button", { name: "Leave" }).click();
    await page
      .locator("dialog[open]")
      .getByRole("button", { name: "Leave" })
      .click();
    await expect(page.getByRole("heading", { name: /Welcome,/ })).toBeVisible();

    const savedRow = page
      .locator(".card", { hasText: "Saved" })
      .locator("div.bg-base-200", { hasText: roomId });
    await expect(savedRow).toBeVisible();

    await savedRow.getByRole("button", { name: "Resume" }).click();
    await page.locator("#restore-room-password").fill("wrong-pw");
    await page
      .locator("dialog[open]")
      .getByRole("button", { name: "Resume" })
      .click();
    await expect(page.getByRole("alert")).toBeVisible();

    await page.locator("#restore-room-password").fill("host-pw");
    await page
      .locator("dialog[open]")
      .getByRole("button", { name: "Resume" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Lifecycle Room" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Leave" }).click();
    await page
      .locator("dialog[open]")
      .getByRole("button", { name: "Leave" })
      .click();
    await expect(savedRow).toBeVisible();

    await savedRow.getByRole("button", { name: "Delete" }).click();
    await page.locator("#delete-host-password").fill("wrong-pw");
    await page
      .locator("dialog[open]")
      .getByRole("button", { name: "Delete" })
      .click();
    await expect(page.locator("dialog[open]").getByRole("alert")).toBeVisible();

    await page.locator("#delete-host-password").fill("host-pw");
    await page
      .locator("dialog[open]")
      .getByRole("button", { name: "Delete" })
      .click();
    await expect(page.getByText(roomId)).toHaveCount(0);

    errors.assertNoErrors();
  });

  test("imports and exports rubric and submissions in xlsx and csv with conditional folder matching", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const tempDir = mkdtempSync(join(tmpdir(), "grade-deck-e2e-io-"));
    const rubricCsvPath = join(tempDir, "rubric.csv");
    const submissionsCsvPath = join(tempDir, "submissions.csv");
    const mediaFolder = join(tempDir, "pdfs");
    const nestedFolder = join(mediaFolder, "nested");

    mkdirSync(nestedFolder, { recursive: true });
    writeFileSync(
      rubricCsvPath,
      "category,name,description,notes,maxScore,minScore\nCore,Architecture,System clarity,,20,0\n",
      "utf8",
    );
    writeFileSync(
      submissionsCsvPath,
      [
        "ID,Name,Email,Tag,File Reference",
        "SUB-001,Alice Nguyen,alice@example.com,Web,pdfs/sample-resume-01.pdf",
        "SUB-002,Bob Tran,bob@example.com,Design,assets/poster.png",
        "SUB-003,Nested Item,nested@example.com,AI,pdfs/nested/ignored.pdf",
      ].join("\n"),
      "utf8",
    );
    const samplePdfBytes = Buffer.from("%PDF-1.4\n%%EOF\n", "utf8");
    const samplePngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
      "base64",
    );
    writeFileSync(join(mediaFolder, "sample-resume-01.pdf"), samplePdfBytes);
    writeFileSync(join(mediaFolder, "poster.png"), samplePngBytes);
    writeFileSync(join(nestedFolder, "ignored.pdf"), samplePdfBytes);

    try {
      await page.goto("/");
      await completeJudgeNameModal(page, "IO Host");
      await page.goto("/#/host");

      await page.locator("#host-room-title").fill("Import Export Room");
      await page.locator("#host-room-password").fill("room-123");
      await page.locator("#host-host-password").fill("host-123");
      await expect(
        page.getByRole("button", { name: "Export", exact: true }),
      ).toBeDisabled();

      await page
        .locator('input[accept=".xlsx,.csv"]')
        .setInputFiles(rubricCsvPath);
      const rubricDialog = page.locator("dialog[open]");
      await expect(
        rubricDialog.getByRole("heading", { name: "Map Rubric Columns" }),
      ).toBeVisible();
      await rubricDialog.getByRole("button", { name: "Apply" }).click();
      await expect(page.locator("tbody tr").first()).toContainText(
        "Architecture",
      );

      await page.getByRole("button", { name: "Export", exact: true }).click();
      const [rubricXlsxDownload] = await Promise.all([
        page.waitForEvent("download"),
        page
          .locator("dialog[open]")
          .getByRole("button", { name: /Excel \(\.xlsx\)/ })
          .click(),
      ]);
      expect(rubricXlsxDownload.suggestedFilename()).toBe("rubric.xlsx");
      const exportedRubricXlsxPath = await rubricXlsxDownload.path();

      await page.getByRole("button", { name: "Export", exact: true }).click();
      const [rubricCsvDownload] = await Promise.all([
        page.waitForEvent("download"),
        page
          .locator("dialog[open]")
          .getByRole("button", { name: /CSV \(\.csv\)/ })
          .click(),
      ]);
      expect(rubricCsvDownload.suggestedFilename()).toBe("rubric.csv");

      await page
        .locator('input[accept=".xlsx,.csv"]')
        .setInputFiles(exportedRubricXlsxPath);
      await expect(
        page
          .locator("dialog[open]")
          .getByRole("heading", { name: "Map Rubric Columns" }),
      ).toBeVisible();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Apply" })
        .click();
      await expect(page.locator("tbody tr").first()).toContainText(
        "Architecture",
      );

      await page.getByRole("button", { name: "Next" }).click();
      await page
        .locator('input[accept=".xlsx,.csv"]')
        .setInputFiles(submissionsCsvPath);

      const mapDialog = page.locator("dialog[open]");
      await expect(
        mapDialog.getByRole("heading", { name: "Map Submission Columns" }),
      ).toBeVisible();
      await expect(mapDialog.getByText("Attachment Folder")).toBeVisible();

      await mapDialog.locator("#map-fileReference").selectOption("");
      await expect(mapDialog.getByText("Attachment Folder")).toHaveCount(0);

      await mapDialog
        .locator("#map-fileReference")
        .selectOption("File Reference");
      await expect(mapDialog.getByText("Attachment Folder")).toBeVisible();

      await mapDialog
        .locator("#submission-folder-input")
        .setInputFiles(mediaFolder);
      await expect(
        mapDialog.getByText("Matched 2 of 3 file references."),
      ).toBeVisible();

      await mapDialog.getByRole("button", { name: "Apply" }).click();
      await expect(
        page.getByText("Imported 3 submissions (2 files attached)."),
      ).toBeVisible();
      await expect(
        page.getByText("Submissions (3 items, 2 files)"),
      ).toBeVisible();

      await page
        .locator('input[accept=".xlsx,.csv"]')
        .setInputFiles(submissionsCsvPath);
      const reimportDialog = page.locator("dialog[open]");
      await expect(
        reimportDialog.getByRole("heading", { name: "Map Submission Columns" }),
      ).toBeVisible();
      await expect(
        reimportDialog.getByLabel("Duplicate Handling"),
      ).toBeVisible();
      await reimportDialog.getByRole("button", { name: "Apply" }).click();
      await expect(
        page.getByText("No submissions changed (3 duplicates skipped)."),
      ).toBeVisible();
      await expect(
        page.getByText("Submissions (3 items, 2 files)"),
      ).toBeVisible();

      await page.getByRole("button", { name: "Export", exact: true }).click();
      const [subXlsxDownload] = await Promise.all([
        page.waitForEvent("download"),
        page
          .locator("dialog[open]")
          .getByRole("button", { name: /Excel \(\.xlsx\)/ })
          .click(),
      ]);
      expect(subXlsxDownload.suggestedFilename()).toBe("submissions.xlsx");

      await page.getByRole("button", { name: "Export", exact: true }).click();
      const [subCsvDownload] = await Promise.all([
        page.waitForEvent("download"),
        page
          .locator("dialog[open]")
          .getByRole("button", { name: /CSV \(\.csv\)/ })
          .click(),
      ]);
      expect(subCsvDownload.suggestedFilename()).toBe("submissions.csv");

      errors.assertNoErrors();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("supports multi-sheet XLSX worksheet selection, header row offset, and inline modal error recovery", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const tempDir = mkdtempSync(join(tmpdir(), "grade-deck-e2e-xlsx-"));
    const rubricXlsxPath = join(tempDir, "multi-rubric.xlsx");
    const submissionsXlsxPath = join(tempDir, "multi-submissions.xlsx");
    const submissionsCsvPath = join(tempDir, "offset-submissions.csv");

    writeFileSync(
      submissionsCsvPath,
      ["Exported Roster", "", "ID,Name,Tag", "C-01,Team Orion,Systems"].join(
        "\n",
      ),
      "utf8",
    );

    const rubricWorkbook = new ExcelJS.Workbook();
    const overviewSheet = rubricWorkbook.addWorksheet("Overview");
    overviewSheet.addRow(["Course", "Software Engineering"]);
    const criteriaSheet = rubricWorkbook.addWorksheet("Criteria");
    criteriaSheet.getRow(1).getCell(1).value = "Rubric Template";
    criteriaSheet.getRow(3).values = [
      undefined,
      "Category",
      "Name",
      undefined,
      "Max Score",
    ];
    criteriaSheet.getRow(4).values = [
      undefined,
      "Architecture",
      "Modularity",
      undefined,
      25,
    ];
    criteriaSheet.getRow(5).values = [
      undefined,
      undefined,
      "Testing",
      undefined,
      15,
    ];
    criteriaSheet.mergeCells("A4:A5");
    await rubricWorkbook.xlsx.writeFile(rubricXlsxPath);

    const subWorkbook = new ExcelJS.Workbook();
    const notesSheet = subWorkbook.addWorksheet("Notes");
    notesSheet.addRow(["Instruction", "Use Roster sheet"]);
    const rosterSheet = subWorkbook.addWorksheet("Roster");
    rosterSheet.getRow(2).getCell(1).value = "Batch 2026";
    rosterSheet.getRow(4).values = [undefined, "ID", "Name", "Tag"];
    rosterSheet.getRow(5).values = [undefined, "T-01", "Team Nova", "Cloud"];
    await subWorkbook.xlsx.writeFile(submissionsXlsxPath);

    try {
      await page.goto("/");
      await completeJudgeNameModal(page, "Excel Host");
      await page.goto("/#/host");

      await page.locator("#host-room-title").fill("Multi Sheet Room");
      await page.locator("#host-room-password").fill("room-123");
      await page.locator("#host-host-password").fill("host-123");

      await page
        .locator('input[accept=".xlsx,.csv"]')
        .setInputFiles(rubricXlsxPath);
      const rubricDialog = page.locator("dialog[open]");
      await expect(
        rubricDialog.getByRole("heading", { name: "Map Rubric Columns" }),
      ).toBeVisible();

      await rubricDialog.getByLabel("Worksheet").selectOption("Criteria");
      await rubricDialog.getByLabel("Header Row").fill("99");
      await expect(rubricDialog.getByRole("alert")).toContainText(
        "out of range",
      );
      await expect(
        rubricDialog.getByRole("button", { name: "Apply" }),
      ).toBeDisabled();

      await rubricDialog.getByLabel("Header Row").fill("3");
      await expect(rubricDialog.getByRole("alert")).toHaveCount(0);
      await expect(
        rubricDialog.getByRole("button", { name: "Apply" }),
      ).toBeEnabled();
      await rubricDialog.getByRole("button", { name: "Apply" }).click();

      await expect(
        page.getByText("Loaded 2 criteria from multi-rubric.xlsx."),
      ).toBeVisible();
      await expect(page.locator("tbody tr").nth(0)).toContainText("Modularity");
      await expect(page.locator("tbody tr").nth(0)).toContainText("0 to 25");
      await expect(page.locator("tbody tr").nth(1)).toContainText("Testing");
      await expect(page.locator("tbody tr").nth(1)).toContainText("0 to 15");

      await page.getByRole("button", { name: "Next" }).click();
      await page
        .locator('input[accept=".xlsx,.csv"]')
        .setInputFiles(submissionsXlsxPath);
      const submissionDialog = page.locator("dialog[open]");
      await expect(
        submissionDialog.getByRole("heading", {
          name: "Map Submission Columns",
        }),
      ).toBeVisible();

      await submissionDialog.getByLabel("Worksheet").selectOption("Roster");
      await submissionDialog.getByLabel("Header Row").fill("25");
      await expect(submissionDialog.getByRole("alert")).toContainText(
        "out of range",
      );
      await expect(
        submissionDialog.getByRole("button", { name: "Apply" }),
      ).toBeDisabled();

      await submissionDialog.getByLabel("Header Row").fill("4");
      await expect(submissionDialog.getByRole("alert")).toHaveCount(0);
      await submissionDialog.getByRole("button", { name: "Apply" }).click();

      await expect(page.getByText("Imported 1 submissions.")).toBeVisible();
      await expect(page.locator("tbody tr").first()).toContainText("T-01");
      await expect(page.locator("tbody tr").first()).toContainText("Team Nova");

      await page
        .locator('input[accept=".xlsx,.csv"]')
        .setInputFiles(submissionsCsvPath);
      const csvDialog = page.locator("dialog[open]");
      await expect(
        csvDialog.getByRole("heading", {
          name: "Map Submission Columns",
        }),
      ).toBeVisible();
      await expect(csvDialog.getByLabel("Worksheet")).toHaveCount(0);

      await csvDialog.getByLabel("Header Row").fill("10");
      await expect(csvDialog.getByRole("alert")).toContainText("out of range");
      await expect(
        csvDialog.getByRole("button", { name: "Apply" }),
      ).toBeDisabled();

      await csvDialog.getByLabel("Header Row").fill("3");
      await expect(csvDialog.getByRole("alert")).toHaveCount(0);
      await csvDialog.getByRole("button", { name: "Apply" }).click();
      await expect(page.getByText("Imported 1 submissions.")).toBeVisible();
      await expect(page.locator("tbody tr", { hasText: "C-01" })).toContainText(
        "Team Orion",
      );

      errors.assertNoErrors();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
