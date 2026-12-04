import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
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
    const tempDir = mkdtempSync(join(tmpdir(), "fcode-e2e-wizard-"));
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
      await page.getByRole("button", { name: "Next" }).click();
      await expect(
        page.getByText("Enter both passwords in Step 1 before continuing."),
      ).toBeVisible();

      await page.locator("#host-room-password").fill("room-123");
      await page.locator("#host-host-password").fill("host-123");
      await page.getByRole("button", { name: "Next" }).click();
      await expect(
        page.getByText("Add at least one rubric criterion in Step 1."),
      ).toBeVisible();

      await page.getByRole("button", { name: "Add", exact: true }).click();
      await page.getByLabel("Criterion 1", { exact: true }).fill("Design");
      await page.getByRole("button", { name: "Next" }).click();
      await expect(
        page.getByRole("button", { name: "Files", exact: true }),
      ).toBeVisible();

      await page.getByRole("button", { name: "Next" }).click();
      await expect(
        page.getByText("Add or upload at least one submission in Step 2."),
      ).toBeVisible();

      await page.locator('input[accept=".xlsx,.csv"]').setInputFiles(csvPath);
      await expect(
        page.getByRole("heading", { name: "Confirm Columns" }),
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
    const tempDir = mkdtempSync(join(tmpdir(), "fcode-e2e-io-"));
    const rubricCsvPath = join(tempDir, "rubric.csv");
    const submissionsCsvPath = join(tempDir, "submissions.csv");
    const mediaFolder = join(tempDir, "pdfs");
    const nestedFolder = join(mediaFolder, "nested");

    mkdirSync(nestedFolder, { recursive: true });
    writeFileSync(
      rubricCsvPath,
      "category,name,description,notes,maxScore,minScore,quickScores\nCore,Architecture,System clarity,,20,0,0;10;20\n",
      "utf8",
    );
    writeFileSync(
      submissionsCsvPath,
      [
        "ID,Name,Email,Tag,File Reference",
        "SE210574,Do Minh An,an@example.com,Web,pdfs/SE210574_CV_DoMinhAn_FCode.pdf",
        "SE210575,Le Bao,bao@example.com,Design,assets/poster.png",
        "SE210576,Nested Item,nested@example.com,AI,pdfs/nested/ignored.pdf",
      ].join("\n"),
      "utf8",
    );
    const samplePdfBytes = Buffer.from("%PDF-1.4\n%%EOF\n", "utf8");
    const samplePngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
      "base64",
    );
    writeFileSync(
      join(mediaFolder, "SE210574_CV_DoMinhAn_FCode.pdf"),
      samplePdfBytes,
    );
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
        rubricDialog.getByRole("heading", { name: "Confirm Rubric Columns" }),
      ).toBeVisible();
      await rubricDialog.getByRole("button", { name: "Apply" }).click();
      await expect(page.getByLabel("Criterion 1", { exact: true })).toHaveValue(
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
          .getByRole("heading", { name: "Confirm Rubric Columns" }),
      ).toBeVisible();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Apply" })
        .click();
      await expect(page.getByLabel("Criterion 1", { exact: true })).toHaveValue(
        "Architecture",
      );

      await page.getByRole("button", { name: "Next" }).click();
      await page
        .locator('input[accept=".xlsx,.csv"]')
        .setInputFiles(submissionsCsvPath);

      const mapDialog = page.locator("dialog[open]");
      await expect(
        mapDialog.getByRole("heading", { name: "Confirm Columns" }),
      ).toBeVisible();
      await expect(
        mapDialog.getByText("Source Folder (Optional)"),
      ).toBeVisible();

      await mapDialog.locator("#map-fileReference").selectOption("");
      await expect(mapDialog.getByText("Source Folder (Optional)")).toHaveCount(
        0,
      );

      await mapDialog
        .locator("#map-fileReference")
        .selectOption("File Reference");
      await expect(
        mapDialog.getByText("Source Folder (Optional)"),
      ).toBeVisible();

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
        reimportDialog.getByRole("heading", { name: "Confirm Columns" }),
      ).toBeVisible();
      await reimportDialog.getByRole("button", { name: "Apply" }).click();
      await expect(page.getByText("Imported 3 submissions.")).toBeVisible();
      await expect(
        page.getByText("Submissions (3 items, 0 files)"),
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
});
