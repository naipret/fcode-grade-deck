import { expect, test } from "@playwright/test";
import {
  attachErrorCollectors,
  completeJudgeNameModal,
  createRoomViaWizard,
  openItemGrading,
} from "./helpers/appActions";

test.describe("Collaborative grading, diff, and host management", () => {
  test("enforces role UI, assignment modes, locks, diffs, host elevation, and mid-session submissions", async ({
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
        additionalCriteria: [{ name: "Design", maxScore: 10 }],
        judgesPerItem: 2,
        totalDiffThreshold: 15,
        criterionDiffThreshold: 5,
        diffRowHighlight: "total",
        passCutoff: 6,
        assignmentMode: "random",
        manualItems: [
          { id: "TEAM-1", name: "Alpha Team" },
          { id: "TEAM-2", name: "Beta Team" },
        ],
      });

      await expect(
        hostPage.locator("header").getByText("Server", { exact: true }),
      ).toBeVisible();
      await expect(
        hostPage.locator("header").getByText("Host", { exact: true }),
      ).toBeVisible();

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

      await expect(
        judgePage.locator("header").getByText("Judge", { exact: true }),
      ).toBeVisible();
      await expect(
        judgePage.getByRole("button", { name: "Rules" }),
      ).toHaveCount(0);
      await expect(
        judgePage.getByRole("button", { name: "Export", exact: true }),
      ).toHaveCount(0);
      await expect(
        judgePage.getByRole("button", { name: "Backup" }),
      ).toHaveCount(0);
      await expect(
        judgePage.getByRole("button", { name: "Grade", exact: true }),
      ).toHaveCount(0);

      await hostPage.getByRole("button", { name: "Manage" }).click();
      await hostPage.getByRole("button", { name: "Rules" }).click();
      await expect(
        hostPage.locator("#manage-rule-diff-row-highlight"),
      ).toHaveValue("total");
      await expect(
        hostPage.locator("#manage-rule-alert-row-highlight"),
      ).toHaveValue("disqualified");
      await expect(hostPage.locator("#manage-rule-judges")).toBeEnabled();
      await expect(hostPage.locator("#manage-rule-lock")).toBeDisabled();
      await expect(hostPage.locator("#manage-rule-heartbeat")).toBeDisabled();
      await expect(hostPage.locator("#manage-rule-relays")).toBeDisabled();
      await expect(hostPage.locator("#manage-rule-ice")).toBeDisabled();
      await hostPage.locator("#manage-rule-assignment").selectOption("manual");
      await hostPage
        .locator("#manage-rule-diff-row-highlight")
        .selectOption("any");
      await hostPage.getByRole("button", { name: "Save" }).click();
      await hostPage.getByRole("button", { name: "Dashboard" }).click();

      await expect(
        judgePage
          .locator("tbody tr", { hasText: "TEAM-1" })
          .getByRole("button", {
            name: "Grade",
          }),
      ).toBeVisible();

      await openItemGrading(hostPage, "TEAM-1");
      await expect(hostPage.getByText("Locked")).toBeVisible();

      await expect(judgePage.getByText("Host Judge: Locked")).toBeVisible();
      await openItemGrading(judgePage, "TEAM-1");
      await expect(judgePage.getByText("Locked by Host Judge.")).toBeVisible();
      await judgePage.getByRole("button", { name: "Back" }).click();

      await hostPage
        .getByRole("textbox", { name: "Execution", exact: true })
        .fill("10");
      await hostPage
        .getByRole("textbox", { name: "Design", exact: true })
        .fill("0");
      await hostPage.getByLabel("Comment").fill("Strong delivery");
      await hostPage.getByRole("button", { name: "Save", exact: true }).click();
      await expect(
        hostPage.getByRole("heading", { name: "Collab Grading Room" }),
      ).toBeVisible();

      await openItemGrading(judgePage, "TEAM-1");
      await expect(judgePage.getByText("Locked")).toBeVisible();
      await judgePage
        .getByRole("textbox", { name: "Execution", exact: true })
        .fill("0");
      await judgePage
        .getByRole("textbox", { name: "Design", exact: true })
        .fill("10");
      await judgePage.getByLabel("Comment").fill("Needs improvement");
      await judgePage
        .getByRole("button", { name: "Save", exact: true })
        .click();
      await expect(
        judgePage.getByRole("heading", { name: "Collab Grading Room" }),
      ).toBeVisible();
      await expect(
        judgePage
          .locator("tbody tr", { hasText: "TEAM-1" })
          .getByRole("button", { name: "Edit" }),
      ).toBeVisible();

      await expect(hostPage.getByText("1 / 2")).toBeVisible();
      await expect(
        hostPage.getByText("Total ≥ 15 or Criterion ≥ 5"),
      ).toBeVisible();
      await hostPage.getByText("Disagreement").click();
      await expect(
        hostPage.getByRole("heading", { name: "Collab Grading Room" }),
      ).toBeVisible();
      const flaggedItemRow = hostPage.locator("tbody tr", {
        hasText: "TEAM-1",
      });
      await expect(flaggedItemRow.locator("td").nth(5)).toHaveText("0");
      await expect(flaggedItemRow).toHaveClass(/bg-warning\/10/);
      await hostPage.getByRole("button", { name: "Flagged" }).click();
      await expect(hostPage.getByText("Alpha Team")).toBeVisible();
      await expect(hostPage.getByText("Beta Team")).toHaveCount(0);
      await hostPage.getByRole("button", { name: "All" }).click();

      await hostPage.getByRole("button", { name: "Manage" }).click();
      await hostPage.getByRole("button", { name: "Rules" }).click();
      await hostPage
        .locator("#manage-rule-diff-row-highlight")
        .selectOption("total");
      await hostPage.getByRole("button", { name: "Save" }).click();
      await expect(
        hostPage.getByRole("button", { name: "Save" }),
      ).toBeDisabled();
      await hostPage.getByRole("button", { name: "Dashboard" }).click();
      await expect(flaggedItemRow).not.toHaveClass(/bg-warning\/10/);
      await hostPage
        .locator("aside")
        .getByRole("button", { name: "Diff" })
        .click();
      await expect(
        hostPage.locator("tbody tr", { hasText: "TEAM-1" }),
      ).not.toHaveClass(/bg-warning\/10/);
      await hostPage
        .locator("aside")
        .getByRole("button", { name: "Dashboard" })
        .click();
      await hostPage.getByRole("button", { name: "Flagged" }).click();
      await expect(hostPage.getByText("Alpha Team")).toBeVisible();
      await hostPage.getByRole("button", { name: "All" }).click();

      await hostPage.getByRole("button", { name: "Manage" }).click();
      await hostPage.getByRole("button", { name: "Rules" }).click();
      await hostPage
        .locator("#manage-rule-diff-row-highlight")
        .selectOption("any");
      await hostPage
        .locator("#manage-rule-alert-row-highlight")
        .selectOption("fail_and_disqualified");
      await hostPage.locator("#manage-rule-cutoff").fill("15");
      await hostPage.getByRole("button", { name: "Save" }).click();
      await hostPage.getByRole("button", { name: "Dashboard" }).click();
      await expect(flaggedItemRow).toHaveClass(/bg-error\/10/);
      await expect(flaggedItemRow).not.toHaveClass(/bg-warning\/10/);

      await hostPage.getByRole("button", { name: "Manage" }).click();
      await hostPage.getByRole("button", { name: "Rules" }).click();
      await hostPage
        .locator("#manage-rule-alert-row-highlight")
        .selectOption("disqualified");
      await hostPage.locator("#manage-rule-cutoff").fill("6");
      await hostPage.getByRole("button", { name: "Save" }).click();
      await hostPage.getByRole("button", { name: "Dashboard" }).click();
      await expect(flaggedItemRow).toHaveClass(/bg-warning\/10/);

      await hostPage
        .locator("aside")
        .getByRole("button", { name: "Diff", exact: true })
        .click();
      const diffTeamRow = hostPage.locator("tbody tr", { hasText: "TEAM-1" });
      await expect(diffTeamRow).toHaveClass(/bg-warning\/10/);
      await expect(
        diffTeamRow.getByText("FLAG", { exact: true }),
      ).toBeVisible();
      await diffTeamRow.getByRole("button", { name: "Compare" }).click();
      await expect(hostPage.getByText("Total Diff: 0")).toBeVisible();
      await expect(hostPage.getByText("Host Judge (10)")).toBeVisible();
      await expect(hostPage.getByText("Judge Two (10)")).toBeVisible();
      await hostPage
        .locator("aside")
        .getByRole("button", { name: "Dashboard", exact: true })
        .click();
      await expect(
        hostPage.getByRole("heading", { name: "Collab Grading Room" }),
      ).toBeVisible();
      await hostPage
        .locator("tbody tr", { hasText: "TEAM-1" })
        .getByRole("button", { name: "Compare" })
        .click();
      await expect(hostPage.getByText("Total Diff: 0")).toBeVisible();

      await judgePage.getByRole("button", { name: "Manage" }).click();
      await expect(
        judgePage.getByRole("heading", { name: "Host Access" }),
      ).toBeVisible();
      await judgePage.locator("#manage-host-password").fill("wrong-host-pw");
      await judgePage.getByRole("button", { name: "Unlock" }).click();
      await expect(judgePage.getByText("Invalid host password.")).toBeVisible();

      await judgePage.locator("#manage-host-password").fill("collab-host-pw");
      await judgePage.getByRole("button", { name: "Unlock" }).click();
      await expect(
        judgePage.getByRole("heading", { name: "Room Management" }),
      ).toBeVisible();
      await expect(
        judgePage.locator("header").getByText("Host", { exact: true }),
      ).toBeVisible();

      await expect(
        judgePage.getByText("ONLINE", { exact: true }).first(),
      ).toBeVisible();
      await judgePage.getByRole("button", { name: "Submissions" }).click();
      await expect(
        judgePage.getByRole("button", { name: "Add", exact: true }),
      ).toBeDisabled();

      await judgePage.getByRole("button", { name: "Lock Grading" }).click();
      await judgePage
        .locator("dialog[open]")
        .getByRole("button", { name: "Lock Grading" })
        .click();
      await expect(
        judgePage.getByRole("button", { name: "Unlock Grading" }),
      ).toBeVisible();

      await judgePage.getByRole("button", { name: "Add", exact: true }).click();
      const addModal = judgePage.locator("dialog[open]");
      await addModal.locator("#add-item-id").fill("TEAM-3");
      await addModal.locator("#add-item-name").fill("Gamma Team");
      await addModal.getByRole("button", { name: "Add", exact: true }).click();
      await expect(addModal).toHaveCount(0);
      await expect(
        judgePage.locator("tbody tr", { hasText: "TEAM-3" }),
      ).toBeVisible();

      await judgePage.getByRole("button", { name: "Unlock Grading" }).click();
      await expect(
        judgePage.getByRole("button", { name: "Lock Grading" }),
      ).toBeVisible();

      const actionRow = hostPage.locator("tbody tr", { hasText: "Action" });
      await actionRow.getByRole("button", { name: "Delete" }).nth(1).click();
      await hostPage
        .locator("dialog[open]")
        .getByRole("button", { name: "Delete" })
        .click();
      await expect(hostPage.getByText("Judge Two (10)")).toHaveCount(0);

      await hostPage.getByRole("button", { name: "Back" }).click();
      await expect(hostPage.getByText("Gamma Team")).toBeVisible();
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
