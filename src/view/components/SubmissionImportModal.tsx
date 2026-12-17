import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, ReactElement, SyntheticEvent } from "react";
import type { ColumnMapping, SubmissionItem } from "../../model/DomainTypes";
import {
  extractSelectedFolderName,
  filterDirectFolderFiles,
  matchFolderFilesByReference,
} from "../../util/FilenameMatcher";
import { toErrorMessage } from "../../util/GuardHelper";
import {
  countSubmissionDuplicates,
  mergeImportedSubmissions,
  type ImportDuplicateMode,
} from "../../util/ImportMergeHelper";
import {
  buildItemsFromRows,
  inferColumnMapping,
  parseLoadedXlsxWorkbook,
  parseTabularBytes,
} from "../../util/TabularParser";
import { HelpTooltip } from "./HelpTooltip";
import { ModalDialog } from "./ModalDialog";
import type { LoadedTabularSource } from "./TabularImportHelper";

/**
 * Output produced when a host applies submission column mapping and duplicate handling.
 */
export interface SubmissionImportResult {
  readonly fileName: string;
  readonly items: SubmissionItem[];
  readonly mergedItems: SubmissionItem[];
  readonly affectedItemIds: ReadonlySet<string>;
  readonly duplicateMode: ImportDuplicateMode;
  readonly addedCount: number;
  readonly overwrittenCount: number;
  readonly copiedCount: number;
  readonly skippedCount: number;
  readonly mapping: ColumnMapping;
  readonly folderSelected: boolean;
  readonly matchedFilesByItemId: ReadonlyMap<string, File>;
}

/**
 * Props for the shared submission spreadsheet import and column-mapping modal.
 */
export interface SubmissionImportModalProps {
  readonly source: LoadedTabularSource | null;
  readonly idPrefix?: string;
  readonly existingItems?: readonly SubmissionItem[];
  readonly externalError?: string | null;
  readonly isBusy?: boolean;
  readonly onApply: (result: SubmissionImportResult) => void | Promise<void>;
  readonly onClose: () => void;
}

function createEmptySubmissionMapping(): ColumnMapping {
  return {
    id: "",
    name: "",
    email: "",
    tag: "",
    externalUrl: "",
    fileReference: "",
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
 * Renders the shared submission column-mapping modal with worksheet selection, header-row detection, duplicate handling, and optional folder matching.
 *
 * @param props loaded tabular source, existing items, busy flag, and apply or close handlers
 * @returns submission import modal element
 */
export function SubmissionImportModal({
  source,
  idPrefix = "submission",
  existingItems = [],
  externalError = null,
  isBusy = false,
  onApply,
  onClose,
}: SubmissionImportModalProps): ReactElement {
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
  const [mapping, setMapping] = useState<ColumnMapping>(() =>
    source !== null && source.initialHeaders.length > 0
      ? inferColumnMapping(source.initialHeaders)
      : createEmptySubmissionMapping(),
  );
  const [duplicateMode, setDuplicateMode] =
    useState<ImportDuplicateMode>("skip");
  const [folderFiles, setFolderFiles] = useState<File[]>([]);
  const [folderName, setFolderName] = useState<string>("");
  const [folderSelected, setFolderSelected] = useState<boolean>(false);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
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
        ? inferColumnMapping(source.initialHeaders)
        : createEmptySubmissionMapping(),
    );
    setDuplicateMode("skip");
    setFolderFiles([]);
    setFolderName("");
    setFolderSelected(false);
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

  const handleFolderInputRef = (node: HTMLInputElement | null): void => {
    folderInputRef.current = node;
    if (node !== null) {
      node.setAttribute("webkitdirectory", "");
      node.setAttribute("directory", "");
    }
  };

  const parsedItems = useMemo((): SubmissionItem[] => {
    if (source === null || modalError !== null || rows.length === 0) {
      return [];
    }
    return buildItemsFromRows(rows, mapping);
  }, [mapping, modalError, rows, source]);

  const duplicateCount = useMemo(
    () => countSubmissionDuplicates(existingItems, parsedItems),
    [existingItems, parsedItems],
  );

  const mergedPreview = useMemo(
    () => mergeImportedSubmissions(existingItems, parsedItems, duplicateMode),
    [duplicateMode, existingItems, parsedItems],
  );

  const folderMatchPreview = useMemo(() => {
    if (
      source === null ||
      mapping.fileReference.length === 0 ||
      !folderSelected
    ) {
      return null;
    }
    const previewItems = mergedPreview.affectedItems;
    const referencedCount = previewItems.filter(
      (item) => item.fileReference.trim().length > 0,
    ).length;
    const result = matchFolderFilesByReference(previewItems, folderFiles);
    return {
      matchedCount: result.matched.length,
      referencedCount,
    };
  }, [
    folderFiles,
    folderSelected,
    mapping.fileReference.length,
    mergedPreview.affectedItems,
    source,
  ]);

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
      setMapping(inferColumnMapping(parsed.headers));
    } catch (error: unknown) {
      setModalError(toErrorMessage(error));
      setHeaders([]);
      setRows([]);
    } finally {
      setIsReparsing(false);
    }
  };

  const handleFolderSelected = (event: ChangeEvent<HTMLInputElement>): void => {
    const fileList = event.target.files;
    if (fileList === null || fileList.length === 0) {
      return;
    }
    const rawFiles = Array.from(fileList);
    event.target.value = "";
    const directFiles = filterDirectFolderFiles(rawFiles);
    const selectedName = extractSelectedFolderName(rawFiles);
    setFolderFiles(directFiles);
    setFolderName(selectedName);
    setFolderSelected(true);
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
    const items = buildItemsFromRows(rows, mapping);
    const merged = mergeImportedSubmissions(
      existingItems,
      items,
      duplicateMode,
    );
    const matchedFilesByItemId = new Map<string, File>();
    if (mapping.fileReference.length > 0 && folderSelected) {
      const matched = matchFolderFilesByReference(
        merged.affectedItems,
        folderFiles,
      );
      for (const pair of matched.matched) {
        if (!matchedFilesByItemId.has(pair.itemId)) {
          matchedFilesByItemId.set(pair.itemId, pair.file);
        }
      }
    }
    void onApply({
      fileName: source.fileName,
      items,
      mergedItems: merged.items,
      affectedItemIds: new Set(merged.affectedItems.map((item) => item.id)),
      duplicateMode,
      addedCount: merged.addedCount,
      overwrittenCount: merged.overwrittenCount,
      copiedCount: merged.copiedCount,
      skippedCount: merged.skippedCount,
      mapping,
      folderSelected,
      matchedFilesByItemId,
    });
  };

  const isOpen = source !== null;

  return (
    <ModalDialog
      open={isOpen}
      title="Map Submission Columns"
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
                ["id", "ID"],
                ["name", "Name"],
                ["email", "Email"],
                ["tag", "Tag"],
                ["externalUrl", "External URL"],
                ["fileReference", "File Reference"],
              ] as const
            ).map(([fieldKey, label]) => {
              const selectId =
                idPrefix === "submission"
                  ? `map-${fieldKey}`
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
                      const nextValue = event.target.value;
                      setMapping((prev) => ({
                        ...prev,
                        [fieldKey]: nextValue,
                      }));
                      if (
                        fieldKey === "fileReference" &&
                        nextValue.length === 0
                      ) {
                        setFolderFiles([]);
                        setFolderName("");
                        setFolderSelected(false);
                      }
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

          {mapping.fileReference.length > 0 && (
            <div className="form-control border-t border-base-300 pt-3">
              <input
                ref={handleFolderInputRef}
                id={`${idPrefix}-folder-input`}
                type="file"
                multiple
                className="hidden"
                onChange={handleFolderSelected}
              />
              <label className="label py-1">
                <span className="label-text text-xs inline-flex items-center gap-1">
                  Attachment Folder
                  <HelpTooltip text="Optional folder containing files listed in the mapped File Reference column." />
                </span>
              </label>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-base-300 bg-base-100 px-3 py-2">
                <div className="min-w-0 flex-1 text-xs">
                  {!folderSelected ? (
                    <span className="opacity-60">
                      Optional. Leave empty to keep file names only.
                    </span>
                  ) : (
                    <div className="space-y-0.5">
                      <div className="font-mono truncate">
                        {folderName.length > 0
                          ? `${folderName} (${String(folderFiles.length)} files)`
                          : `${String(folderFiles.length)} files selected`}
                      </div>
                      {folderMatchPreview !== null && (
                        <div className="text-primary">
                          Matched {folderMatchPreview.matchedCount} of{" "}
                          {folderMatchPreview.referencedCount} file references.
                        </div>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {folderSelected && (
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      onClick={() => {
                        setFolderFiles([]);
                        setFolderName("");
                        setFolderSelected(false);
                      }}
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-xs btn-outline"
                    onClick={() => {
                      folderInputRef.current?.click();
                    }}
                  >
                    {folderSelected ? "Change" : "Choose Folder"}
                  </button>
                </div>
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
