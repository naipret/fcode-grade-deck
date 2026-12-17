import type { Rubric, SubmissionItem } from "../../model/DomainTypes";
import {
  buildRubricWorkbookBytes,
  buildSubmissionsWorkbookBytes,
  serializeRubricCsv,
  serializeSubmissionsCsv,
} from "../../util/TabularParser";

const XLSX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const CSV_MIME_TYPE = "text/csv;charset=utf-8";

/**
 * Triggers a browser file download from raw binary bytes.
 *
 * @param bytes binary payload to save
 * @param fileName target download file name
 * @param mimeType MIME type assigned to the generated blob
 */
export function downloadBinaryFile(
  bytes: Uint8Array,
  fileName: string,
  mimeType: string,
): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/**
 * Triggers a browser file download from UTF-8 text content.
 *
 * @param content text payload to save
 * @param fileName target download file name
 * @param mimeType MIME type assigned to the generated blob
 */
export function downloadTextFile(
  content: string,
  fileName: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/**
 * Exports a rubric as either an Excel workbook or a CSV file.
 *
 * @param rubric rubric definition to export
 * @param format target tabular file format
 * @param baseName file name stem without extension
 */
export async function exportRubricTabular(
  rubric: Rubric,
  format: "xlsx" | "csv",
  baseName = "rubric",
): Promise<void> {
  if (format === "xlsx") {
    const bytes = await buildRubricWorkbookBytes(rubric);
    downloadBinaryFile(bytes, `${baseName}.xlsx`, XLSX_MIME_TYPE);
    return;
  }
  downloadTextFile(
    serializeRubricCsv(rubric),
    `${baseName}.csv`,
    CSV_MIME_TYPE,
  );
}

/**
 * Exports submission items as either an Excel workbook or a CSV file.
 *
 * @param items submission items to export
 * @param format target tabular file format
 * @param baseName file name stem without extension
 */
export async function exportSubmissionsTabular(
  items: readonly SubmissionItem[],
  format: "xlsx" | "csv",
  baseName = "submissions",
): Promise<void> {
  if (format === "xlsx") {
    const bytes = await buildSubmissionsWorkbookBytes([...items]);
    downloadBinaryFile(bytes, `${baseName}.xlsx`, XLSX_MIME_TYPE);
    return;
  }
  downloadTextFile(
    serializeSubmissionsCsv([...items]),
    `${baseName}.csv`,
    CSV_MIME_TYPE,
  );
}
