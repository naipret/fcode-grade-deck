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
      await page.locator("#manage-rubric-name").fill("Refined Rubric Title");
      await page
        .locator("#manage-rubric-description")
        .fill("Clarified grading guidelines");
      await page
        .locator("input[id^='manage-criterion-name-']")
        .first()
        .fill("Clarified Criterion");
      await page
        .locator("textarea[id^='manage-criterion-notes-']")
        .first()
        .fill("Updated evaluator note");
      await page.getByRole("button", { name: "Save Rubric" }).click();
      await expect(page.getByText("Rubric updated.")).toBeVisible();

      await page.getByRole("button", { name: "Unlock Grading" }).click();
      await expect(
        page.getByText("Grading is now unlocked for judges."),
      ).toBeVisible();

      await page.getByRole("button", { name: "Dashboard" }).click();
      await expect(page.locator("tr", { hasText: "SUB-1" })).toHaveCount(0);

      const sub2Row = page.locator("tr", { hasText: "SUB-2" });
      await sub2Row.getByRole("button", { name: "Disqualify" }).click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Absent" })
        .click();
      await page
        .locator("dialog[open]")
        .getByRole("button", { name: "Disqualify" })
        .click();
      await expect(sub2Row.getByText("Disqualified")).toBeVisible();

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
      await page.getByRole("button", { name: "Settings" }).click();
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
      const maxInput = hostPage.getByLabel(/Maximum score for/i).first();
      await maxInput.fill("");
      await maxInput.fill("40");
      await hostPage.getByRole("button", { name: "Save Rubric" }).click();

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
        .getByRole("button", { name: "Violation" })
        .click();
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
