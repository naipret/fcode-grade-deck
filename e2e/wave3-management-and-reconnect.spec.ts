import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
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

  test("supports Dashboard 3-most-recent reviews toggle, Compare sorting and Range, ONLN badges, and Manage Import and Export parity", async ({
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
      ).toBeVisible();
      await expect(compareTable.locator("tbody tr").nth(0)).toContainText(
        "0 to 20",
      );
      await expect(compareTable.locator("tbody tr").nth(1)).toContainText(
        "0 to 10",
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
});
