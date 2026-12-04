import { expect, test } from "@playwright/test";
import {
  attachErrorCollectors,
  completeJudgeNameModal,
  createRoomViaWizard,
  openItemGrading,
} from "./helpers/appActions";

test.describe("Collaborative grading, diff, and host elevation", () => {
  test("synchronizes locks, grades, disagreement diffs, host elevation, and grade deletion across two judges", async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const judgeContext = await browser.newContext();
    const hostPage = await hostContext.newPage();
    const judgePage = await judgeContext.newPage();

    const hostErrors = attachErrorCollectors(hostPage);
    const judgeErrors = attachErrorCollectors(judgePage, [401, 403]);

    try {
      await hostPage.goto("/");
      await completeJudgeNameModal(hostPage, "Host Judge");

      const { roomId } = await createRoomViaWizard(hostPage, {
        title: "Collab Grading Room",
        roomPassword: "collab-room-pw",
        hostPassword: "collab-host-pw",
        criterionName: "Execution",
        criterionMaxScore: 10,
        judgesPerItem: 2,
        totalDiffThreshold: 5,
        passCutoff: 6,
        manualItems: [
          { id: "TEAM-1", name: "Alpha Team" },
          { id: "TEAM-2", name: "Beta Team" },
        ],
      });

      await judgePage.goto(`/#/room/${encodeURIComponent(roomId)}`);
      await completeJudgeNameModal(judgePage, "Judge Two");
      await expect(
        judgePage.getByRole("heading", { name: "Enter Room" }),
      ).toBeVisible();
      await judgePage.locator("#direct-room-password").fill("collab-room-pw");
      await judgePage.getByRole("button", { name: "Join" }).click();
      await expect(
        judgePage.getByRole("heading", { name: "Collab Grading Room" }),
      ).toBeVisible();

      await openItemGrading(hostPage, "TEAM-1");
      await expect(hostPage.getByText("Locked")).toBeVisible();

      await expect(judgePage.getByText("Locked: Host Judge")).toBeVisible();
      await openItemGrading(judgePage, "TEAM-1");
      await expect(judgePage.getByText("Locked by Host Judge.")).toBeVisible();
      await judgePage.getByRole("button", { name: "Back" }).click();

      await hostPage.getByRole("spinbutton", { name: "Execution" }).fill("10");
      await hostPage.getByLabel("Comment").fill("Strong delivery");
      await hostPage.getByRole("button", { name: "Save", exact: true }).click();
      await expect(
        hostPage.getByRole("heading", { name: "Collab Grading Room" }),
      ).toBeVisible();

      await openItemGrading(judgePage, "TEAM-1");
      await expect(judgePage.getByText("Locked")).toBeVisible();
      await judgePage.getByRole("spinbutton", { name: "Execution" }).fill("2");
      await judgePage.getByLabel("Comment").fill("Needs improvement");
      await judgePage
        .getByRole("button", { name: "Save", exact: true })
        .click();
      await expect(
        judgePage.getByRole("heading", { name: "Collab Grading Room" }),
      ).toBeVisible();

      await expect(hostPage.getByText("1 / 2")).toBeVisible();
      await hostPage.getByRole("button", { name: "Flagged" }).click();
      await expect(hostPage.getByText("Alpha Team")).toBeVisible();
      await expect(hostPage.getByText("Beta Team")).toHaveCount(0);
      await hostPage.getByRole("button", { name: "All" }).click();

      await hostPage
        .getByRole("button", { name: "Diff", exact: true })
        .first()
        .click();
      await expect(hostPage.getByText("Flagged")).toBeVisible();
      await hostPage.getByRole("button", { name: "Compare" }).click();
      await expect(hostPage.getByText("Total Diff: 8")).toBeVisible();
      await expect(hostPage.getByText("Host Judge (10)")).toBeVisible();
      await expect(hostPage.getByText("Judge Two (2)")).toBeVisible();

      await judgePage.getByRole("button", { name: "Settings" }).click();
      await expect(
        judgePage.getByRole("heading", { name: "Host Access" }),
      ).toBeVisible();
      await judgePage.locator("#settings-host-password").fill("wrong-host-pw");
      await judgePage
        .locator("dialog[open]")
        .getByRole("button", { name: "Unlock" })
        .click();
      await expect(
        judgePage.locator("dialog[open]").getByRole("alert"),
      ).toBeVisible();

      await judgePage.locator("#settings-host-password").fill("collab-host-pw");
      await judgePage
        .locator("dialog[open]")
        .getByRole("button", { name: "Unlock" })
        .click();
      await expect(
        judgePage.getByRole("heading", { name: "Settings" }),
      ).toBeVisible();
      await judgePage.locator("#live-rule-total-diff").fill("3");
      await judgePage
        .locator("dialog[open]")
        .getByRole("button", { name: "Save" })
        .click();
      await expect(judgePage.getByText("Spread 3+")).toBeVisible();

      const judgeTwoCard = hostPage
        .locator(".card", { hasText: "Judge Two (2)" })
        .first();
      await judgeTwoCard.getByRole("button", { name: "Delete" }).click();
      await hostPage
        .locator("dialog[open]")
        .getByRole("button", { name: "Delete" })
        .click();
      await expect(hostPage.getByText("Judge Two (2)")).toHaveCount(0);

      await hostPage.getByRole("button", { name: "Back" }).click();
      await expect(hostPage.getByText("Spread 3+")).toBeVisible();
      await expect(
        hostPage.locator("tbody tr", { hasText: "TEAM-1" }).getByText("1 / 2"),
      ).toBeVisible();

      hostErrors.assertNoErrors();
      judgeErrors.assertNoErrors();
    } finally {
      await hostContext.close();
      await judgeContext.close();
    }
  });
});
