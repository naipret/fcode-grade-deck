import type ExcelJS from "exceljs";
import { toErrorMessage } from "../../util/GuardHelper";
import {
  loadXlsxWorkbook,
  parseLoadedXlsxWorkbook,
  parseTabularBytes,
} from "../../util/TabularParser";

/**
 * Preloaded tabular spreadsheet or CSV payload ready for column mapping.
 */
export interface LoadedTabularSource {
  readonly fileName: string;
  readonly bytes: Uint8Array | null;
  readonly workbook: ExcelJS.Workbook | null;
  readonly sheetNames: string[];
  readonly initialSheetName: string;
  readonly initialHeaders: string[];
  readonly initialRows: Record<string, string>[];
  readonly initialError: string | null;
}

/**
 * Loads an uploaded CSV or Excel file into an inspectable tabular source for column-mapping modals.
 *
 * @param file uploaded spreadsheet or CSV file
 * @returns preloaded tabular source with detected worksheets and initial row preview
 * @throws Error when the file cannot be read or contains no worksheets
 */
export async function loadTabularFileForImport(
  file: File,
): Promise<LoadedTabularSource> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isCsv = file.name.trim().toLowerCase().endsWith(".csv");

  if (isCsv) {
    const parsed = await parseTabularBytes(bytes, file.name, { headerRow: 1 });
    return {
      fileName: file.name,
      bytes,
      workbook: null,
      sheetNames: [],
      initialSheetName: "",
      initialHeaders: parsed.headers,
      initialRows: parsed.rows,
      initialError: null,
    };
  }

  const workbook = await loadXlsxWorkbook(bytes);
  const sheetNames = workbook.worksheets.map((sheet) => sheet.name);
  if (sheetNames.length === 0) {
    throw new Error("The spreadsheet contains no worksheets.");
  }
  const initialSheetName = sheetNames[0] ?? "";
  try {
    const parsed = parseLoadedXlsxWorkbook(workbook, {
      sheetName: initialSheetName,
      headerRow: 1,
    });
    return {
      fileName: file.name,
      bytes: null,
      workbook,
      sheetNames,
      initialSheetName,
      initialHeaders: parsed.headers,
      initialRows: parsed.rows,
      initialError: null,
    };
  } catch (parseError: unknown) {
    return {
      fileName: file.name,
      bytes: null,
      workbook,
      sheetNames,
      initialSheetName,
      initialHeaders: [],
      initialRows: [],
      initialError: toErrorMessage(parseError),
    };
  }
}
