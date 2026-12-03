import type ExcelJS from "exceljs";

interface ExcelJsConstructorContainer {
  Workbook?: new () => ExcelJS.Workbook;
  default?: {
    Workbook?: new () => ExcelJS.Workbook;
  };
}

/**
 * Creates a fresh ExcelJS Workbook across both Node ESM and browser Vite bundles.
 *
 * @returns initialized ExcelJS Workbook instance
 * @throws Error when the ExcelJS Workbook constructor cannot be resolved
 */
export async function createExcelWorkbook(): Promise<ExcelJS.Workbook> {
  const module = await import("exceljs");
  const container = module as unknown as ExcelJsConstructorContainer;
  if (typeof container.Workbook === "function") {
    return new container.Workbook();
  }
  if (
    container.default !== undefined &&
    typeof container.default.Workbook === "function"
  ) {
    return new container.default.Workbook();
  }
  throw new Error("Unable to resolve ExcelJS Workbook constructor.");
}
