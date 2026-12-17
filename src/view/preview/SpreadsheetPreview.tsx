import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { toErrorMessage } from "../../util/GuardHelper";
import { parseSpreadsheetPreview } from "../../util/SpreadsheetPreviewHelper";
import type { SpreadsheetPreviewSheet } from "../../util/SpreadsheetPreviewHelper";

interface SpreadsheetPreviewProps {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  blobUrl: string;
}

interface SpreadsheetLoadState {
  bytesRef: Uint8Array;
  status: "ready" | "error";
  sheets: SpreadsheetPreviewSheet[];
  errorMessage: string;
}

/**
 * Renders Excel XLSX and CSV files as bounded, tabbed, scrollable tables.
 *
 * @param props raw spreadsheet bytes, file name, and download blob URL
 * @returns spreadsheet preview table with worksheet switcher
 */
export default function SpreadsheetPreview({
  bytes,
  fileName,
  mimeType,
  blobUrl,
}: SpreadsheetPreviewProps): ReactElement {
  const [loadState, setLoadState] = useState<SpreadsheetLoadState | null>(null);
  const [activeSheetIndex, setActiveSheetIndex] = useState<number>(0);

  useEffect(() => {
    let active = true;

    void parseSpreadsheetPreview(
      bytes,
      fileName,
      undefined,
      undefined,
      mimeType,
    )
      .then((sheets) => {
        if (!active) {
          return;
        }
        setActiveSheetIndex(0);
        setLoadState({
          bytesRef: bytes,
          status: "ready",
          sheets,
          errorMessage: "",
        });
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setLoadState({
          bytesRef: bytes,
          status: "error",
          sheets: [],
          errorMessage: toErrorMessage(error),
        });
      });

    return (): void => {
      active = false;
    };
  }, [bytes, fileName, mimeType]);

  if (loadState?.bytesRef !== bytes) {
    return (
      <div className="flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none flex flex-col items-center justify-center gap-3 p-6 bg-base-200/50">
        <span className="loading loading-spinner loading-md" />
        <p className="text-xs opacity-75">Parsing spreadsheet...</p>
      </div>
    );
  }

  if (loadState.status === "error") {
    return (
      <div className="flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none flex flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-xs text-error">
          Unable to parse {fileName}: {loadState.errorMessage}
        </p>
        <a
          href={blobUrl}
          download={fileName}
          className="btn btn-primary btn-sm"
        >
          Download
        </a>
      </div>
    );
  }

  const activeSheet =
    loadState.sheets[activeSheetIndex] ?? loadState.sheets[0] ?? null;

  if (activeSheet === null) {
    return (
      <div className="p-8 text-center text-xs opacity-70">
        This spreadsheet is empty.
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-base-100">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-1.5 bg-base-200/70 border-b border-base-300 text-xs shrink-0">
        <div
          role="tablist"
          aria-label="Worksheets"
          className="flex items-center gap-1 overflow-x-auto"
        >
          {loadState.sheets.map((sheet, index) => (
            <button
              key={`${sheet.name}-${String(index)}`}
              type="button"
              role="tab"
              aria-selected={index === activeSheetIndex}
              className={`btn btn-xs ${
                index === activeSheetIndex ? "btn-primary" : "btn-ghost"
              }`}
              onClick={() => {
                setActiveSheetIndex(index);
              }}
            >
              {sheet.name}
            </button>
          ))}
        </div>
        <span className="opacity-75 font-mono">
          {activeSheet.rows.length} of {activeSheet.totalRowCount} rows ·{" "}
          {activeSheet.headers.length} columns
        </span>
      </div>

      {(activeSheet.truncatedRows || activeSheet.truncatedColumns) && (
        <div className="px-3.5 py-2 bg-warning/15 border-b border-warning/30 text-xs shrink-0">
          Preview is capped at {activeSheet.rows.length} rows and{" "}
          {activeSheet.headers.length} columns for responsiveness. Download{" "}
          {fileName} to inspect all cells.
        </div>
      )}

      {activeSheet.headers.length === 0 ? (
        <div className="p-8 text-center text-xs opacity-70">
          This worksheet contains no data.
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label={`Spreadsheet preview for ${fileName}, sheet ${activeSheet.name}`}
          className="flex-1 min-h-[220px] max-h-[45vh] lg:min-h-[60vh] lg:max-h-none overflow-auto"
        >
          <table className="table table-xs table-pin-rows table-pin-cols">
            <thead>
              <tr className="bg-base-200">
                <th scope="col" className="w-10 text-right opacity-60">
                  #
                </th>
                {activeSheet.headers.map((header, columnIndex) => (
                  <th
                    key={columnIndex}
                    scope="col"
                    className="whitespace-nowrap font-semibold"
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {activeSheet.rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="hover:bg-base-200/40">
                  <th
                    scope="row"
                    className="text-right font-mono opacity-55 bg-base-100"
                  >
                    {rowIndex + 1}
                  </th>
                  {row.map((cell, cellIndex) => (
                    <td
                      key={cellIndex}
                      className="max-w-xs truncate whitespace-nowrap"
                      title={cell}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
