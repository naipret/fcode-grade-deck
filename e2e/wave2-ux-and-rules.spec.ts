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

test.describe("Wave 2 score typing, criterion notes, and multi-purpose rules", () => {
  test("supports multi-digit min-score typing, criterion notes, draft reload, metadata popover, and requireComment", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const tempDir = mkdtempSync(
      path.join(os.tmpdir(), "grade-deck-wave2-e2e-"),
    );
    const csvPath = path.join(tempDir, "candidates.csv");
    writeFileSync(
      csvPath,
      [
        "ID,Name,Email,Tag,School,Track",
        "CAND-1,Candidate One,cand1@example.test,Backend,FPT University,Systems",
      ].join("\n"),
      "utf8",
    );

    try {
      await page.goto("/");
      await completeJudgeNameModal(page, "Wave2 Host");

      await createRoomViaWizard(page, {
        title: "Wave 2 Live Interview",
        roomPassword: "wave2-room-pw",
        hostPassword: "wave2-host-pw",
        criterionName: "Execution",
        criterionMaxScore: 20,
        criterionMinScore: 5,
        judgesPerItem: 2,
        passCutoff: 10,
        assignmentMode: "manual",
        allowNegativeScores: false,
        rosterCsvPath: csvPath,
      });

      await page.getByRole("button", { name: "Manage" }).click();
      await page.getByRole("button", { name: "Settings" }).click();

      await expect(page.locator("#manage-rule-judges")).toBeEnabled();
      await page.locator("#manage-rule-judges").fill("1");
      await page.locator("#manage-rule-item-lock").selectOption("concurrent");
      await page
        .locator("#manage-rule-require-comment")
        .selectOption("required");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Room settings saved.")).toBeVisible();

      await page.getByRole("button", { name: "Judges", exact: true }).click();
      await expect(
        page.getByRole("button", { name: /Unlock All/ }),
      ).toHaveCount(0);

      await page.getByRole("button", { name: "Dashboard" }).click();
      await openItemGrading(page, "CAND-1");

      await expect(page.getByText("Locked", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Metadata")).toBeVisible();
      await expect(page.getByText("cand1@example.test")).toBeVisible();

      await page.getByRole("button", { name: "Fields (2)" }).click();
      await expect(page.getByText("FPT University")).toBeVisible();
      await expect(page.getByText("Systems")).toBeVisible();
      await page.getByRole("button", { name: "Hide Metadata" }).click();

      await page.getByRole("button", { name: "Expand", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Show Preview" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Show Preview" }).click();
      await expect(
        page.getByRole("button", { name: "Expand", exact: true }),
      ).toBeVisible();

      const scoreInput = page.getByLabel("Execution", { exact: true });
      await scoreInput.focus();
      await page.keyboard.type("-1");
      await expect(scoreInput).toHaveValue("1");
      await expect(page.getByText("Must be between 5 and 20.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();

      await page.keyboard.press("Control+Enter");
      await expect(page.getByLabel("Execution", { exact: true })).toBeVisible();

      await page.keyboard.type("2");
      await expect(scoreInput).toHaveValue("12");
      await expect(page.getByText("Must be between 5 and 20.")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();

      await page
        .getByLabel("Note for Execution")
        .fill("Solid architecture and clear explanation.");

      await page.reload();
      await page.getByLabel("Room Password").fill("wave2-room-pw");
      await page.getByRole("button", { name: "Join", exact: true }).click();
      await openItemGrading(page, "CAND-1");
      await expect(page.getByLabel("Execution", { exact: true })).toHaveValue(
        "12",
      );
      await expect(page.getByLabel("Note for Execution")).toHaveValue(
        "Solid architecture and clear explanation.",
      );

      await expect(page.getByRole("button", { name: "Save" })).toBeEnabled();
      await page.getByRole("button", { name: "Save" }).click();

      await expect(
        page.getByRole("heading", { name: "Wave 2 Live Interview" }),
      ).toBeVisible();
      await expect(
        page.locator("tbody tr", { hasText: "CAND-1" }).getByRole("button", {
          name: "Note",
          exact: true,
        }),
      ).toHaveCount(0);

      await page
        .locator("tbody tr", { hasText: "CAND-1" })
        .getByRole("button", { name: "Compare" })
        .click();
      await expect(
        page.getByText("Solid architecture and clear explanation."),
      ).toBeVisible();

      errors.assertNoErrors();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("releases active judge lock when host switches itemLockMode from single to concurrent", async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const judgeContext = await browser.newContext();
    const hostPage = await hostContext.newPage();
    const judgePage = await judgeContext.newPage();
    const hostErrors = attachErrorCollectors(hostPage);
    const judgeErrors = attachErrorCollectors(judgePage);

    try {
      await hostPage.goto("/");
      await completeJudgeNameModal(hostPage, "Concurrent Host");

      const { roomId } = await createRoomViaWizard(hostPage, {
        title: "Lock Switch Room",
        roomPassword: "switch-room-pw",
        hostPassword: "switch-host-pw",
        criterionName: "Clarity",
        criterionMaxScore: 10,
        judgesPerItem: 2,
        passCutoff: 5,
        assignmentMode: "manual",
        manualItems: [{ id: "ITEM-9", name: "Live Candidate" }],
      });

      await judgePage.goto(`/#/room/${roomId}`);
      await completeJudgeNameModal(judgePage, "Second Judge");
      await judgePage.getByLabel("Room Password").fill("switch-room-pw");
      await judgePage
        .getByRole("button", { name: "Join", exact: true })
        .click();
      await expect(
        judgePage.getByRole("heading", { name: "Lock Switch Room" }),
      ).toBeVisible();

      await openItemGrading(judgePage, "ITEM-9");
      await expect(
        judgePage.getByText("Locked", { exact: true }),
      ).toBeVisible();

      await expect(
        hostPage.locator("tbody tr", { hasText: "ITEM-9" }).getByText(/Locked/),
      ).toBeVisible();

      await hostPage.getByRole("button", { name: "Manage" }).click();
      await hostPage.getByRole("button", { name: "Settings" }).click();
      await hostPage
        .locator("#manage-rule-item-lock")
        .selectOption("concurrent");
      await hostPage.getByRole("button", { name: "Save" }).click();
      await expect(hostPage.getByText("Room settings saved.")).toBeVisible();

      await expect(judgePage.getByText("Locked", { exact: true })).toHaveCount(
        0,
      );

      await hostPage.getByRole("button", { name: "Dashboard" }).click();
      await openItemGrading(hostPage, "ITEM-9");
      await expect(hostPage.getByText("Locked", { exact: true })).toHaveCount(
        0,
      );
      await hostPage.getByLabel("Clarity", { exact: true }).fill("8");
      await hostPage.getByRole("button", { name: "Save", exact: true }).click();
      await expect(
        hostPage.getByRole("heading", { name: "Lock Switch Room" }),
      ).toBeVisible();

      hostErrors.assertNoErrors();
      judgeErrors.assertNoErrors();
    } finally {
      await hostContext.close();
      await judgeContext.close();
    }
  });
});
