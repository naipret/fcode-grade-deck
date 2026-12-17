import { useMemo, useRef, useState, type ChangeEvent, type JSX } from "react";
import type { RoomController } from "../../controller/RoomController";
import type {
  Criterion,
  RoomSnapshot,
  Rubric,
  RubricRescaleMode,
} from "../../model/DomainTypes";
import { toErrorMessage } from "../../util/GuardHelper";
import { formatImportSummary } from "../../util/ImportMergeHelper";
import { ConfirmDialog } from "../components/ConfirmDialog";
import {
  CriterionFormModal,
  type CriterionFormSubmitPayload,
  type CriterionFormValues,
} from "../components/CriterionFormModal";
import { exportRubricTabular } from "../components/FileDownloadHelper";
import { ReorderButtons } from "../components/ReorderButtons";
import {
  RubricImportModal,
  type RubricImportResult,
} from "../components/RubricImportModal";
import {
  SortableHeader,
  type SortDirection,
} from "../components/SortableHeader";
import { toggleTableSort } from "../components/TableSortHelper";
import { TableToolbar } from "../components/TableToolbar";
import {
  TabularExportModal,
  type TabularExportFormat,
} from "../components/TabularExportModal";
import {
  loadTabularFileForImport,
  type LoadedTabularSource,
} from "../components/TabularImportHelper";
import { TooltipWrapper } from "../components/TooltipWrapper";

type RubricSortKey = "index" | "category" | "name" | "range";

/**
 * Props for the Rubric management tab.
 */
export interface ManageRubricTabProps {
  readonly controller: RoomController;
  readonly snapshot: RoomSnapshot;
  readonly isBusy: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onActionError: (message: string) => void;
  readonly onClearFeedback: () => void;
}

const ADD_LOCKED_TOOLTIP = "Lock grading before adding a criterion.";
const IMPORT_LOCKED_TOOLTIP = "Lock grading before importing rubric criteria.";
const DELETE_LOCKED_TOOLTIP = "Lock grading before deleting a criterion.";
const BOUNDS_LOCKED_TOOLTIP = "Lock grading to change criterion score bounds.";

/**
 * Renders live-saving rubric management controls with symmetric Lock Grading guards.
 *
 * @param props controller, synchronized snapshot, busy state, and error callbacks
 * @returns rubric management tab component
 */
export function ManageRubricTab({
  controller,
  snapshot,
  isBusy,
  onBusyChange,
  onActionError,
  onClearFeedback,
}: ManageRubricTabProps): JSX.Element {
  const [searchQuery, setSearchQuery] = useState("");
  const [sortKey, setSortKey] = useState<RubricSortKey>("index");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [modalMode, setModalMode] = useState<"add" | "edit" | null>(null);
  const [editingCriterion, setEditingCriterion] = useState<Criterion | null>(
    null,
  );
  const [modalError, setModalError] = useState<string | null>(null);
  const [deletingCriterion, setDeletingCriterion] = useState<Criterion | null>(
    null,
  );
  const [importSource, setImportSource] = useState<LoadedTabularSource | null>(
    null,
  );
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const criteria = snapshot.config.rubric.criteria;
  const isGradingLocked = snapshot.config.rules.gradingLocked === true;
  const scoredCriterionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const grade of snapshot.grades) {
      for (const [criterionId, score] of Object.entries(grade.scores)) {
        if (Number.isFinite(score)) {
          ids.add(criterionId);
        }
      }
    }
    return ids;
  }, [snapshot.grades]);

  const persistRubric = async (
    nextCriteria: Criterion[],
    rescaleMode?: RubricRescaleMode,
  ): Promise<boolean> => {
    onClearFeedback();
    onBusyChange(true);
    try {
      const nextRubric: Rubric = {
        id: snapshot.config.rubric.id,
        criteria: nextCriteria,
      };
      await controller.updateRubric(nextRubric, rescaleMode);
      return true;
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
      return false;
    } finally {
      onBusyChange(false);
    }
  };

  const handleRefresh = async (): Promise<void> => {
    onClearFeedback();
    setIsRefreshing(true);
    try {
      await controller.getSnapshot();
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleMoveCriterion = async (
    index: number,
    direction: -1 | 1,
  ): Promise<void> => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= criteria.length) {
      return;
    }
    const next = [...criteria];
    const current = next[index];
    const target = next[targetIndex];
    if (current === undefined || target === undefined) {
      return;
    }
    next[index] = target;
    next[targetIndex] = current;
    await persistRubric(next);
  };

  const handleModalSubmit = async (
    payload: CriterionFormSubmitPayload,
  ): Promise<void> => {
    setModalError(null);
    onClearFeedback();
    onBusyChange(true);
    try {
      let nextCriteria: Criterion[];
      if (modalMode === "edit" && editingCriterion !== null) {
        const updated: Criterion = {
          id: editingCriterion.id,
          category: payload.category,
          name: payload.name,
          description: payload.description,
          notes: payload.notes,
          minScore: payload.minScore,
          maxScore: payload.maxScore,
        };
        nextCriteria = criteria.map((entry) =>
          entry.id === editingCriterion.id ? updated : entry,
        );
      } else {
        const created: Criterion = {
          id: `criterion-${String(Date.now())}-${String(criteria.length + 1)}`,
          category: payload.category,
          name: payload.name,
          description: payload.description,
          notes: payload.notes,
          minScore: payload.minScore,
          maxScore: payload.maxScore,
        };
        nextCriteria = [...criteria, created];
      }
      await controller.updateRubric(
        { id: snapshot.config.rubric.id, criteria: nextCriteria },
        modalMode === "edit" ? payload.rescaleMode : undefined,
      );
      setModalMode(null);
      setEditingCriterion(null);
    } catch (error: unknown) {
      setModalError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleConfirmDelete = async (): Promise<void> => {
    if (deletingCriterion === null || criteria.length <= 1) {
      return;
    }
    const targetId = deletingCriterion.id;
    const nextCriteria = criteria.filter((entry) => entry.id !== targetId);
    const ok = await persistRubric(nextCriteria);
    if (ok) {
      setDeletingCriterion(null);
    }
  };

  const handleSortToggle = (key: RubricSortKey): void => {
    const next = toggleTableSort(sortKey, sortDir, key, "index");
    setSortKey(next.key);
    setSortDir(next.direction);
  };

  const handleImportFile = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) {
      return;
    }
    onClearFeedback();
    setImportError(null);
    setImportNotice(null);
    try {
      const loaded = await loadTabularFileForImport(file);
      setImportSource(loaded);
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    }
  };

  const handleApplyImport = async (
    result: RubricImportResult,
  ): Promise<void> => {
    onClearFeedback();
    setImportError(null);
    setImportNotice(null);
    const changedCount =
      result.addedCount + result.overwrittenCount + result.copiedCount;
    const summary = formatImportSummary({
      nounSingular: "criterion",
      nounPlural: "criteria",
      addedCount: result.addedCount,
      overwrittenCount: result.overwrittenCount,
      copiedCount: result.copiedCount,
      skippedCount: result.skippedCount,
    });
    if (changedCount === 0) {
      setImportSource(null);
      setImportNotice(summary);
      return;
    }

    onBusyChange(true);
    try {
      await controller.updateRubric(
        { id: snapshot.config.rubric.id, criteria: result.criteria },
        result.rescaleMode,
      );
      setImportSource(null);
      setImportNotice(summary);
    } catch (error: unknown) {
      setImportError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleExport = async (format: TabularExportFormat): Promise<void> => {
    onClearFeedback();
    setIsExporting(true);
    try {
      await exportRubricTabular(
        snapshot.config.rubric,
        format,
        `${snapshot.config.roomId}-rubric`,
      );
      setExportOpen(false);
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    } finally {
      setIsExporting(false);
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSearchActive = normalizedQuery.length > 0;
  const isCustomSort = !(sortKey === "index" && sortDir === "asc");
  const reorderBlockedReason =
    isSearchActive || isCustomSort
      ? "Clear search and sort to reorder criteria."
      : undefined;

  const filteredRows = criteria
    .map((criterion, index) => ({ criterion, index, originalIndex: index + 1 }))
    .filter(
      ({ criterion }) =>
        !isSearchActive ||
        criterion.name.toLowerCase().includes(normalizedQuery) ||
        criterion.category.toLowerCase().includes(normalizedQuery) ||
        criterion.description.toLowerCase().includes(normalizedQuery) ||
        criterion.notes.toLowerCase().includes(normalizedQuery),
    );

  if (isCustomSort) {
    const factor = sortDir === "asc" ? 1 : -1;
    filteredRows.sort((left, right) => {
      if (sortKey === "index") {
        return (left.originalIndex - right.originalIndex) * factor;
      }
      if (sortKey === "category") {
        return (
          left.criterion.category.localeCompare(right.criterion.category) *
          factor
        );
      }
      if (sortKey === "name") {
        return left.criterion.name.localeCompare(right.criterion.name) * factor;
      }
      return (left.criterion.maxScore - right.criterion.maxScore) * factor;
    });
  }

  const editingHasExistingScores =
    editingCriterion !== null &&
    snapshot.grades.some((grade) => {
      const score = grade.scores[editingCriterion.id];
      return score !== undefined && Number.isFinite(score);
    });

  const modalInitialValues: CriterionFormValues =
    modalMode === "edit" && editingCriterion !== null
      ? {
          category: editingCriterion.category,
          name: editingCriterion.name,
          minText:
            editingCriterion.minScore === null
              ? "?"
              : String(editingCriterion.minScore),
          maxText: String(editingCriterion.maxScore),
          description: editingCriterion.description,
          notes: editingCriterion.notes,
        }
      : {
          category: "General",
          name: "",
          minText: "0",
          maxText: "10",
          description: "",
          notes: "",
        };

  return (
    <div className="space-y-4">
      <input
        ref={importInputRef}
        type="file"
        accept=".xlsx,.csv"
        className="hidden"
        onChange={(event) => {
          void handleImportFile(event);
        }}
      />

      {importNotice !== null && (
        <div role="status" className="alert alert-info text-xs py-2">
          <span>{importNotice}</span>
        </div>
      )}

      <TableToolbar
        rightExtra={
          <>
            <TooltipWrapper
              text={!isGradingLocked ? IMPORT_LOCKED_TOOLTIP : undefined}
              focusable={!isGradingLocked}
            >
              <button
                type="button"
                className="btn btn-xs btn-outline"
                disabled={isBusy || !isGradingLocked}
                title={!isGradingLocked ? IMPORT_LOCKED_TOOLTIP : undefined}
                onClick={() => {
                  onClearFeedback();
                  importInputRef.current?.click();
                }}
              >
                Import
              </button>
            </TooltipWrapper>
            <button
              type="button"
              className="btn btn-xs btn-outline"
              disabled={isBusy || criteria.length === 0}
              onClick={() => {
                onClearFeedback();
                setExportOpen(true);
              }}
            >
              Export
            </button>
          </>
        }
        addButton={{
          onClick: () => {
            onClearFeedback();
            setModalError(null);
            setEditingCriterion(null);
            setModalMode("add");
          },
          disabled: isBusy || !isGradingLocked,
          title: !isGradingLocked ? ADD_LOCKED_TOOLTIP : undefined,
        }}
        search={{
          value: searchQuery,
          onChange: setSearchQuery,
          ariaLabel: "Search criteria",
        }}
        refresh={{
          onClick: () => {
            void handleRefresh();
          },
          isRefreshing,
        }}
      />

      <div className="overflow-x-auto bg-base-100 rounded-xl border border-base-300">
        <table className="table table-sm w-full">
          <thead className="bg-base-200 text-xs uppercase tracking-wider">
            <tr>
              <SortableHeader
                label="#"
                columnKey="index"
                activeKey={sortKey}
                direction={sortDir}
                onToggle={handleSortToggle}
                className="w-12"
              />
              <SortableHeader
                label="Category"
                columnKey="category"
                activeKey={sortKey}
                direction={sortDir}
                onToggle={handleSortToggle}
              />
              <SortableHeader
                label="Name"
                columnKey="name"
                activeKey={sortKey}
                direction={sortDir}
                onToggle={handleSortToggle}
              />
              <SortableHeader
                label="Range"
                columnKey="range"
                activeKey={sortKey}
                direction={sortDir}
                onToggle={handleSortToggle}
                align="center"
              />
              <th scope="col">Details</th>
              <th scope="col" className="text-right">
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center text-xs opacity-60 py-6">
                  No criteria match the current search.
                </td>
              </tr>
            )}
            {filteredRows.map(({ criterion, index, originalIndex }) => {
              const detailsPreview = formatCriterionDetails(criterion);
              const rangeLabel = `${criterion.minScore === null ? "?" : String(criterion.minScore)} to ${String(criterion.maxScore)}`;
              const deleteDisabled =
                isBusy || !isGradingLocked || criteria.length <= 1;
              const deleteTitle = !isGradingLocked
                ? DELETE_LOCKED_TOOLTIP
                : criteria.length <= 1
                  ? "A rubric must keep at least one criterion."
                  : undefined;
              return (
                <tr key={criterion.id} className="hover:bg-base-200/60">
                  <td className="font-mono text-xs opacity-70 tabular-nums">
                    {originalIndex}
                  </td>
                  <td className="text-xs">{criterion.category || "-"}</td>
                  <td className="font-medium">{criterion.name}</td>
                  <td className="text-center font-mono text-xs tabular-nums whitespace-nowrap">
                    {rangeLabel}
                  </td>
                  <td
                    className="text-xs opacity-75 max-w-xs truncate"
                    title={detailsPreview ?? undefined}
                  >
                    {detailsPreview ?? "-"}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <ReorderButtons
                        itemLabel={criterion.name}
                        isFirst={index === 0}
                        isLast={index === criteria.length - 1}
                        disabled={isBusy}
                        blockedReason={reorderBlockedReason}
                        onMoveUp={() => {
                          void handleMoveCriterion(index, -1);
                        }}
                        onMoveDown={() => {
                          void handleMoveCriterion(index, 1);
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-xs btn-outline"
                        disabled={isBusy}
                        onClick={() => {
                          onClearFeedback();
                          setModalError(null);
                          setEditingCriterion(criterion);
                          setModalMode("edit");
                        }}
                      >
                        Edit
                      </button>
                      <TooltipWrapper
                        text={deleteTitle}
                        focusable={deleteDisabled}
                      >
                        <button
                          type="button"
                          className="btn btn-xs btn-outline btn-error"
                          disabled={deleteDisabled}
                          title={deleteTitle}
                          onClick={() => {
                            onClearFeedback();
                            setDeletingCriterion(criterion);
                          }}
                        >
                          Delete
                        </button>
                      </TooltipWrapper>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <CriterionFormModal
        open={modalMode !== null}
        mode={modalMode === "edit" ? "edit" : "add"}
        idPrefix="manage-criterion"
        initialValues={modalInitialValues}
        boundsLocked={modalMode === "edit" && !isGradingLocked}
        boundsLockedTooltip={BOUNDS_LOCKED_TOOLTIP}
        hasExistingScores={editingHasExistingScores}
        originalMinScore={editingCriterion?.minScore}
        originalMaxScore={editingCriterion?.maxScore}
        isBusy={isBusy}
        externalError={modalError}
        onClose={() => {
          setModalMode(null);
          setEditingCriterion(null);
          setModalError(null);
        }}
        onSubmit={handleModalSubmit}
      />

      <ConfirmDialog
        open={deletingCriterion !== null}
        title="Delete Criterion"
        message={
          deletingCriterion !== null
            ? `Delete criterion "${deletingCriterion.name}"? Existing scores for this criterion will be removed from all reviews.`
            : ""
        }
        confirmLabel="Delete"
        destructive
        busy={isBusy}
        onConfirm={() => {
          void handleConfirmDelete();
        }}
        onCancel={() => {
          setDeletingCriterion(null);
        }}
      />

      <RubricImportModal
        source={importSource}
        existingCriteria={criteria}
        scoredCriterionIds={scoredCriterionIds}
        idPrefix="manage-rubric"
        externalError={importError}
        isBusy={isBusy}
        onApply={handleApplyImport}
        onClose={() => {
          setImportSource(null);
          setImportError(null);
        }}
      />

      <TabularExportModal
        open={exportOpen}
        title="Export Rubric"
        isExporting={isExporting}
        onExport={(format) => {
          void handleExport(format);
        }}
        onClose={() => {
          setExportOpen(false);
        }}
      />
    </div>
  );
}

function formatCriterionDetails(criterion: Criterion): string | null {
  const parts: string[] = [];
  if (criterion.description.trim().length > 0) {
    parts.push(criterion.description.trim());
  }
  if (criterion.notes.trim().length > 0) {
    parts.push(`Notes: ${criterion.notes.trim()}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}
