import { expect, test } from "@playwright/test";
import JSZip from "jszip";
import {
  attachErrorCollectors,
  completeJudgeNameModal,
  createRoomViaWizard,
  openItemGrading,
} from "./helpers/appActions";

test.describe("Blank Scores and Trimmed Mean removal", () => {
  test("supports Blank Scores = Allowed, Aggregation lock, 5-judge split scoring, Pending + Blind Mode guard, totalDiff = null, Compare Avg, and blank CSV export", async ({
    browser,
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.goto("/");
    await completeJudgeNameModal(page, "HostLeader");

    await page.goto("/#/host");
    await expect(
      page.getByRole("main").getByRole("heading", { name: "Create Room" }),
    ).toBeVisible();

    await page.locator("#host-room-title").fill("Blank Scores E2E");
    await page.locator("#host-room-password").fill("blank-room-pw");
    await page.locator("#host-host-password").fill("blank-host-pw");

    await page.getByRole("button", { name: "Add", exact: true }).click();
    let dialog = page.locator("dialog[open]");
    await dialog.locator("#wizard-criterion-name").fill("Design");
    await dialog.locator("#wizard-criterion-max").fill("50");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole("button", { name: "Add", exact: true }).click();
    dialog = page.locator("dialog[open]");
    await dialog.locator("#wizard-criterion-name").fill("Code");
    await dialog.locator("#wizard-criterion-max").fill("50");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole("button", { name: "Next" }).click();
    await page.getByRole("button", { name: "Add", exact: true }).click();
    dialog = page.locator("dialog[open]");
    await dialog.locator("#wizard-submission-id").fill("SPLIT-1");
    await dialog.locator("#wizard-submission-name").fill("Split Team");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole("button", { name: "Next" }).click();

    await expect(
      page.locator('#rule-aggregation option[value="trimmed_mean"]'),
    ).toHaveCount(0);
    await page.locator("#rule-aggregation").selectOption("sum");
    await page.locator("#rule-blank-scores").selectOption("allowed");
    await expect(page.locator("#rule-aggregation")).toHaveValue("average");
    await expect(page.locator("#rule-aggregation")).toBeDisabled();

    await page.locator("#rule-judges").fill("2");
    await page.locator("#rule-visibility").selectOption("blind");
    await page.locator("#rule-assignment").selectOption("manual");
    await page.locator("#rule-cutoff").fill("60");
    await page.getByRole("button", { name: "Launch" }).click();

    await expect(
      page.getByRole("heading", { name: "Blank Scores E2E" }),
    ).toBeVisible();

    const hash = await page.evaluate(() => window.location.hash);
    const match = /#\/room\/([^?]+)/.exec(hash);
    const roomId = match?.[1] !== undefined ? decodeURIComponent(match[1]) : "";
    expect(roomId).not.toBe("");

    await page.getByRole("button", { name: "Manage" }).click();
    await page.getByRole("button", { name: "Rules" }).click();
    await expect(
      page.locator('#manage-rule-aggregation option[value="trimmed_mean"]'),
    ).toHaveCount(0);
    await expect(page.locator("#manage-rule-blank-scores")).toHaveValue(
      "allowed",
    );
    await expect(page.locator("#manage-rule-aggregation")).toBeDisabled();
    await page.locator("#manage-rule-item-lock").selectOption("concurrent");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
    await page.getByRole("button", { name: "Dashboard" }).click();

    const submitJudgePartial = async (
      judgeName: string,
      scores: { design?: string; code?: string },
      verifyZeroHint = false,
      expectBlindHiddenAfter = false,
    ): Promise<void> => {
      const context = await browser.newContext();
      const judgePage = await context.newPage();
      const judgeErrors = attachErrorCollectors(judgePage);
      try {
        await judgePage.goto(`/#/room/${encodeURIComponent(roomId)}`);
        await completeJudgeNameModal(judgePage, judgeName);
        await judgePage.getByLabel("Room Password").fill("blank-room-pw");
        await judgePage
          .getByRole("button", { name: "Join", exact: true })
          .click();
        await openItemGrading(judgePage, "SPLIT-1");

        if (verifyZeroHint) {
          await expect(judgePage.getByText("Scored 0 / 2")).toBeVisible();
          const saveButton = judgePage.getByRole("button", { name: "Save" });
          await expect(saveButton).toBeDisabled();
          await expect(saveButton).toHaveAttribute(
            "title",
            "Score at least one criterion before saving.",
          );
        }

        if (scores.design !== undefined) {
          await judgePage
            .getByLabel("Design", { exact: true })
            .fill(scores.design);
        }
        if (scores.code !== undefined) {
          await judgePage.getByLabel("Code", { exact: true }).fill(scores.code);
        }
        await judgePage.getByRole("button", { name: "Save" }).click();
        await expect(
          judgePage.getByRole("heading", { name: "Blank Scores E2E" }),
        ).toBeVisible();

        if (expectBlindHiddenAfter) {
          const row = judgePage.locator("tbody tr", { hasText: "SPLIT-1" });
          await expect(row).toContainText(judgeName);
          await expect(row).not.toContainText("Judge1");
        }
        judgeErrors.assertNoErrors();
      } finally {
        await context.close();
      }
    };

    await submitJudgePartial("Judge1", { design: "40" }, true, false);
    await submitJudgePartial("Judge2", { design: "30" }, false, true);

    const hostRow = page.locator("tbody tr", { hasText: "SPLIT-1" });
    await expect(hostRow).toContainText("2 / 2");
    await expect(hostRow).toContainText("PEND");
    await expect(hostRow.getByText("PEND", { exact: true })).toHaveAttribute(
      "title",
      "1 of 2 criteria scored",
    );

    await submitJudgePartial("Judge3", { code: "30" });
    await submitJudgePartial("Judge4", { code: "40" });
    await submitJudgePartial("Judge5", { code: "50" });

    await expect(hostRow).toContainText("5 / 2");
    await expect(hostRow).toContainText("75");
    await expect(hostRow).toContainText("PASS");
    await expect(hostRow).toContainText("Judge5: 50 (1/2)");
    await hostRow.getByRole("button", { name: "+2 more" }).click();
    await expect(hostRow).toContainText("Judge1: 40 (1/2)");

    await hostRow.getByRole("button", { name: "Compare" }).click();
    await expect(page.getByRole("columnheader", { name: "Avg" })).toBeVisible();
    const designRow = page.locator("tbody tr", { hasText: "Design" });
    await expect(designRow).toContainText("35");
    await expect(designRow).toContainText("10");
    await expect(designRow).toContainText("—");

    await page.getByRole("button", { name: "Manage" }).click();
    await page.getByRole("button", { name: "Judges" }).click();
    await expect(
      page.getByRole("button", {
        name: "Mean of each judge's submitted partial or full total scores.",
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const exportDialog = page.locator("dialog[open]");
    await expect(
      exportDialog.getByRole("heading", { name: "Export Results" }),
    ).toBeVisible();
    const downloadPromise = page.waitForEvent("download");
    await exportDialog.getByRole("button", { name: /CSV \(\.zip\)/ }).click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    const chunks: Uint8Array[] = [];
    for await (const chunk of stream) {
      chunks.push(new Uint8Array(chunk as Uint8Array));
    }
    const zip = await JSZip.loadAsync(Buffer.concat(chunks));
    const detailCsv = await zip.file("criteria-detail.csv")?.async("string");
    expect(detailCsv).toBeDefined();
    expect(detailCsv).toContain("40,,");

    errors.assertNoErrors();
  });

  test("shows em-dash for totalDiff when judges share no common criterion", async ({
    browser,
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    await page.goto("/");
    await completeJudgeNameModal(page, "HostDisjoint");

    const { roomId } = await createRoomViaWizard(page, {
      title: "Disjoint Diff Room",
      roomPassword: "disjoint-room-pw",
      hostPassword: "disjoint-host-pw",
      criterionName: "PartA",
      criterionMaxScore: 50,
      additionalCriteria: [{ name: "PartB", maxScore: 50 }],
      manualItems: [{ id: "DJ-1", name: "Disjoint Item" }],
      judgesPerItem: 2,
      assignmentMode: "manual",
      allowBlankScores: true,
    });

    await page.getByRole("button", { name: "Manage" }).click();
    await page.getByRole("button", { name: "Rules" }).click();
    await page.locator("#manage-rule-item-lock").selectOption("concurrent");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
    await page.getByRole("button", { name: "Dashboard" }).click();

    await openItemGrading(page, "DJ-1");
    await page.getByLabel("PartA", { exact: true }).fill("35");
    await page.getByRole("button", { name: "Save" }).click();

    const context = await browser.newContext();
    const peerPage = await context.newPage();
    try {
      await peerPage.goto(`/#/room/${encodeURIComponent(roomId)}`);
      await completeJudgeNameModal(peerPage, "PeerDisjoint");
      await peerPage.getByLabel("Room Password").fill("disjoint-room-pw");
      await peerPage.getByRole("button", { name: "Join", exact: true }).click();
      await openItemGrading(peerPage, "DJ-1");
      await peerPage.getByLabel("PartB", { exact: true }).fill("40");
      await peerPage.getByRole("button", { name: "Save" }).click();
    } finally {
      await context.close();
    }

    const row = page.locator("tbody tr", { hasText: "DJ-1" });
    await expect(row).toContainText("2 / 2");
    await expect(row).toContainText("75");
    await expect(row.locator("td").nth(5)).toHaveText("—");

    await row.getByRole("button", { name: "Compare" }).click();
    await expect(page.getByText("Total Diff: —")).toBeVisible();
    await page.locator("aside").getByRole("button", { name: "Diff" }).click();
    await expect(
      page.getByText("No items currently exceed disagreement thresholds."),
    ).toBeVisible();

    errors.assertNoErrors();
  });
});
