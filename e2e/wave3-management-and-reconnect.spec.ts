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
        page.getByText("Grading is now locked for judges."),
      ).toBeVisible();

      await page.getByRole("button", { name: "Submissions" }).click();

      const sub1Row = page.locator("tr", { hasText: "SUB-1" });
      await sub1Row.getByRole("button", { name: "Delete" }).click();

      await expect(
        page.getByRole("heading", { name: "Delete Submission" }),
      ).toBeVisible();
      await expect(
        page.getByText(
          /Permanently delete submission "Alpha Applicant" \(SUB-1\) and 1 existing review\?/,
        ),
      ).toBeVisible();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Delete" })
        .click();

      await expect(page.getByText("Deleted submission SUB-1.")).toBeVisible();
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
        .locator("#criterion-modal-name")
        .fill("Clarified Criterion");
      await editCriterionDialog
        .locator("#criterion-modal-notes")
        .fill("Updated evaluator note");
      await editCriterionDialog
        .getByRole("button", { name: "Update", exact: true })
        .click();
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Rubric updated.")).toBeVisible();

      await page.getByRole("button", { name: "Unlock Grading" }).click();
      await expect(
        page.getByText("Grading is now unlocked for judges."),
      ).toBeVisible();

      await page.getByRole("button", { name: "Dashboard" }).click();
      await expect(page.locator("tr", { hasText: "SUB-1" })).toHaveCount(0);

      const sub2Row = page.locator("tr", { hasText: "SUB-2" });
      await sub2Row.getByRole("button", { name: "Disqualify" }).click();
      const disqualifyDialog = page.locator("dialog[open]");
      await expect(
        disqualifyDialog.getByRole("button", { name: "Absent" }),
      ).toHaveCount(0);
      await disqualifyDialog.locator("#disqualify-reason-input").fill("Absent");
      await disqualifyDialog
        .getByRole("button", { name: "Disqualify" })
        .click();
      await expect(sub2Row.getByText("Disqualified")).toBeVisible();
      await expect(
        sub2Row.getByRole("button", { name: "Grade" }),
      ).toBeDisabled();
      await expect(
        sub2Row.getByRole("button", { name: "Grade" }),
      ).toHaveAttribute("title", "This submission has been disqualified.");

      await sub2Row.getByRole("button", { name: "Restore" }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Restore" })
        .click();
      await expect(sub2Row.getByText("Disqualified")).toHaveCount(0);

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
      const maxInput = editBoundsDialog.locator("#criterion-modal-max");
      await maxInput.fill("40");
      await editBoundsDialog
        .getByRole("button", { name: "Update", exact: true })
        .click();
      await hostPage.getByRole("button", { name: "Save", exact: true }).click();

      const rescaleDialog = hostPage.locator("dialog[open]");
      await expect(rescaleDialog).toContainText("Adjust Existing Scores");
      await expect(
        rescaleDialog.getByLabel("Scale proportionally", { exact: false }),
      ).toBeChecked();
      await rescaleDialog.getByRole("button", { name: "Apply" }).click();
      await expect(hostPage.getByText("Rubric updated.")).toBeVisible();

      await hostPage.getByRole("button", { name: "Unlock Grading" }).click();
      await hostPage.getByRole("button", { name: "Dashboard" }).click();
      await expect(
        hostPage.locator("tbody tr", { hasText: "LIVE-1" }),
      ).toContainText("20");

      await judgePage.goto(`/#/room/${encodeURIComponent(roomId)}`);
      await completeJudgeNameModal(judgePage, "Live Judge");
      await judgePage.locator("#direct-room-password").fill("live-room-pw");
      await judgePage.getByRole("button", { name: "Join" }).click();
      await expect(
        judgePage.locator("tbody tr", { hasText: "LIVE-2" }),
      ).toBeVisible();

      await openItemGrading(judgePage, "LIVE-2");
      await expect(
        judgePage.getByRole("button", { name: "Save" }),
      ).toBeEnabled();

      const live2HostRow = hostPage.locator("tbody tr", { hasText: "LIVE-2" });
      await expect(live2HostRow).toContainText("Live Judge");
      await live2HostRow.getByRole("button", { name: "Disqualify" }).click();
      await hostPage
        .locator("dialog[open]")
        .locator("#disqualify-reason-input")
        .fill("Violation");
      await hostPage
        .locator("dialog[open]")
        .getByRole("button", { name: "Disqualify" })
        .click();
      await expect(live2HostRow.getByText("Disqualified")).toBeVisible();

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
});
