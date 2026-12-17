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
});
