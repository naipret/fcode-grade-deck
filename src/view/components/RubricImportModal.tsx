import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement, SyntheticEvent } from "react";
import type {
  Criterion,
  RubricColumnMapping,
  RubricRescaleMode,
} from "../../model/DomainTypes";
import { toErrorMessage } from "../../util/GuardHelper";
import {
  countCriterionDuplicates,
  mergeImportedCriteria,
  type ImportDuplicateMode,
} from "../../util/ImportMergeHelper";
import {
  buildRubricFromRows,
  inferRubricColumnMapping,
  parseLoadedXlsxWorkbook,
  parseTabularBytes,
} from "../../util/TabularParser";
import { ModalDialog } from "./ModalDialog";
import type { LoadedTabularSource } from "./TabularImportHelper";

/**
 * Output produced when a host applies rubric column mapping and duplicate handling.
 */
export interface RubricImportResult {
  readonly fileName: string;
  readonly criteria: Criterion[];
  readonly duplicateMode: ImportDuplicateMode;
  readonly rescaleMode?: RubricRescaleMode;
  readonly addedCount: number;
  readonly overwrittenCount: number;
  readonly copiedCount: number;
  readonly skippedCount: number;
}

/**
 * Props for the shared rubric spreadsheet import and column-mapping modal.
 */
export interface RubricImportModalProps {
  readonly source: LoadedTabularSource | null;
  readonly existingCriteria?: readonly Criterion[];
  readonly scoredCriterionIds?: ReadonlySet<string>;
  readonly idPrefix?: string;
  readonly externalError?: string | null;
  readonly isBusy?: boolean;
  readonly onApply: (result: RubricImportResult) => void | Promise<void>;
  readonly onClose: () => void;
}

function createEmptyRubricMapping(): RubricColumnMapping {
  return {
    category: "",
    name: "",
    description: "",
    notes: "",
    maxScore: "",
    minScore: "",
  };
}

function parseHeaderRowInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return null;
  }
  return parsed;
}

/**
 * Renders the shared rubric column-mapping modal with worksheet selection, header-row detection, duplicate handling, and optional score rescaling.
 *
 * @param props loaded tabular source, existing criteria, scored criterion IDs, busy flag, and apply or close handlers
 * @returns rubric import modal element
 */
export function RubricImportModal({
  source,
  existingCriteria = [],
  scoredCriterionIds,
  idPrefix = "rubric",
  externalError = null,
  isBusy = false,
  onApply,
  onClose,
}: RubricImportModalProps): ReactElement {
  const [trackedSource, setTrackedSource] =
    useState<LoadedTabularSource | null>(source);
  const [sheetName, setSheetName] = useState<string>(
    source?.initialSheetName ?? "",
  );
  const [headerRowInput, setHeaderRowInput] = useState<string>("1");
  const [modalError, setModalError] = useState<string | null>(
    source?.initialError ?? null,
  );
  const [isReparsing, setIsReparsing] = useState<boolean>(false);
  const [headers, setHeaders] = useState<string[]>(
    source?.initialHeaders ?? [],
  );
  const [rows, setRows] = useState<Record<string, string>[]>(
    source?.initialRows ?? [],
  );
  const [mapping, setMapping] = useState<RubricColumnMapping>(() =>
    source !== null && source.initialHeaders.length > 0
      ? inferRubricColumnMapping(source.initialHeaders)
      : createEmptyRubricMapping(),
  );
  const [duplicateMode, setDuplicateMode] =
    useState<ImportDuplicateMode>("skip");
  const [rescaleMode, setRescaleMode] = useState<RubricRescaleMode>("scale");

  const reparseTimerRef = useRef<number | null>(null);

  if (source !== trackedSource) {
    setTrackedSource(source);
    setSheetName(source?.initialSheetName ?? "");
    setHeaderRowInput("1");
    setModalError(source?.initialError ?? null);
    setIsReparsing(false);
    setHeaders(source?.initialHeaders ?? []);
    setRows(source?.initialRows ?? []);
    setMapping(
      source !== null && source.initialHeaders.length > 0
        ? inferRubricColumnMapping(source.initialHeaders)
        : createEmptyRubricMapping(),
    );
    setDuplicateMode("skip");
    setRescaleMode("scale");
  }

  useEffect(() => {
    return (): void => {
      if (reparseTimerRef.current !== null) {
        window.clearTimeout(reparseTimerRef.current);
      }
    };
  }, []);

  const clearReparseTimer = (): void => {
    if (reparseTimerRef.current !== null) {
      window.clearTimeout(reparseTimerRef.current);
      reparseTimerRef.current = null;
    }
  };

  const previewCriteria = useMemo((): Criterion[] => {
    if (source === null || modalError !== null || rows.length === 0) {
      return [];
    }
    try {
      return buildRubricFromRows(rows, mapping).criteria;
    } catch {
      return [];
    }
  }, [mapping, modalError, rows, source]);

  const duplicateCount = useMemo(
    () => countCriterionDuplicates(existingCriteria, previewCriteria),
    [existingCriteria, previewCriteria],
  );

  const mergedPreview = useMemo(
    () =>
      mergeImportedCriteria(existingCriteria, previewCriteria, duplicateMode),
    [duplicateMode, existingCriteria, previewCriteria],
  );

  const showRescaleSelector =
    duplicateCount > 0 &&
    duplicateMode === "overwrite" &&
    scoredCriterionIds !== undefined &&
    mergedPreview.boundsChangedCriterionIds.some((id) =>
      scoredCriterionIds.has(id),
    );

  const reparsePreview = async (
    targetSource: LoadedTabularSource,
    nextSheet: string,
    headerRowText: string,
  ): Promise<void> => {
    const headerRow = parseHeaderRowInput(headerRowText);
    if (headerRow === null) {
      setModalError("Header row must be a whole number of at least 1.");
      setHeaders([]);
      setRows([]);
      setIsReparsing(false);
      return;
    }
    try {
      const parsed =
        targetSource.workbook !== null
          ? parseLoadedXlsxWorkbook(targetSource.workbook, {
              sheetName: nextSheet,
              headerRow,
            })
          : await parseTabularBytes(
              targetSource.bytes ?? new Uint8Array(),
              targetSource.fileName,
              { headerRow },
            );
      setModalError(null);
      setHeaders(parsed.headers);
      setRows(parsed.rows);
      setMapping(inferRubricColumnMapping(parsed.headers));
    } catch (error: unknown) {
      setModalError(toErrorMessage(error));
      setHeaders([]);
      setRows([]);
    } finally {
      setIsReparsing(false);
    }
  };

  const handleClose = (): void => {
    clearReparseTimer();
    setIsReparsing(false);
    onClose();
  };

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (source === null || modalError !== null || isBusy) {
      return;
    }
    try {
      const parsed = buildRubricFromRows(rows, mapping);
      const merged = mergeImportedCriteria(
        existingCriteria,
        parsed.criteria,
        duplicateMode,
      );
      const needsRescale =
        duplicateCount > 0 &&
        duplicateMode === "overwrite" &&
        scoredCriterionIds !== undefined &&
        merged.boundsChangedCriterionIds.some((id) =>
          scoredCriterionIds.has(id),
        );
      void onApply({
        fileName: source.fileName,
        criteria: merged.criteria,
        duplicateMode,
        ...(needsRescale ? { rescaleMode } : {}),
        addedCount: merged.addedCount,
        overwrittenCount: merged.overwrittenCount,
        copiedCount: merged.copiedCount,
        skippedCount: merged.skippedCount,
      });
    } catch (error: unknown) {
      setModalError(toErrorMessage(error));
    }
  };

  const isOpen = source !== null;

  return (
    <ModalDialog
      open={isOpen}
      title="Map Rubric Columns"
      subtitle={`Review detected spreadsheet columns for ${String(rows.length)} imported rows.`}
      maxWidthClass="max-w-lg"
      onClose={handleClose}
    >
      {source !== null && (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {source.sheetNames.length >= 2 && (
              <div className="form-control">
                <label
                  htmlFor={`${idPrefix}-worksheet-select`}
                  className="label py-1"
                >
                  <span className="label-text text-xs">Worksheet</span>
                </label>
                <select
                  id={`${idPrefix}-worksheet-select`}
                  className="select select-bordered select-sm w-full"
                  value={sheetName}
                  onChange={(event) => {
                    const nextSheet = event.target.value;
                    setSheetName(nextSheet);
                    clearReparseTimer();
                    setIsReparsing(true);
                    void reparsePreview(source, nextSheet, headerRowInput);
                  }}
                >
                  {source.sheetNames.map((entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="form-control">
              <label
                htmlFor={`${idPrefix}-header-row-input`}
                className="label py-1"
              >
                <span className="label-text text-xs">Header Row</span>
              </label>
              <input
                id={`${idPrefix}-header-row-input`}
                type="number"
                min={1}
                step={1}
                className="input input-bordered input-sm w-full"
                value={headerRowInput}
                onChange={(event) => {
                  const nextValue = event.target.value;
                  setHeaderRowInput(nextValue);
                  setIsReparsing(true);
                  clearReparseTimer();
                  reparseTimerRef.current = window.setTimeout(() => {
                    reparseTimerRef.current = null;
                    void reparsePreview(source, sheetName, nextValue);
                  }, 150);
                }}
              />
            </div>
          </div>

          {(modalError !== null || externalError !== null) && (
            <div role="alert" className="alert alert-error text-xs py-2">
              <span>{modalError ?? externalError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(
              [
                ["category", "Category"],
                ["name", "Name"],
                ["description", "Description"],
                ["notes", "Notes"],
                ["maxScore", "Max Score"],
                ["minScore", "Min Score"],
              ] as const
            ).map(([fieldKey, label]) => {
              const selectId =
                idPrefix === "rubric"
                  ? `map-rubric-${fieldKey}`
                  : `${idPrefix}-map-${fieldKey}`;
              return (
                <div key={fieldKey} className="form-control">
                  <label htmlFor={selectId} className="label py-1">
                    <span className="label-text text-xs">{label}</span>
                  </label>
                  <select
                    id={selectId}
                    className="select select-bordered select-sm w-full"
                    value={mapping[fieldKey]}
                    onChange={(event) => {
                      setMapping((prev) => ({
                        ...prev,
                        [fieldKey]: event.target.value,
                      }));
                    }}
                  >
                    <option value="">Unmapped</option>
                    {headers.map((header) => (
                      <option key={header} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>

          {duplicateCount > 0 && (
            <div className="form-control border-t border-base-300 pt-3">
              <div className="flex items-center justify-between gap-2 pb-1">
                <label
                  htmlFor={`${idPrefix}-duplicate-mode`}
                  className="label-text text-xs font-medium"
                >
                  Duplicate Handling
                </label>
                <span className="text-xs text-warning font-medium tabular-nums">
                  {duplicateCount}{" "}
                  {duplicateCount === 1
                    ? "duplicate found"
                    : "duplicates found"}
                </span>
              </div>
              <select
                id={`${idPrefix}-duplicate-mode`}
                className="select select-bordered select-sm w-full"
                value={duplicateMode}
                onChange={(event) => {
                  setDuplicateMode(event.target.value as ImportDuplicateMode);
                }}
              >
                <option value="skip">Skip duplicates</option>
                <option value="overwrite">Overwrite existing</option>
                <option value="copy">Keep as copy</option>
              </select>
            </div>
          )}

          {showRescaleSelector && (
            <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 space-y-2">
              <div className="text-xs font-semibold">
                Adjust Existing Scores
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex items-start gap-2 p-2 rounded-md border border-base-300 bg-base-100 cursor-pointer hover:bg-base-200/50">
                  <input
                    type="radio"
                    name={`${idPrefix}-rescale-mode`}
                    className="radio radio-primary radio-xs mt-0.5"
                    checked={rescaleMode === "scale"}
                    onChange={() => {
                      setRescaleMode("scale");
                    }}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">
                      Scale proportionally
                    </div>
                    <div className="text-xs opacity-75">
                      Map existing scores proportionally into the updated
                      bounds.
                    </div>
                  </div>
                </label>
                <label className="flex items-start gap-2 p-2 rounded-md border border-base-300 bg-base-100 cursor-pointer hover:bg-base-200/50">
                  <input
                    type="radio"
                    name={`${idPrefix}-rescale-mode`}
                    className="radio radio-primary radio-xs mt-0.5"
                    checked={rescaleMode === "clamp"}
                    onChange={() => {
                      setRescaleMode("clamp");
                    }}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">
                      Clamp to new bounds
                    </div>
                    <div className="text-xs opacity-75">
                      Keep scores unchanged unless they fall outside the new
                      bounds.
                    </div>
                  </div>
                </label>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={isBusy}
              onClick={handleClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={
                isBusy ||
                isReparsing ||
                modalError !== null ||
                headers.length === 0
              }
            >
              {isBusy ? "Applying..." : "Apply"}
            </button>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}
