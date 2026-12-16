import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  attachErrorCollectors,
  completeJudgeNameModal,
  createRoomViaWizard,
  openItemGrading,
} from "./helpers/appActions";
import {
  createMediaFixtures,
  type GeneratedMediaFixtures,
} from "./helpers/mediaFixtures";

test.describe("Media preview matrix", () => {
  let fixtures: GeneratedMediaFixtures;
  let rosterCsvPath: string;

  test.beforeAll(async () => {
    fixtures = await createMediaFixtures();
    rosterCsvPath = join(fixtures.directory, "roster.csv");
    const rows = [
      "ID,Name,Email,Tag,External URL,File Reference",
      "ITEM-01,Sample PDF,p1@example.com,pdf,,01_sample.pdf",
      "ITEM-02,Sample DOCX,p2@example.com,docx,,02_sample.docx",
      "ITEM-03,Sample XLSX,p3@example.com,xlsx,,03_sample.xlsx",
      "ITEM-04,Sample CSV,p4@example.com,csv,,04_sample.csv",
      "ITEM-05,Sample PNG,p5@example.com,png,,05_sample.png",
      "ITEM-06,Sample SVG,p6@example.com,svg,,06_sample.svg",
      "ITEM-07,Sample WAV,p7@example.com,wav,,07_sample.wav",
      "ITEM-08,Sample WEBM,p8@example.com,webm,,08_sample.webm",
      "ITEM-09,Sample TS,p9@example.com,ts,,09_sample.ts",
      "ITEM-10,Sample HTML,p10@example.com,html,,10_sample.html",
      "ITEM-11,Sample ZIP,p11@example.com,zip,,11_sample.zip",
      "ITEM-12,Sample PPTX,p12@example.com,pptx,,12_sample.pptx",
      "ITEM-13,Google Doc Link,p13@example.com,link,https://docs.google.com/document/d/1e2eTestDocId123/edit,",
    ];
    writeFileSync(rosterCsvPath, rows.join("\n"), "utf8");
  });

  test.afterAll(() => {
    fixtures.cleanup();
  });

  test("renders all supported media formats and external embeds without runtime errors", async ({
    page,
  }) => {
    const errors = attachErrorCollectors(page);
    const workerResponses: { url: string; contentType: string }[] = [];

    page.on("response", (response) => {
      if (response.url().includes("pdf.worker")) {
        workerResponses.push({
          url: response.url(),
          contentType: response.headers()["content-type"] ?? "",
        });
      }
    });

    await page.goto("/");
    await completeJudgeNameModal(page, "Media Host");

    await createRoomViaWizard(page, {
      title: "Media Matrix Room",
      roomPassword: "room-pass",
      hostPassword: "host-pass",
      criterionName: "Quality",
      criterionMaxScore: 10,
      rosterCsvPath,
      filePaths: fixtures.allFilePaths,
    });

    const cancelAndReturn = async (): Promise<void> => {
      await page.getByRole("button", { name: "Cancel" }).click();
      await expect(
        page.getByRole("heading", { name: "Media Matrix Room" }),
      ).toBeVisible();
    };

    await openItemGrading(page, "ITEM-01");
    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(2);
    const pdfCanvas = page.locator("canvas").first();
    await expect(pdfCanvas).toBeVisible();
    const canvasDims = await pdfCanvas.evaluate((el) => ({
      width: (el as HTMLCanvasElement).width,
      height: (el as HTMLCanvasElement).height,
    }));
    expect(canvasDims.width).toBeGreaterThan(0);
    expect(canvasDims.height).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Next" }).first().click();
    await expect(page.getByText("Page 2 of 2")).toBeVisible();
    const secondCanvas = page.locator("canvas").nth(1);
    await expect
      .poll(async () =>
        secondCanvas.evaluate((el) => (el as HTMLCanvasElement).width),
      )
      .toBeGreaterThan(0);
    await page.waitForTimeout(300);
    await expect(page.getByText("Page 2 of 2")).toBeVisible();
    await page.getByRole("button", { name: "Prev" }).first().click();
    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    const scrollContainer = page.getByRole("region", { name: "PDF pages" });
    await scrollContainer.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      el.dispatchEvent(new Event("scroll"));
    });
    await expect(page.getByText("Page 2 of 2")).toBeVisible();
    await scrollContainer.evaluate((el) => {
      el.scrollTop = 0;
      el.dispatchEvent(new Event("scroll"));
    });
    await expect(page.getByText("Page 1 of 2")).toBeVisible();
    expect(workerResponses.length).toBeGreaterThan(0);
    expect(workerResponses[0]?.contentType).toContain("javascript");
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-02");
    await expect(page.getByText("E2E Word Document Heading")).toBeVisible();
    await expect(
      page.getByText("Sample paragraph for docx preview"),
    ).toBeVisible();
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-03");
    await expect(page.getByRole("cell", { name: "Alice" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "95" })).toBeVisible();
    await page.getByRole("tab", { name: "Summary" }).click();
    await expect(page.getByRole("cell", { name: "Average" })).toBeVisible();
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-04");
    await expect(
      page.getByRole("cell", { name: "Alice, Nguyen" }),
    ).toBeVisible();
    await expect(page.getByRole("cell", { name: "Lead" })).toBeVisible();
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-05");
    const pngImg = page.locator('img[alt*="Sample PNG"]');
    await expect(pngImg).toBeVisible();
    const pngLoaded = await pngImg.evaluate((el) => {
      const img = el as HTMLImageElement;
      return img.complete && img.naturalWidth > 0;
    });
    expect(pngLoaded).toBe(true);
    await page.getByRole("button", { name: "+" }).click();
    await expect(page.getByRole("button", { name: "125%" })).toBeVisible();
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-06");
    const svgImg = page.locator('img[alt*="Sample SVG"]');
    await expect(svgImg).toBeVisible();
    const svgLoaded = await svgImg.evaluate((el) => {
      const img = el as HTMLImageElement;
      return img.complete && img.naturalWidth > 0;
    });
    expect(svgLoaded).toBe(true);
    await expect(page.getByRole("link", { name: "Open" })).toHaveCount(0);
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-07");
    const audioEl = page.locator("audio");
    await expect(audioEl).toBeVisible();
    await expect
      .poll(async () =>
        audioEl.evaluate((el) => (el as HTMLAudioElement).readyState),
      )
      .toBeGreaterThanOrEqual(1);
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-08");
    const videoEl = page.locator("video");
    await expect(videoEl).toBeVisible();
    await expect
      .poll(async () =>
        videoEl.evaluate((el) => (el as HTMLVideoElement).readyState),
      )
      .toBeGreaterThanOrEqual(1);
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-09");
    await expect(
      page.getByText("export const score: number = 10;"),
    ).toBeVisible();
    await expect(page.locator("video")).toHaveCount(0);
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-10");
    await expect(page.getByText("Safe Preview")).toBeVisible();
    await expect(page.getByRole("link", { name: "Open" })).toHaveCount(0);
    const xssFlag = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__xss,
    );
    expect(xssFlag).toBeUndefined();
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-11");
    await expect(page.getByText("README.md")).toBeVisible();
    await expect(page.getByText("src/main.ts")).toBeVisible();
    await expect(page.getByText("nested/data.json")).toBeVisible();
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-12");
    await expect(
      page.getByText("Inline preview is unavailable for this file format."),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Download File" }),
    ).toBeVisible();
    await cancelAndReturn();

    await openItemGrading(page, "ITEM-13");
    const iframe = page.locator(
      'iframe[src="https://docs.google.com/document/d/1e2eTestDocId123/preview"]',
    );
    await expect(iframe).toBeVisible();
    await cancelAndReturn();

    errors.assertNoErrors();
  });
});
