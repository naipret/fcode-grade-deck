import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { hashRoomPassword } from "../src/util/CryptoHelper";
import {
  attachErrorCollectors,
  completeJudgeNameModal,
  createRoomViaWizard,
  openItemGrading,
} from "./helpers/appActions";

test.describe("Wave 3 mid-session management and reconnection resilience", () => {
  test("supports deleting submissions with review warning, editing rubric text, transient SSE reconnect, and showing reconnect banner on 401", async ({
    page,
    context,
  }) => {
    const errors = attachErrorCollectors(page);
    const tempDir = mkdtempSync(
      path.join(os.tmpdir(), "grade-deck-wave3-e2e-"),
    );
    const csvPath = path.join(tempDir, "candidates.csv");
    writeFileSync(
      csvPath,
      [
        "ID,Name,Email,Tag",
        "SUB-1,Alpha Applicant,alpha@example.test,Team A",
        "SUB-2,Beta Applicant,beta@example.test,Team B",
      ].join("\n"),
      "utf8",
    );

    try {
      await page.goto("/");
      await completeJudgeNameModal(page, "Wave3 Host");

      await createRoomViaWizard(page, {
        title: "Wave 3 Management Room",
        roomPassword: "wave3-room-pw",
        hostPassword: "wave3-host-pw",
        criterionName: "Original Criterion",
        criterionMaxScore: 20,
        criterionMinScore: 0,
        judgesPerItem: 1,
        passCutoff: 10,
        assignmentMode: "manual",
        allowNegativeScores: false,
        rosterCsvPath: csvPath,
      });

      await openItemGrading(page, "SUB-1");
      const scoreInput = page.getByLabel("Original Criterion", { exact: true });
      await scoreInput.fill("15");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("SUB-2")).toBeVisible();

      await page.getByRole("button", { name: "Manage" }).click();
      await page.getByRole("button", { name: "Lock Grading" }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Lock Grading" })
        .click();
      await expect(
        page.getByRole("button", { name: "Unlock Grading" }),
      ).toBeVisible();

      await page.getByRole("button", { name: "Submissions" }).click();

      const sub1Row = page.locator("tr", { hasText: "SUB-1" });
      await sub1Row.getByRole("button", { name: "Delete" }).click();

      await expect(
        page.getByRole("heading", { name: "Delete Submission" }),
      ).toBeVisible();
      await expect(
        page.getByText(
          /Delete submission "Alpha Applicant" \(SUB-1\)\? 1 existing review will also be permanently deleted\./,
        ),
      ).toBeVisible();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Delete" })
        .click();

      await expect(page.locator("tr", { hasText: "SUB-1" })).toHaveCount(0);

      await page.getByRole("button", { name: "Rubric", exact: true }).click();
      await expect(page.getByLabel("Search criteria")).toBeVisible();
      await expect(page.locator("#manage-rubric-page-size")).toHaveCount(0);
      const firstCriterionRow = page
        .locator("tbody tr", { hasText: "Original Criterion" })
        .first();
      await firstCriterionRow.getByRole("button", { name: "Edit" }).click();
      const editCriterionDialog = page.locator("dialog[open]");
      await editCriterionDialog
        .locator("#manage-criterion-name")
        .fill("Clarified Criterion");
      await editCriterionDialog
        .locator("#manage-criterion-notes")
        .fill("Updated evaluator note");
      await editCriterionDialog
        .getByRole("button", { name: "Update", exact: true })
        .click();
      await expect(editCriterionDialog).toHaveCount(0);
      await expect(
        page.locator("tbody tr", { hasText: "Clarified Criterion" }),
      ).toBeVisible();

      await page.getByRole("button", { name: "Unlock Grading" }).click();
      await expect(
        page.getByRole("button", { name: "Lock Grading" }),
      ).toBeVisible();

      await page.getByRole("button", { name: "Dashboard" }).click();
      await expect(page.locator("tr", { hasText: "SUB-1" })).toHaveCount(0);

      const sub2Row = page.locator("tr", { hasText: "SUB-2" });
      await sub2Row.getByRole("button", { name: "Disq", exact: true }).click();
      const disqualifyDialog = page.locator("dialog[open]");
      await expect(
        disqualifyDialog.getByRole("button", { name: "Absent" }),
      ).toHaveCount(0);
      await disqualifyDialog.locator("#disqualify-reason-input").fill("Absent");
      await disqualifyDialog
        .getByRole("button", { name: "Disqualify" })
        .click();
      await expect(sub2Row.getByText("DISQ", { exact: true })).toBeVisible();
      await expect(
        sub2Row.getByRole("button", { name: "Grade" }),
      ).toBeDisabled();
      await expect(
        sub2Row.getByRole("button", { name: "Grade" }),
      ).toHaveAttribute("title", "This submission has been disqualified.");

      await sub2Row.getByRole("button", { name: "Undo", exact: true }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Restore" })
        .click();
      await expect(sub2Row.getByText("DISQ", { exact: true })).toHaveCount(0);

      await openItemGrading(page, "SUB-2");
      await expect(page.getByText("Clarified Criterion")).toBeVisible();
      await expect(page.getByText("Updated evaluator note")).toBeVisible();

      await page.getByRole("button", { name: "Cancel" }).click();

      await context.setOffline(true);
      await expect(page.getByText("Reconnecting...")).toBeVisible();
      await context.setOffline(false);
      await expect(page.getByText("Reconnecting...")).toHaveCount(0, {
        timeout: 10000,
      });

      await page.route("**/api/rooms/*/rules", async (route) => {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: "Invalid or expired room session." }),
        });
      });

      await page.getByRole("button", { name: "Manage" }).click();
      await page.getByRole("button", { name: "Rules" }).click();
      await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
      await page.locator("#manage-rule-cutoff").fill("12");
      await page.getByRole("button", { name: "Save" }).click();

      await expect(
        page.getByText(
          "Disconnected from the room. Reconnect to resume syncing.",
        ),
      ).toBeVisible();

      await page.unroute("**/api/rooms/*/rules");
      await page.getByRole("button", { name: "Reconnect" }).click();
      await expect(page.getByText("Enter Room")).toBeVisible();

      const unexpectedConsoleErrors = errors.consoleErrors.filter(
        (message) => !message.includes("401 (Unauthorized)"),
      );
      expect(unexpectedConsoleErrors).toEqual([]);
      expect(errors.pageErrors).toEqual([]);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("rescales existing scores via the rubric bounds modal and handles live disqualification in a second tab", async ({
    browser,
  }) => {
    const tempDir = mkdtempSync(
      path.join(os.tmpdir(), "grade-deck-wave3-live-e2e-"),
    );
    const csvPath = path.join(tempDir, "candidates.csv");
    writeFileSync(
      csvPath,
      [
        "ID,Name,Email,Tag",
        "LIVE-1,Alpha Team,alpha@example.test,Track A",
        "LIVE-2,Beta Team,beta@example.test,Track B",
      ].join("\n"),
      "utf8",
    );

    const hostContext = await browser.newContext();
    const judgeContext = await browser.newContext();
    const hostPage = await hostContext.newPage();
    const judgePage = await judgeContext.newPage();
    const hostErrors = attachErrorCollectors(hostPage);
    const judgeErrors = attachErrorCollectors(judgePage);

    try {
      await hostPage.goto("/");
      await completeJudgeNameModal(hostPage, "Live Host");

      const { roomId } = await createRoomViaWizard(hostPage, {
        title: "Live Rescale and Disqualify Room",
        roomPassword: "live-room-pw",
        hostPassword: "live-host-pw",
        criterionName: "Execution",
        criterionMaxScore: 20,
        criterionMinScore: 0,
        judgesPerItem: 2,
        passCutoff: 10,
        assignmentMode: "manual",
        allowNegativeScores: false,
        rosterCsvPath: csvPath,
      });

      await openItemGrading(hostPage, "LIVE-1");
      await hostPage.getByLabel("Execution", { exact: true }).fill("10");
      await hostPage.getByRole("button", { name: "Save" }).click();
      await expect(
        hostPage.locator("tbody tr", { hasText: "LIVE-1" }),
      ).toContainText("10");

      await hostPage.getByRole("button", { name: "Manage" }).click();
      await hostPage.getByRole("button", { name: "Lock Grading" }).click();
      await hostPage
        .locator("dialog[open]")
        .getByRole("button", { name: "Lock Grading" })
        .click();
      await expect(
        hostPage.getByRole("button", { name: "Unlock Grading" }),
      ).toBeVisible();

      await hostPage
        .getByRole("button", { name: "Rubric", exact: true })
        .click();
      await hostPage
        .locator("tbody tr", { hasText: "Execution" })
        .getByRole("button", { name: "Edit" })
        .click();
      const editBoundsDialog = hostPage.locator("dialog[open]");
      const maxInput = editBoundsDialog.locator("#manage-criterion-max");
      await maxInput.fill("40");
      await expect(
        editBoundsDialog.getByLabel("Scale proportionally", { exact: false }),
      ).toBeChecked();
      await editBoundsDialog
        .getByRole("button", { name: "Update", exact: true })
        .click();
      await expect(editBoundsDialog).toHaveCount(0);

      await hostPage.getByRole("button", { name: "Add", exact: true }).click();
      const addCriterionDialog = hostPage.locator("dialog[open]");
      await addCriterionDialog
        .locator("#manage-criterion-name")
        .fill("Presentation");
      await addCriterionDialog.locator("#manage-criterion-max").fill("10");
      await addCriterionDialog
        .getByRole("button", { name: "Add", exact: true })
        .click();
      await expect(addCriterionDialog).toHaveCount(0);

      await hostPage.getByRole("button", { name: "Unlock Grading" }).click();
      await hostPage
        .getByRole("button", { name: "Move Presentation up" })
        .click();
      await expect(hostPage.locator("tbody tr").first()).toContainText(
        "Presentation",
      );

      await hostPage.getByRole("button", { name: "Submissions" }).click();
      await hostPage.getByRole("button", { name: "Move Beta Team up" }).click();
      await expect(hostPage.locator("tbody tr").first()).toContainText(
        "LIVE-2",
      );

      await hostPage.getByRole("button", { name: "Dashboard" }).click();
      await expect(hostPage.locator("tbody tr").first()).toContainText(
        "LIVE-2",
      );
      await expect(
        hostPage.locator("tbody tr", { hasText: "LIVE-1" }),
      ).toContainText("20");

      await judgePage.goto(`/#/room/${encodeURIComponent(roomId)}`);
      await completeJudgeNameModal(judgePage, "Live Judge");
      await judgePage.locator("#direct-room-password").fill("live-room-pw");
      await judgePage.getByRole("button", { name: "Join" }).click();
      await expect(judgePage.locator("tbody tr").first()).toContainText(
        "LIVE-2",
      );

      await openItemGrading(judgePage, "LIVE-2");
      await expect(judgePage.locator("fieldset label").first()).toHaveText(
        "Presentation",
      );
      await expect(
        judgePage.getByRole("button", { name: "Save" }),
      ).toBeDisabled();
      await judgePage.getByLabel("Presentation", { exact: true }).fill("5");
      await judgePage.getByLabel("Execution", { exact: true }).fill("20");
      await expect(
        judgePage.getByRole("button", { name: "Save" }),
      ).toBeEnabled();

      const live2HostRow = hostPage.locator("tbody tr", { hasText: "LIVE-2" });
      await expect(live2HostRow).toContainText("Live Judge");
      await live2HostRow
        .getByRole("button", { name: "Disq", exact: true })
        .click();
      await hostPage
        .locator("dialog[open]")
        .locator("#disqualify-reason-input")
        .fill("Violation");
      await hostPage
        .locator("dialog[open]")
        .getByRole("button", { name: "Disqualify" })
        .click();
      await expect(
        live2HostRow.getByText("DISQ", { exact: true }),
      ).toBeVisible();

      await expect(
        judgePage.getByText(
          "This submission has been disqualified. Reason: Violation",
        ),
      ).toBeVisible();
      await expect(
        judgePage.getByRole("button", { name: "Save" }),
      ).toBeDisabled();

      expect(hostErrors.consoleErrors).toEqual([]);
      expect(hostErrors.pageErrors).toEqual([]);
      expect(judgeErrors.consoleErrors).toEqual([]);
      expect(judgeErrors.pageErrors).toEqual([]);
    } finally {
      await hostContext.close();
      await judgeContext.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("supports Dashboard 3-most-recent reviews toggle, Compare sorting, ONLN badges, and Manage Import and Export parity", async ({
    page,
    browser,
  }) => {
    const errors = attachErrorCollectors(page);
    const tempDir = mkdtempSync(
      path.join(os.tmpdir(), "grade-deck-scalability-e2e-"),
    );
    const initialCsvPath = path.join(tempDir, "initial.csv");
    const appendCsvPath = path.join(tempDir, "append.csv");
    const rulesJsonPath = path.join(tempDir, "custom-rules.json");

    writeFileSync(
      initialCsvPath,
      [
        "ID,Name,Email,Tag",
        "SCALE-1,Alpha Team,alpha@example.test,Track A",
        "SCALE-2,Beta Team,beta@example.test,",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      appendCsvPath,
      [
        "ID,Name,Email,Tag",
        "SCALE-1,Overwritten Alpha,alpha2@example.test,Changed",
        "SCALE-3,Gamma Team,gamma@example.test,Track C",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      rulesJsonPath,
      JSON.stringify({
        judgesPerItem: 4,
        aggregation: "average",
        visibility: "public",
        allowRegrading: true,
        totalDiffThreshold: 12,
        criterionDiffThreshold: 4,
        diffRowHighlight: "any",
        alertRowHighlight: "disqualified",
        passCutoff: 25,
        allowNegativeScores: false,
        allowBlankScores: false,
        lockTimeoutSeconds: 999,
        heartbeatIntervalSeconds: 99,
        assignmentMode: "manual",
        itemLockMode: "concurrent",
        requireComment: false,
        p2pRelays: ["wss://example.invalid"],
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
      }),
      "utf8",
    );

    try {
      await page.goto("/");
      await completeJudgeNameModal(page, "Scale Host");
      await page.getByRole("link", { name: "Create" }).click();
      await page.locator("#host-room-title").fill("Scalability Parity Room");
      await page.locator("#host-room-password").fill("scale-room-pw");
      await page.locator("#host-host-password").fill("scale-host-pw");

      await page.getByRole("button", { name: "Add", exact: true }).click();
      const firstCrit = page.locator("dialog[open]");
      await firstCrit.locator("#wizard-criterion-name").fill("Zeta Quality");
      await firstCrit.locator("#wizard-criterion-min").fill("0");
      await firstCrit.locator("#wizard-criterion-max").fill("20");
      await firstCrit.getByRole("button", { name: "Add", exact: true }).click();
      await expect(firstCrit).toHaveCount(0);

      await page.getByRole("button", { name: "Add", exact: true }).click();
      const secondCrit = page.locator("dialog[open]");
      await secondCrit.locator("#wizard-criterion-name").fill("Alpha Clarity");
      await secondCrit.locator("#wizard-criterion-min").fill("0");
      await secondCrit.locator("#wizard-criterion-max").fill("10");
      await secondCrit
        .getByRole("button", { name: "Add", exact: true })
        .click();
      await expect(secondCrit).toHaveCount(0);

      await page.getByRole("button", { name: "Next" }).click();
      const csvInput = page.locator('input[type="file"][accept=".xlsx,.csv"]');
      await csvInput.setInputFiles(initialCsvPath);
      await page.getByRole("button", { name: "Apply", exact: true }).click();

      await page.getByRole("button", { name: "Next" }).click();
      await page.locator("#rule-judges").fill("2");
      await page.locator("#rule-assignment").selectOption("manual");
      await page.locator("#rule-item-lock").selectOption("concurrent");
      await page.locator("#rule-cutoff").fill("15");
      await page.getByRole("button", { name: "Launch" }).click();

      await expect(
        page.getByRole("heading", { name: "Scalability Parity Room" }),
      ).toBeVisible();

      const hash = await page.evaluate(() => window.location.hash);
      const roomMatch = /#\/room\/([^?]+)/.exec(hash);
      const roomId =
        roomMatch?.[1] !== undefined ? decodeURIComponent(roomMatch[1]) : "";
      expect(roomId).not.toBe("");

      const scale1Row = page.locator("tbody tr", { hasText: "SCALE-1" });
      await expect(scale1Row).toContainText("SCALE-1 · Track A");
      await expect(scale1Row).not.toContainText("NONE");
      const scale2Row = page.locator("tbody tr", { hasText: "SCALE-2" });
      await expect(scale2Row).toContainText("SCALE-2");
      await expect(scale2Row).not.toContainText("NONE");

      const submitJudgeGrade = async (
        judgeName: string,
        zeta: string,
        alpha: string,
      ): Promise<void> => {
        const ctx = await browser.newContext();
        const judgePage = await ctx.newPage();
        try {
          await judgePage.goto(`/#/room/${encodeURIComponent(roomId)}`);
          await completeJudgeNameModal(judgePage, judgeName);
          await judgePage.getByLabel("Room Password").fill("scale-room-pw");
          await judgePage
            .getByRole("button", { name: "Join", exact: true })
            .click();
          await openItemGrading(judgePage, "SCALE-1");
          await judgePage
            .getByLabel("Zeta Quality", { exact: true })
            .fill(zeta);
          await judgePage
            .getByLabel("Alpha Clarity", { exact: true })
            .fill(alpha);
          await judgePage.getByRole("button", { name: "Save" }).click();
          await expect(
            judgePage.getByRole("heading", { name: "Scalability Parity Room" }),
          ).toBeVisible();
        } finally {
          await ctx.close();
        }
      };

      await submitJudgeGrade("Judge1", "10", "5");
      await submitJudgeGrade("Judge2", "12", "6");
      await submitJudgeGrade("Judge3", "14", "7");
      await submitJudgeGrade("Judge4", "16", "8");
      await submitJudgeGrade("Judge5", "18", "9");

      await expect(scale1Row).toContainText("5 / 2");
      await expect(scale1Row.getByText("Judge3: 21")).toBeVisible();
      await expect(scale1Row.getByText("Judge4: 24")).toBeVisible();
      await expect(scale1Row.getByText("Judge5: 27")).toBeVisible();
      await expect(scale1Row.getByText("Judge1: 15")).toHaveCount(0);
      await expect(scale1Row.getByText("Judge2: 18")).toHaveCount(0);

      const expandBtn = scale1Row.getByRole("button", { name: "+2 more" });
      await expect(expandBtn).toBeVisible();
      await expandBtn.click();
      await expect(scale1Row.getByText("Judge1: 15")).toBeVisible();
      await expect(scale1Row.getByText("Judge2: 18")).toBeVisible();
      const showLessBtn = scale1Row.getByRole("button", { name: "Show less" });
      await expect(showLessBtn).toBeVisible();
      await showLessBtn.click();
      await expect(scale1Row.getByText("Judge1: 15")).toHaveCount(0);

      await scale1Row.getByRole("button", { name: "Compare" }).click();
      await expect(page.getByText("SCALE-1 · Alpha Team")).toBeVisible();
      const compareTable = page.locator("table");
      await expect(
        compareTable.getByRole("columnheader", { name: "#" }),
      ).toBeVisible();
      await expect(
        compareTable.getByRole("columnheader", { name: "Range" }),
      ).toHaveCount(0);
      await expect(compareTable.locator("tbody tr").nth(0)).toContainText(
        "Zeta Quality",
      );
      await expect(compareTable.locator("tbody tr").nth(1)).toContainText(
        "Alpha Clarity",
      );

      await compareTable
        .getByRole("button", { name: "Criterion", exact: true })
        .click();
      await expect(compareTable.locator("tbody tr").nth(0)).toContainText(
        "Alpha Clarity",
      );
      await expect(compareTable.locator("tbody tr").nth(1)).toContainText(
        "Zeta Quality",
      );
      await expect(compareTable.locator("tbody tr").nth(2)).toContainText(
        "Total",
      );
      await expect(compareTable.locator("tbody tr").nth(3)).toContainText(
        "Action",
      );

      await page.getByRole("button", { name: "Manage" }).click();
      await expect(
        page.getByText("ONLN", { exact: true }).first(),
      ).toBeVisible();
      await expect(page.getByText("ONLINE", { exact: true })).toHaveCount(0);

      await page.getByRole("button", { name: "Rubric", exact: true }).click();
      const rubricExportButtons = page.getByRole("button", {
        name: "Export",
        exact: true,
      });
      await expect(rubricExportButtons.nth(1)).toBeEnabled();
      await rubricExportButtons.nth(1).click();
      const rubricExportDialog = page.locator("dialog[open]");
      await expect(
        rubricExportDialog.getByRole("heading", { name: "Export Rubric" }),
      ).toBeVisible();
      const rubricDownloadPromise = page.waitForEvent("download");
      await rubricExportDialog
        .getByRole("button", { name: /CSV \(\.csv\)/ })
        .click();
      const rubricDownload = await rubricDownloadPromise;
      expect(rubricDownload.suggestedFilename()).toContain("-rubric.csv");

      await page
        .getByRole("button", { name: "Submissions", exact: true })
        .click();
      const importBtn = page.getByRole("button", {
        name: "Import",
        exact: true,
      });
      await expect(importBtn).toBeDisabled();
      await expect(importBtn).toHaveAttribute(
        "title",
        "Lock grading before importing submissions.",
      );
      const subExportButtons = page.getByRole("button", {
        name: "Export",
        exact: true,
      });
      await expect(subExportButtons.nth(1)).toBeEnabled();
      await subExportButtons.nth(1).click();
      const subExportDialog = page.locator("dialog[open]");
      await expect(
        subExportDialog.getByRole("heading", { name: "Export Submissions" }),
      ).toBeVisible();
      const subDownloadPromise = page.waitForEvent("download");
      await subExportDialog
        .getByRole("button", { name: /CSV \(\.csv\)/ })
        .click();
      const subDownload = await subDownloadPromise;
      expect(subDownload.suggestedFilename()).toContain("-submissions.csv");

      await page.getByRole("button", { name: "Lock Grading" }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Lock Grading" })
        .click();
      await expect(importBtn).toBeEnabled();

      await page
        .locator('input[type="file"][accept=".xlsx,.csv"]')
        .setInputFiles(appendCsvPath);
      const importDialog = page.locator("dialog[open]");
      await expect(
        importDialog.getByRole("heading", { name: "Map Submission Columns" }),
      ).toBeVisible();
      await importDialog
        .getByRole("button", { name: "Apply", exact: true })
        .click();
      await expect(importDialog).toHaveCount(0);
      await expect(
        page.locator("tbody tr", { hasText: "SCALE-3" }),
      ).toBeVisible();
      await expect(
        page.locator("tbody tr", { hasText: "SCALE-1" }),
      ).toContainText("Alpha Team");
      await expect(
        page.locator("tbody tr", { hasText: "SCALE-1" }),
      ).not.toContainText("Overwritten Alpha");

      await page.getByRole("button", { name: "Rules", exact: true }).click();
      const rulesExportButtons = page.getByRole("button", {
        name: "Export",
        exact: true,
      });
      const rulesDownloadPromise = page.waitForEvent("download");
      await rulesExportButtons.nth(1).click();
      const rulesDownload = await rulesDownloadPromise;
      expect(rulesDownload.suggestedFilename()).toContain("-rules.json");

      await page
        .locator('input[type="file"][accept=".json"]')
        .setInputFiles(rulesJsonPath);
      await expect(page.locator("#manage-rule-judges")).toHaveValue("4");
      await expect(page.locator("#manage-rule-cutoff")).toHaveValue("25");
      await expect(page.locator("#manage-rule-lock")).toHaveValue("180");
      await expect(page.locator("#manage-rule-heartbeat")).toHaveValue("60");
      const saveRulesBtn = page.getByRole("button", {
        name: "Save",
        exact: true,
      });
      await expect(saveRulesBtn).toBeEnabled();
      await saveRulesBtn.click();
      await expect(saveRulesBtn).toBeDisabled();

      expect(errors.consoleErrors).toEqual([]);
      expect(errors.pageErrors).toEqual([]);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("verifies multi-judge sticky Compare opacity across themes, deleted judge sort reset, mobile +N more cards, badge widths, and folder-matched append import", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const tempDir = mkdtempSync(
      path.join(os.tmpdir(), "grade-deck-deep-verify-"),
    );
    const initialCsvPath = path.join(tempDir, "initial.csv");
    const appendCsvPath = path.join(tempDir, "append-folder.csv");
    const mediaFolder = path.join(tempDir, "attachments");
    mkdirSync(mediaFolder, { recursive: true });

    writeFileSync(
      initialCsvPath,
      [
        "ID,Name,Email,Tag",
        "DEEP-1,Alpha Team,alpha@example.test,Track A",
        "DEEP-2,Beta Team,beta@example.test,",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      appendCsvPath,
      [
        "ID,Name,Email,Tag,File Reference",
        "DEEP-1,Overwritten Alpha,alpha2@example.test,Changed,alpha.txt",
        "DEEP-3,Gamma Team,gamma@example.test,Track C,gamma.txt",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(path.join(mediaFolder, "alpha.txt"), "existing file", "utf8");
    writeFileSync(path.join(mediaFolder, "gamma.txt"), "new file body", "utf8");

    try {
      await page.goto("/");
      await completeJudgeNameModal(page, "Deep Host");
      await page.getByRole("link", { name: "Create" }).click();
      await page.locator("#host-room-title").fill("Deep Verify Room");
      await page.locator("#host-room-password").fill("deep-room-pw");
      await page.locator("#host-host-password").fill("deep-host-pw");

      await page.getByRole("button", { name: "Add", exact: true }).click();
      const firstCrit = page.locator("dialog[open]");
      await firstCrit.locator("#wizard-criterion-name").fill("Architecture");
      await firstCrit.locator("#wizard-criterion-min").fill("0");
      await firstCrit.locator("#wizard-criterion-max").fill("20");
      await firstCrit.getByRole("button", { name: "Add", exact: true }).click();
      await expect(firstCrit).toHaveCount(0);

      await page.getByRole("button", { name: "Add", exact: true }).click();
      const secondCrit = page.locator("dialog[open]");
      await secondCrit.locator("#wizard-criterion-name").fill("Delivery");
      await secondCrit.locator("#wizard-criterion-min").fill("0");
      await secondCrit.locator("#wizard-criterion-max").fill("10");
      await secondCrit
        .getByRole("button", { name: "Add", exact: true })
        .click();
      await expect(secondCrit).toHaveCount(0);

      await page.getByRole("button", { name: "Next" }).click();
      await page
        .locator('input[type="file"][accept=".xlsx,.csv"]')
        .setInputFiles(initialCsvPath);
      await page.getByRole("button", { name: "Apply", exact: true }).click();

      await page.getByRole("button", { name: "Next" }).click();
      await page.locator("#rule-judges").fill("2");
      await page.locator("#rule-assignment").selectOption("manual");
      await page.locator("#rule-item-lock").selectOption("concurrent");
      await page.locator("#rule-cutoff").fill("15");
      await page.locator("#rule-criterion-diff").fill("5");
      await page.getByRole("button", { name: "Launch" }).click();

      await expect(
        page.getByRole("heading", { name: "Deep Verify Room" }),
      ).toBeVisible();

      const roomId = await page.evaluate(() => {
        const match = /#\/room\/([^/?#]+)/.exec(window.location.hash);
        return match?.[1] ?? "";
      });
      expect(roomId.length).toBeGreaterThan(0);

      const roomPasswordHash = await hashRoomPassword(roomId, "deep-room-pw");
      const joinHostCheck = await page.request.post(
        `/api/rooms/${encodeURIComponent(roomId)}/join`,
        {
          data: {
            judgeName: "Judge01",
            judgeId: "deep-judge-1",
            passwordHash: roomPasswordHash,
          },
        },
      );
      expect(joinHostCheck.ok()).toBe(true);
      const initialJoinBody = (await joinHostCheck.json()) as {
        token: string;
        snapshot: {
          config: { rubric: { criteria: { id: string }[] } };
        };
      };
      const [c1, c2] = initialJoinBody.snapshot.config.rubric.criteria;
      expect(c1).toBeDefined();
      expect(c2).toBeDefined();
      const c1Id = c1?.id ?? "";
      const c2Id = c2?.id ?? "";

      for (let idx = 1; idx <= 6; idx += 1) {
        const judgeLabel = `Judge${String(idx).padStart(2, "0")}`;
        const judgeId = `deep-judge-${String(idx)}`;
        let token = initialJoinBody.token;
        if (idx > 1) {
          const joinResp = await page.request.post(
            `/api/rooms/${encodeURIComponent(roomId)}/join`,
            {
              data: {
                judgeName: judgeLabel,
                judgeId,
                passwordHash: roomPasswordHash,
              },
            },
          );
          expect(joinResp.ok()).toBe(true);
          const joinBody = (await joinResp.json()) as { token: string };
          token = joinBody.token;
        }
        const score1 = idx === 1 ? 2 : 10 + (idx % 8);
        const score2 = 6;
        const submitResp = await page.request.post(
          `/api/rooms/${encodeURIComponent(roomId)}/items/DEEP-1/grades`,
          {
            headers: { Authorization: `Bearer ${token}` },
            data: {
              judgeName: judgeLabel,
              judgeId,
              scores: { [c1Id]: score1, [c2Id]: score2 },
              comment: `Review ${String(idx)}`,
            },
          },
        );
        expect(submitResp.ok()).toBe(true);
      }

      await page.getByRole("button", { name: "Refresh" }).click();
      const desktopRow1 = page.locator("tbody tr", { hasText: "DEEP-1" });
      await expect(desktopRow1).toContainText("PASS");
      await expect(desktopRow1).toContainText("Judge04");
      await expect(desktopRow1).toContainText("Judge05");
      await expect(desktopRow1).toContainText("Judge06");
      await expect(
        desktopRow1.getByRole("button", { name: "+3 more" }),
      ).toBeVisible();

      const passBadgeWidth = await desktopRow1
        .getByText("PASS", { exact: true })
        .evaluate((el) => el.getBoundingClientRect().width);

      await page.setViewportSize({ width: 820, height: 800 });
      await desktopRow1.getByRole("button", { name: "Compare" }).click();
      const compareRegion = page.getByRole("region", {
        name: "Criterion score comparison across judges",
      });
      await expect(compareRegion).toBeVisible();

      const inspectStickyGeometry = async (): Promise<void> => {
        const metrics = await compareRegion.evaluate((region) => {
          region.scrollLeft = 400;
          const isOpaqueColor = (bg: string): boolean => {
            if (bg === "transparent" || bg === "rgba(0, 0, 0, 0)") {
              return false;
            }
            const rgbaMatch = /rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/.exec(bg);
            if (rgbaMatch !== null) {
              return Number(rgbaMatch[1]) >= 0.99;
            }
            const slashMatch = /\/\s*([0-9.]+)\)/.exec(bg);
            if (slashMatch !== null) {
              return Number(slashMatch[1]) >= 0.99;
            }
            return true;
          };
          const rows = Array.from(region.querySelectorAll("tr"));
          const checks = rows.map((row) => {
            const cells = Array.from(row.children) as HTMLElement[];
            const first = cells[0];
            const second = cells[1];
            if (first === undefined || second === undefined) {
              return { ok: false, reason: "missing cells" };
            }
            const s1 = getComputedStyle(first);
            const s2 = getComputedStyle(second);
            const r1 = first.getBoundingClientRect();
            const r2 = second.getBoundingClientRect();
            return {
              ok:
                s1.position === "sticky" &&
                s2.position === "sticky" &&
                Math.abs(r1.right - r2.left) <= 1.5 &&
                isOpaqueColor(s1.backgroundColor) &&
                isOpaqueColor(s2.backgroundColor),
              pos1: s1.position,
              pos2: s2.position,
              r1Right: r1.right,
              r2Left: r2.left,
              bg1: s1.backgroundColor,
              bg2: s2.backgroundColor,
            };
          });
          return {
            scrollLeft: region.scrollLeft,
            scrollWidth: region.scrollWidth,
            clientWidth: region.clientWidth,
            checks,
          };
        });
        expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
        expect(metrics.scrollLeft).toBeGreaterThan(0);
        for (const check of metrics.checks) {
          expect(check.ok, JSON.stringify(check)).toBe(true);
        }
      };

      await inspectStickyGeometry();

      await page
        .getByRole("button", { name: /Switch to (dark|light) theme/ })
        .click();
      await inspectStickyGeometry();

      const compareTable = compareRegion.locator("table");
      await compareTable
        .getByRole("button", { name: "Judge01", exact: true })
        .click();
      const judge01Header = compareTable.locator("thead th", {
        hasText: "Judge01",
      });
      await expect(judge01Header).toHaveAttribute("aria-sort", "ascending");

      const actionRow = compareTable.locator("tbody tr", { hasText: "Action" });
      await actionRow.getByRole("button", { name: "Delete" }).first().click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      await expect(
        compareTable.locator("thead th", { hasText: "Judge01" }),
      ).toHaveCount(0);
      await expect(compareTable.locator("thead th").first()).toHaveAttribute(
        "aria-sort",
        "ascending",
      );

      await page.setViewportSize({ width: 1280, height: 800 });
      await page.getByRole("button", { name: "Manage" }).click();
      const onlnBadge = page.getByText("ONLN", { exact: true }).first();
      await expect(onlnBadge).toBeVisible();
      const onlnBadgeWidth = await onlnBadge.evaluate(
        (el) => el.getBoundingClientRect().width,
      );
      expect(Math.abs(onlnBadgeWidth - passBadgeWidth)).toBeLessThanOrEqual(
        0.5,
      );

      const judgesTable = page.locator("table");
      const hostRoleWidth = await judgesTable
        .getByText("Host", { exact: true })
        .first()
        .evaluate((el) => el.getBoundingClientRect().width);
      const judgeRoleWidth = await judgesTable
        .getByText("Judge", { exact: true })
        .first()
        .evaluate((el) => el.getBoundingClientRect().width);
      expect(Math.abs(hostRoleWidth - judgeRoleWidth)).toBeLessThanOrEqual(0.5);

      await page
        .getByRole("button", { name: "Submissions", exact: true })
        .click();
      await page.getByRole("button", { name: "Lock Grading" }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Lock Grading" })
        .click();

      await page
        .locator('input[type="file"][accept=".xlsx,.csv"]')
        .setInputFiles(appendCsvPath);
      const importDialog = page.locator("dialog[open]");
      await expect(
        importDialog.getByRole("heading", { name: "Map Submission Columns" }),
      ).toBeVisible();
      await importDialog
        .locator("#manage-submission-folder-input")
        .setInputFiles(mediaFolder);
      await expect(
        importDialog.getByText("Matched 1 of 1 file references."),
      ).toBeVisible();
      await importDialog
        .getByRole("button", { name: "Apply", exact: true })
        .click();
      await expect(importDialog).toHaveCount(0);

      const deep1SubRow = page.locator("tbody tr", { hasText: "DEEP-1" });
      await expect(deep1SubRow).toContainText("Alpha Team");
      await expect(deep1SubRow).toContainText("None");
      const deep3SubRow = page.locator("tbody tr", { hasText: "DEEP-3" });
      await expect(deep3SubRow).toContainText("Gamma Team");
      await expect(deep3SubRow).toContainText("gamma.txt");

      await page.setViewportSize({ width: 375, height: 812 });
      await page.getByRole("button", { name: "Open navigation menu" }).click();
      await page.getByRole("button", { name: "Dashboard" }).click();

      const mobileCard1 = page.locator("div.rounded-xl.border", {
        hasText: "DEEP-1",
      });
      await expect(mobileCard1).toContainText("DEEP-1 · Track A");
      await expect(mobileCard1).not.toContainText("NONE");
      await expect(mobileCard1).toContainText("Judge04");
      await expect(mobileCard1).toContainText("Judge05");
      await expect(mobileCard1).toContainText("Judge06");
      await expect(mobileCard1).not.toContainText("Judge02");
      await mobileCard1.getByRole("button", { name: "+2 more" }).click();
      await expect(mobileCard1).toContainText("Judge02");
      await mobileCard1.getByRole("button", { name: "Show less" }).click();
      await expect(mobileCard1).not.toContainText("Judge02");

      const mobileCard2 = page.locator("div.rounded-xl.border", {
        hasText: "DEEP-2",
      });
      await expect(mobileCard2).toContainText("DEEP-2");
      await expect(mobileCard2).not.toContainText("DEEP-2 ·");

      expect(errors.consoleErrors).toEqual([]);
      expect(errors.pageErrors).toEqual([]);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("verifies HomePage style consistency, Preview toggle width, unified duplicate import modes, Manage Rubric import rescale, and Manage Judges deletion", async ({
    page,
    browser,
  }) => {
    const errors = attachErrorCollectors(page);
    const tempDir = mkdtempSync(
      path.join(os.tmpdir(), "grade-deck-boost-e2e-"),
    );
    const rubricInitialCsv = path.join(tempDir, "rubric-initial.csv");
    const rubricDupCsv = path.join(tempDir, "rubric-dup.csv");
    const rubricRescaleCsv = path.join(tempDir, "rubric-rescale.csv");
    const subInitialCsv = path.join(tempDir, "sub-initial.csv");
    const subDupCsv = path.join(tempDir, "sub-dup.csv");
    const subDupFolderCsv = path.join(tempDir, "sub-dup-folder.csv");
    const subAttachmentsDir = path.join(tempDir, "sub-attachments");
    mkdirSync(subAttachmentsDir, { recursive: true });
    writeFileSync(
      path.join(subAttachmentsDir, "dup1-v2.txt"),
      "updated attachment for DUP-1",
      "utf8",
    );

    writeFileSync(
      rubricInitialCsv,
      [
        "Category,Name,Description,Notes,Min,Max",
        "Code,Quality,Initial quality,,0,10",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      rubricDupCsv,
      [
        "Category,Name,Description,Notes,Min,Max",
        "Code,Quality,Duplicate quality,,0,10",
        "Design,Clarity,Clear UI,,0,10",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      rubricRescaleCsv,
      [
        "Category,Name,Description,Notes,Min,Max",
        "Code,Quality,Rescaled quality,,0,20",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      subInitialCsv,
      [
        "ID,Name,Email,Tag",
        "DUP-1,Alpha Initial,a@example.test,Track A",
        "DUP-2,Beta Initial,b@example.test,Track B",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      subDupCsv,
      [
        "ID,Name,Email,Tag",
        "DUP-1,Alpha Updated,a2@example.test,Track A2",
        "DUP-3,Gamma Added,g@example.test,Track C",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      subDupFolderCsv,
      [
        "ID,Name,Email,Tag,File Reference",
        "DUP-1,Alpha With File,a2@example.test,Track A2,dup1-v2.txt",
      ].join("\n"),
      "utf8",
    );

    const onlineJudgeCtx = await browser.newContext();
    const onlineJudgePage = await onlineJudgeCtx.newPage();

    try {
      await page.goto("/");
      await completeJudgeNameModal(page, "Boost Host");

      await expect(
        page.getByRole("heading", { name: /Welcome, Boost Host/ }),
      ).toHaveClass(/text-xl font-bold/);
      await expect(
        page.getByRole("button", { name: "Create", exact: true }),
      ).toHaveClass(/btn-sm/);
      await expect(
        page.getByRole("button", { name: "Enter", exact: true }),
      ).toHaveClass(/btn-sm/);
      await expect(page.locator("#join-room-id")).toHaveClass(/input-sm/);
      await expect(page.locator("#join-room-password")).toHaveClass(/input-sm/);

      await page.getByRole("button", { name: "Create", exact: true }).click();
      await page.locator("#host-room-title").fill("Boost Verification Room");
      await page.locator("#host-room-password").fill("boost-room-pw");
      await page.locator("#host-host-password").fill("boost-host-pw");

      const rubricFileInput = page.locator(
        'input[type="file"][accept=".xlsx,.csv"]',
      );
      await rubricFileInput.setInputFiles(rubricInitialCsv);
      const rubricDialog1 = page.locator("dialog[open]");
      await expect(rubricDialog1.getByLabel("Duplicate Handling")).toHaveCount(
        0,
      );
      await rubricDialog1
        .getByRole("button", { name: "Apply", exact: true })
        .click();
      await expect(rubricDialog1).toHaveCount(0);

      await rubricFileInput.setInputFiles(rubricDupCsv);
      const rubricDialog2 = page.locator("dialog[open]");
      const rubricDupSelect = rubricDialog2.getByLabel("Duplicate Handling");
      await expect(rubricDupSelect).toBeVisible();
      await rubricDupSelect.selectOption("copy");
      await rubricDialog2
        .getByRole("button", { name: "Apply", exact: true })
        .click();
      await expect(rubricDialog2).toHaveCount(0);
      await expect(
        page.getByText("Quality (2)", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText("Clarity", { exact: true })).toBeVisible();

      await page.getByRole("button", { name: "Next" }).click();
      const subFileInput = page.locator(
        'input[type="file"][accept=".xlsx,.csv"]',
      );
      await subFileInput.setInputFiles(subInitialCsv);
      const subDialog1 = page.locator("dialog[open]");
      await expect(subDialog1.getByLabel("Duplicate Handling")).toHaveCount(0);
      await subDialog1
        .getByRole("button", { name: "Apply", exact: true })
        .click();
      await expect(subDialog1).toHaveCount(0);

      await subFileInput.setInputFiles(subDupCsv);
      const subDialog2 = page.locator("dialog[open]");
      const subDupSelect = subDialog2.getByLabel("Duplicate Handling");
      await expect(subDupSelect).toBeVisible();
      await subDupSelect.selectOption("overwrite");
      await subDialog2
        .getByRole("button", { name: "Apply", exact: true })
        .click();
      await expect(subDialog2).toHaveCount(0);
      await expect(
        page.locator("tbody tr", { hasText: "DUP-1" }),
      ).toContainText("Alpha Updated");
      await expect(
        page.locator("tbody tr", { hasText: "DUP-3" }),
      ).toBeVisible();

      await page.getByRole("button", { name: "Next" }).click();
      await page.locator("#rule-assignment").selectOption("manual");
      await page.getByRole("button", { name: "Launch" }).click();
      await expect(
        page.getByRole("heading", { name: "Boost Verification Room" }),
      ).toBeVisible();

      const hash = await page.evaluate(() => window.location.hash);
      const roomMatch = /#\/room\/([^?]+)/.exec(hash);
      const roomId =
        roomMatch?.[1] !== undefined ? decodeURIComponent(roomMatch[1]) : "";
      expect(roomId).not.toBe("");

      const offlineCtx = await browser.newContext();
      const offlinePage = await offlineCtx.newPage();
      try {
        await offlinePage.goto(`/#/room/${encodeURIComponent(roomId)}`);
        await completeJudgeNameModal(offlinePage, "JudgeOffline");
        await offlinePage.getByLabel("Room Password").fill("boost-room-pw");
        await offlinePage
          .getByRole("button", { name: "Join", exact: true })
          .click();
        await openItemGrading(offlinePage, "DUP-1");
        await offlinePage.getByLabel("Quality", { exact: true }).fill("5");
        await offlinePage.getByLabel("Quality (2)", { exact: true }).fill("5");
        await offlinePage.getByLabel("Clarity", { exact: true }).fill("5");
        await offlinePage.getByRole("button", { name: "Save" }).click();
        await expect(
          offlinePage.getByRole("heading", { name: "Boost Verification Room" }),
        ).toBeVisible();
      } finally {
        await offlineCtx.close();
      }

      await onlineJudgePage.goto(`/#/room/${encodeURIComponent(roomId)}`);
      await completeJudgeNameModal(onlineJudgePage, "JudgeOnline");
      await onlineJudgePage.getByLabel("Room Password").fill("boost-room-pw");
      await onlineJudgePage
        .getByRole("button", { name: "Join", exact: true })
        .click();
      await openItemGrading(onlineJudgePage, "DUP-2");
      await onlineJudgePage.getByLabel("Quality", { exact: true }).fill("8");
      await onlineJudgePage
        .getByLabel("Quality (2)", { exact: true })
        .fill("8");
      await onlineJudgePage.getByLabel("Clarity", { exact: true }).fill("8");
      await onlineJudgePage.getByRole("button", { name: "Save" }).click();
      await expect(
        onlineJudgePage.getByRole("heading", {
          name: "Boost Verification Room",
        }),
      ).toBeVisible();

      await page
        .locator("tbody tr", { hasText: "DUP-1" })
        .getByRole("button", { name: "Compare" })
        .click();
      const previewBtn = page.getByRole("button", {
        name: "Preview",
        exact: true,
      });
      const previewBox = await previewBtn.boundingBox();
      await previewBtn.click();
      const hideBtn = page.getByRole("button", { name: "Hide", exact: true });
      const hideBox = await hideBtn.boundingBox();
      expect(previewBox?.width).toBeCloseTo(hideBox?.width ?? 0, 1);

      await page.getByRole("button", { name: "Manage" }).click();

      const offlineRow = page.locator("tbody tr", { hasText: "JudgeOffline" });
      await expect(offlineRow).toContainText("OFFL");
      const offlineDeleteBtn = offlineRow.getByRole("button", {
        name: "Delete",
        exact: true,
      });
      await expect(offlineDeleteBtn).toBeDisabled();
      await expect(offlineDeleteBtn).toHaveAttribute(
        "title",
        "Lock grading to delete judge data.",
      );

      await page.getByRole("button", { name: "Rubric", exact: true }).click();
      const rubricImportBtn = page.getByRole("button", {
        name: "Import",
        exact: true,
      });
      await expect(rubricImportBtn).toBeDisabled();
      await expect(rubricImportBtn).toHaveAttribute(
        "title",
        "Lock grading before importing rubric criteria.",
      );

      await page.getByRole("button", { name: "Lock Grading" }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Lock Grading" })
        .click();
      await expect(rubricImportBtn).toBeEnabled();

      await page
        .locator('input[type="file"][accept=".xlsx,.csv"]')
        .setInputFiles(rubricRescaleCsv);
      const manageRubricDialog = page.locator("dialog[open]");
      await manageRubricDialog
        .getByLabel("Duplicate Handling")
        .selectOption("overwrite");
      await expect(
        manageRubricDialog.getByText("Adjust Existing Scores"),
      ).toBeVisible();
      await manageRubricDialog.getByLabel(/Scale proportionally/).check();
      await manageRubricDialog
        .getByRole("button", { name: "Apply", exact: true })
        .click();
      await expect(manageRubricDialog).toHaveCount(0);
      await expect(
        page.locator("tbody tr", { hasText: "Quality" }).first(),
      ).toContainText("0 to 20");

      await page
        .getByRole("button", { name: "Submissions", exact: true })
        .click();
      await page
        .locator("tbody tr", { hasText: "DUP-1" })
        .getByRole("button", { name: "Disq", exact: true })
        .click();
      const dqDialog = page.locator("dialog[open]");
      await dqDialog.locator("textarea").fill("Late upload");
      await dqDialog
        .getByRole("button", { name: "Disqualify", exact: true })
        .click();
      await expect(dqDialog).toHaveCount(0);

      await page
        .locator('input[type="file"][accept=".xlsx,.csv"]')
        .setInputFiles(subDupFolderCsv);
      const manageSubOverwriteDialog = page.locator("dialog[open]");
      await manageSubOverwriteDialog
        .locator("#manage-submission-folder-input")
        .setInputFiles(subAttachmentsDir);
      await expect(
        manageSubOverwriteDialog.getByText("Matched 0 of 0 file references."),
      ).toBeVisible();
      await manageSubOverwriteDialog
        .getByLabel("Duplicate Handling")
        .selectOption("overwrite");
      await expect(
        manageSubOverwriteDialog.getByText("Matched 1 of 1 file references."),
      ).toBeVisible();
      await manageSubOverwriteDialog
        .getByRole("button", { name: "Apply", exact: true })
        .click();
      await expect(manageSubOverwriteDialog).toHaveCount(0);
      const dup1Row = page.locator("tbody tr", { hasText: "DUP-1" }).first();
      await expect(dup1Row).toContainText("Alpha With File");
      await expect(dup1Row).toContainText("dup1-v2.txt");
      await expect(
        dup1Row.getByRole("button", { name: "Undo", exact: true }),
      ).toBeVisible();

      await page
        .locator('input[type="file"][accept=".xlsx,.csv"]')
        .setInputFiles(subDupFolderCsv);
      const manageSubCopyDialog = page.locator("dialog[open]");
      await manageSubCopyDialog
        .getByLabel("Duplicate Handling")
        .selectOption("copy");
      await manageSubCopyDialog
        .locator("#manage-submission-folder-input")
        .setInputFiles(subAttachmentsDir);
      await expect(
        manageSubCopyDialog.getByText("Matched 1 of 1 file references."),
      ).toBeVisible();
      await manageSubCopyDialog
        .getByRole("button", { name: "Apply", exact: true })
        .click();
      await expect(manageSubCopyDialog).toHaveCount(0);
      const dup1CopyRow = page.locator("tbody tr", { hasText: "DUP-1-2" });
      await expect(dup1CopyRow).toBeVisible();
      await expect(dup1CopyRow).toContainText("dup1-v2.txt");

      await page.getByRole("button", { name: "Judges", exact: true }).click();
      const hostRow = page.locator("tbody tr", { hasText: "Boost Host" });
      await expect(
        hostRow.getByRole("button", { name: "Delete", exact: true }),
      ).toHaveAttribute(
        "title",
        "This judge has no reviews or active locks to delete.",
      );
      await page.getByRole("button", { name: "Unlock Grading" }).click();
      await page
        .getByRole("button", { name: "Dashboard", exact: true })
        .click();
      await openItemGrading(page, "DUP-2");
      await page.getByLabel("Quality", { exact: true }).fill("7");
      await page.getByLabel("Quality (2)", { exact: true }).fill("7");
      await page.getByLabel("Clarity", { exact: true }).fill("7");
      await page.getByRole("button", { name: "Save" }).click();
      await page.getByRole("button", { name: "Manage", exact: true }).click();
      await page.getByRole("button", { name: "Lock Grading" }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Lock Grading" })
        .click();
      await expect(
        hostRow.getByRole("button", { name: "Delete", exact: true }),
      ).toBeEnabled();
      await hostRow
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      const delHostDialog = page.locator("dialog[open]");
      await delHostDialog
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      await expect(delHostDialog).toHaveCount(0);
      await expect(hostRow).toContainText("ONLN");
      await expect(hostRow.locator("td").nth(4)).toHaveText("0");

      await page
        .locator("tbody tr", { hasText: "JudgeOffline" })
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      const delOfflineDialog = page.locator("dialog[open]");
      await delOfflineDialog
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      await expect(delOfflineDialog).toHaveCount(0);
      await expect(
        page.locator("tbody tr", { hasText: "JudgeOffline" }),
      ).toHaveCount(0);

      const onlineRow = page.locator("tbody tr", { hasText: "JudgeOnline" });
      await expect(onlineRow).toContainText("ONLN");
      await onlineRow
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      const delOnlineDialog = page.locator("dialog[open]");
      await delOnlineDialog
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      await expect(delOnlineDialog).toHaveCount(0);
      await expect(onlineRow).toContainText("ONLN");
      await expect(onlineRow.locator("td").nth(4)).toHaveText("0");

      expect(errors.consoleErrors).toEqual([]);
      expect(errors.pageErrors).toEqual([]);
    } finally {
      await onlineJudgeCtx.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
