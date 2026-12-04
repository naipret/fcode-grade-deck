import type ExcelJS from "exceljs";
import { createExcelWorkbook } from "./ExcelJsHelper";
import { parseCsvText } from "./TabularParser";

/**
 * Maximum data rows rendered per worksheet in inline spreadsheet previews.
 */
export const MAX_PREVIEW_SHEET_ROWS = 200;

/**
 * Maximum columns rendered per worksheet in inline spreadsheet previews.
 */
export const MAX_PREVIEW_SHEET_COLUMNS = 50;

/**
 * Represents one parsed and bounded worksheet ready for inline table display.
 */
export interface SpreadsheetPreviewSheet {
  name: string;
  headers: string[];
  rows: string[][];
  totalRowCount: number;
  totalColumnCount: number;
  truncatedRows: boolean;
  truncatedColumns: boolean;
}

/**
 * Parses XLSX or CSV bytes into bounded worksheet previews for fast browser rendering.
 *
 * @param bytes raw spreadsheet file bytes
 * @param fileName attached file name used to distinguish CSV from XLSX
 * @param maxRows maximum data rows to keep per sheet
 * @param maxColumns maximum columns to keep per sheet
 * @returns ordered array of parsed worksheet previews
 * @throws Error when the workbook contains no worksheets or fails to parse
 */
export async function parseSpreadsheetPreview(
  bytes: Uint8Array,
  fileName: string,
  maxRows: number = MAX_PREVIEW_SHEET_ROWS,
  maxColumns: number = MAX_PREVIEW_SHEET_COLUMNS,
  mimeType = "",
): Promise<SpreadsheetPreviewSheet[]> {
  const isCsvFile =
    fileName.trim().toLowerCase().endsWith(".csv") ||
    mimeType.trim().toLowerCase().startsWith("text/csv");
  if (isCsvFile) {
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const matrix = parseCsvText(decoded);
    return [buildSheetFromMatrix("CSV", matrix, maxRows, maxColumns)];
  }

  const workbook = await createExcelWorkbook();
  const bufferCopy = new Uint8Array(bytes.byteLength);
  bufferCopy.set(bytes);
  await workbook.xlsx.load(bufferCopy.buffer);

  if (workbook.worksheets.length === 0) {
    throw new Error("The workbook contains no worksheets.");
  }

  return workbook.worksheets.map((worksheet) =>
    buildSheetFromWorksheet(worksheet, maxRows, maxColumns),
  );
}

function buildSheetFromWorksheet(
  worksheet: ExcelJS.Worksheet,
  maxRows: number,
  maxColumns: number,
): SpreadsheetPreviewSheet {
  const matrix: string[][] = [];
  let totalNonEmptyRows = 0;
  let maxObservedColumns = 0;

  worksheet.eachRow({ includeEmpty: false }, (row) => {
    const values = row.values;
    if (!Array.isArray(values)) {
      return;
    }
    const rawCells = values.slice(1);
    maxObservedColumns = Math.max(maxObservedColumns, rawCells.length);
    totalNonEmptyRows += 1;
    if (matrix.length <= maxRows) {
      const bounded = rawCells
        .slice(0, maxColumns)
        .map((cell) => formatCell(cell));
      matrix.push(bounded);
    }
  });

  const built = buildSheetFromMatrix(
    worksheet.name,
    matrix,
    maxRows,
    maxColumns,
  );
  const totalDataRows = Math.max(0, totalNonEmptyRows - 1);
  return {
    ...built,
    totalRowCount: Math.max(built.totalRowCount, totalDataRows),
    totalColumnCount: Math.max(built.totalColumnCount, maxObservedColumns),
    truncatedRows: built.truncatedRows || totalDataRows > maxRows,
    truncatedColumns: built.truncatedColumns || maxObservedColumns > maxColumns,
  };
}

function buildSheetFromMatrix(
  name: string,
  matrix: string[][],
  maxRows: number,
  maxColumns: number,
): SpreadsheetPreviewSheet {
  if (matrix.length === 0) {
    return {
      name,
      headers: [],
      rows: [],
      totalRowCount: 0,
      totalColumnCount: 0,
      truncatedRows: false,
      truncatedColumns: false,
    };
  }

  const headerRow = matrix[0] ?? [];
  const dataMatrix = matrix.slice(1);
  let rawColumnCount = headerRow.length;
  for (const row of dataMatrix) {
    if (row.length > rawColumnCount) {
      rawColumnCount = row.length;
    }
  }
  const columnCount = Math.min(rawColumnCount, maxColumns);
  const headers = Array.from({ length: columnCount }, (_, index) => {
    const candidate = (headerRow[index] ?? "").trim();
    return candidate.length > 0 ? candidate : `Column ${String(index + 1)}`;
  });

  const rows = dataMatrix
    .slice(0, maxRows)
    .map((row) =>
      Array.from({ length: columnCount }, (_, index) => row[index] ?? ""),
    );

  return {
    name,
    headers,
    rows,
    totalRowCount: dataMatrix.length,
    totalColumnCount: rawColumnCount,
    truncatedRows: dataMatrix.length > maxRows,
    truncatedColumns: rawColumnCount > maxColumns,
  };
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "object") {
    return formatObjectCell(value as Record<string, unknown>);
  }
  return "";
}

function formatObjectCell(record: Record<string, unknown>): string {
  if (typeof record.text === "string") {
    return record.text.trim();
  }
  if (typeof record.hyperlink === "string") {
    return record.hyperlink.trim();
  }
  if (Array.isArray(record.richText)) {
    return record.richText
      .map((part) => {
        if (typeof part === "object" && part !== null) {
          const textValue = (part as Record<string, unknown>).text;
          return typeof textValue === "string" ? textValue : "";
        }
        return "";
      })
      .join("")
      .trim();
  }
  if (record.result !== undefined) {
    return formatCell(record.result);
  }
  return "";
}
