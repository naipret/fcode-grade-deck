import { expect, type Page } from "@playwright/test";

/**
 * Collected runtime errors observed on a Playwright page during an E2E test.
 */
export interface PageErrorCollector {
  pageErrors: string[];
  consoleErrors: string[];
  httpErrors: string[];
  assertNoErrors: () => void;
}

/**
 * Options for creating a grading room through the 3-step Host Setup Wizard.
 */
export interface CreateRoomWizardOptions {
  title: string;
  roomPassword: string;
  hostPassword: string;
  criterionName: string;
  criterionMaxScore?: number;
  criterionMinScore?: number;
  additionalCriteria?: { name: string; maxScore?: number }[];
  rosterCsvPath?: string;
  filePaths?: string[];
  manualItems?: { id: string; name: string; email?: string; tag?: string }[];
  judgesPerItem?: number;
  totalDiffThreshold?: number;
  criterionDiffThreshold?: number;
  diffRowHighlight?: "none" | "total" | "any";
  alertRowHighlight?: "none" | "disqualified" | "fail_and_disqualified";
  passCutoff?: number;
  visibility?: "public" | "blind";
  assignmentMode?: "random" | "manual";
  allowNegativeScores?: boolean;
  allowBlankScores?: boolean;
}

/**
 * Attaches listeners for uncaught page errors, console errors, and failing local HTTP responses.
 *
 * @param page Playwright page instance
 * @param allowedHttpStatuses optional HTTP error codes expected by negative tests
 * @returns collector with an assertion helper
 */
export function attachErrorCollectors(
  page: Page,
  allowedHttpStatuses: readonly number[] = [],
): PageErrorCollector {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const httpErrors: string[] = [];

  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  page.on("console", (message) => {
    if (message.type() === "error") {
      const text = message.text();
      const isAllowedResourceError = allowedHttpStatuses.some((status) =>
        text.includes(`status of ${String(status)}`),
      );
      if (!isAllowedResourceError) {
        consoleErrors.push(text);
      }
    }
  });

  page.on("response", (response) => {
    const url = response.url();
    if (!url.startsWith("http://127.0.0.1:4199")) {
      return;
    }
    const status = response.status();
    if (status >= 400 && !allowedHttpStatuses.includes(status)) {
      httpErrors.push(`${String(status)} ${url}`);
    }
  });

  return {
    pageErrors,
    consoleErrors,
    httpErrors,
    assertNoErrors: (): void => {
      expect(pageErrors, "Expected zero page errors").toEqual([]);
      expect(consoleErrors, "Expected zero console errors").toEqual([]);
      expect(httpErrors, "Expected zero local HTTP errors").toEqual([]);
    },
  };
}

/**
 * Fills and saves the first-visit Judge Name modal when required.
 *
 * @param page Playwright page instance
 * @param displayName judge display name
 */
export async function completeJudgeNameModal(
  page: Page,
  displayName: string,
): Promise<void> {
  const input = page.locator("#dialog-judge-name");
  await expect(input).toBeVisible();
  await input.fill(displayName);
  await page
    .locator("dialog")
    .filter({ has: input })
    .getByRole("button", { name: "Save" })
    .click();
  await expect(input).toBeHidden();
}

/**
 * Creates and launches a room through the 3-step Host Setup Wizard and returns the generated room ID.
 *
 * @param page Playwright page instance
 * @param options room configuration, criteria, and submissions
 * @returns created room identifier
 */
export async function createRoomViaWizard(
  page: Page,
  options: CreateRoomWizardOptions,
): Promise<{ roomId: string }> {
  await page.goto("/#/host");
  await expect(
    page.getByRole("main").getByRole("heading", { name: "Create Room" }),
  ).toBeVisible();

  await page.locator("#host-room-title").fill(options.title);
  await page.locator("#host-room-password").fill(options.roomPassword);
  await page.locator("#host-host-password").fill(options.hostPassword);

  await page.getByRole("button", { name: "Add", exact: true }).click();
  const addCriterionDialog = page.locator("dialog[open]");
  await addCriterionDialog
    .locator("#wizard-criterion-name")
    .fill(options.criterionName);
  if (options.criterionMaxScore !== undefined) {
    await addCriterionDialog
      .locator("#wizard-criterion-max")
      .fill(String(options.criterionMaxScore));
  }
  if (options.criterionMinScore !== undefined) {
    await addCriterionDialog
      .locator("#wizard-criterion-min")
      .fill(String(options.criterionMinScore));
  }
  await addCriterionDialog
    .getByRole("button", { name: "Add", exact: true })
    .click();
  await expect(addCriterionDialog).toHaveCount(0);

  for (const criterion of options.additionalCriteria ?? []) {
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const extraDialog = page.locator("dialog[open]");
    await extraDialog.locator("#wizard-criterion-name").fill(criterion.name);
    if (criterion.maxScore !== undefined) {
      await extraDialog
        .locator("#wizard-criterion-max")
        .fill(String(criterion.maxScore));
    }
    await extraDialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(extraDialog).toHaveCount(0);
  }

  await page.getByRole("button", { name: "Next" }).click();
  await expect(
    page.getByRole("button", { name: "Files", exact: true }),
  ).toBeVisible();

  if (options.rosterCsvPath !== undefined) {
    const datasetInput = page.locator('input[accept=".xlsx,.csv"]');
    await datasetInput.setInputFiles(options.rosterCsvPath);
    const mappingHeading = page.getByRole("heading", {
      name: "Map Submission Columns",
    });
    await expect(mappingHeading).toBeVisible();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(mappingHeading).toBeHidden();
  }

  if (options.filePaths !== undefined && options.filePaths.length > 0) {
    const fileInput = page.locator('input[type="file"][multiple]');
    await fileInput.setInputFiles(options.filePaths);
  }

  if (options.manualItems !== undefined) {
    for (const entry of options.manualItems) {
      await page.getByRole("button", { name: "Add", exact: true }).click();
      const itemDialog = page.locator("dialog[open]");
      await itemDialog.locator("#wizard-submission-id").fill(entry.id);
      await itemDialog.locator("#wizard-submission-name").fill(entry.name);
      if (entry.email !== undefined) {
        await itemDialog.locator("#wizard-submission-email").fill(entry.email);
      }
      if (entry.tag !== undefined) {
        await itemDialog.locator("#wizard-submission-tag").fill(entry.tag);
      }
      await itemDialog
        .getByRole("button", { name: "Add", exact: true })
        .click();
      await expect(itemDialog).toHaveCount(0);
    }
  }

  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("button", { name: "Launch" })).toBeVisible();

  if (options.judgesPerItem !== undefined) {
    await page.locator("#rule-judges").fill(String(options.judgesPerItem));
  }
  if (options.totalDiffThreshold !== undefined) {
    await page
      .locator("#rule-total-diff")
      .fill(String(options.totalDiffThreshold));
  }
  if (options.criterionDiffThreshold !== undefined) {
    await page
      .locator("#rule-criterion-diff")
      .fill(String(options.criterionDiffThreshold));
  }
  const diffRowHighlightSelect = page.locator("#rule-diff-row-highlight");
  await expect(diffRowHighlightSelect).toHaveValue("any");
  if (options.diffRowHighlight !== undefined) {
    await diffRowHighlightSelect.selectOption(options.diffRowHighlight);
  }
  const alertRowHighlightSelect = page.locator("#rule-alert-row-highlight");
  await expect(alertRowHighlightSelect).toHaveValue("disqualified");
  if (options.alertRowHighlight !== undefined) {
    await alertRowHighlightSelect.selectOption(options.alertRowHighlight);
  }
  if (options.passCutoff !== undefined) {
    await page.locator("#rule-cutoff").fill(String(options.passCutoff));
  }
  if (options.visibility !== undefined) {
    await page.locator("#rule-visibility").selectOption(options.visibility);
  }
  if (options.assignmentMode !== undefined) {
    await page.locator("#rule-assignment").selectOption(options.assignmentMode);
  }
  if (options.allowNegativeScores !== undefined) {
    await page
      .locator("#rule-negative")
      .selectOption(options.allowNegativeScores ? "allowed" : "disabled");
  }
  if (options.allowBlankScores !== undefined) {
    await page
      .locator("#rule-blank-scores")
      .selectOption(options.allowBlankScores ? "allowed" : "disabled");
  }

  await page.getByRole("button", { name: "Launch" }).click();
  await expect(page).toHaveURL(/#\/room\/[A-Za-z0-9_-]+/);

  const hash = await page.evaluate(() => window.location.hash);
  const match = /#\/room\/([^?]+)/.exec(hash);
  const roomId = match?.[1] !== undefined ? decodeURIComponent(match[1]) : "";
  expect(roomId).toMatch(/^[A-Za-z0-9_-]+$/);
  await expect(
    page.getByRole("heading", { name: options.title }),
  ).toBeVisible();
  return { roomId };
}

/**
 * Opens the grading view for a specific submission row from the room dashboard.
 *
 * @param page Playwright page instance
 * @param itemText unique text inside the target submission row
 */
export async function openItemGrading(
  page: Page,
  itemText: string,
): Promise<void> {
  const row = page.locator("tbody tr", { hasText: itemText });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Grade" }).click();
}
