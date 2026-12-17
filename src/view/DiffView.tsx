import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import {
  computeGlobalDiff,
  computeItemDiff,
  isItemDiffFlagged,
} from "../controller/DiffEngine";
import type { RoomController } from "../controller/RoomController";
import {
  buildDisambiguatedJudgeLabels,
  computeAggregatedItemScore,
  filterVisibleGrades,
} from "../controller/ScoringEngine";
import type {
  GradeRecord,
  RoomSnapshot,
  SubmissionItem,
} from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { SortableHeader } from "./components/SortableHeader";
import { TablePaginationFooter } from "./components/TablePaginationFooter";
import { TooltipWrapper } from "./components/TooltipWrapper";
import { MediaViewerPane } from "./MediaViewerPane";

type DiffSortKey =
  "index" | "id" | "name" | "reviews" | "total" | "criterion" | "status";
type SortDir = "asc" | "desc";

interface DiffViewProps {
  controller: RoomController;
  snapshot: RoomSnapshot;
  selectedItem: SubmissionItem | null;
  judgeName: string;
  judgeId: string;
  isHost: boolean;
  onSelectItem: (item: SubmissionItem) => void;
  onRegradeItem: (item: SubmissionItem) => void;
  onBackToDashboard: () => void;
}

/**
 * Renders either the Global Diff summary table or a Per-Item criterion comparison view.
 *
 * @param props controller, room snapshot, optional selected item, and navigation handlers
 * @returns diff view component
 */
export function DiffView({
  controller,
  snapshot,
  selectedItem,
  judgeName,
  judgeId,
  isHost,
  onSelectItem,
  onRegradeItem,
  onBackToDashboard,
}: DiffViewProps): ReactElement {
  const [showMediaPreview, setShowMediaPreview] = useState<boolean>(false);
  const [deleteTarget, setDeleteTarget] = useState<GradeRecord | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<DiffSortKey>("index");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);

  const gradesByItemId = useMemo(() => {
    const grouped = new Map<string, GradeRecord[]>();
    for (const grade of snapshot.grades) {
      const itemGrades = grouped.get(grade.itemId) ?? [];
      itemGrades.push(grade);
      grouped.set(grade.itemId, itemGrades);
    }
    return grouped;
  }, [snapshot.grades]);

  const visibleGrades = useMemo(() => {
    const visible: GradeRecord[] = [];
    for (const item of snapshot.items) {
      visible.push(
        ...filterVisibleGrades(
          gradesByItemId.get(item.id) ?? [],
          snapshot.config.rules,
          judgeName,
          isHost,
          judgeId,
          snapshot.config.rubric,
        ),
      );
    }
    return visible;
  }, [
    gradesByItemId,
    isHost,
    judgeId,
    judgeName,
    snapshot.config.rubric,
    snapshot.config.rules,
    snapshot.items,
  ]);

  const globalDiffs = useMemo(
    () =>
      computeGlobalDiff(
        snapshot.items,
        visibleGrades,
        snapshot.config.rubric,
        snapshot.config.rules,
      ),
    [snapshot, visibleGrades],
  );

  const itemIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    snapshot.items.forEach((item, index) => {
      map.set(item.id, index + 1);
    });
    return map;
  }, [snapshot.items]);

  const sortedDiffs = useMemo(() => {
    const rows = globalDiffs.map((summary) => ({
      summary,
      originalIndex: itemIndexMap.get(summary.item.id) ?? 0,
    }));
    if (sortKey === "index" && sortDir === "asc") {
      rows.sort((a, b) => a.originalIndex - b.originalIndex);
      return rows;
    }
    const factor = sortDir === "asc" ? 1 : -1;
    rows.sort((left, right) => {
      if (sortKey === "index") {
        return (left.originalIndex - right.originalIndex) * factor;
      }
      if (sortKey === "id") {
        return (
          left.summary.item.id.localeCompare(right.summary.item.id) * factor
        );
      }
      if (sortKey === "name") {
        return (
          left.summary.item.name.localeCompare(right.summary.item.name) * factor
        );
      }
      if (sortKey === "reviews") {
        return (
          (left.summary.grades.length - right.summary.grades.length) * factor
        );
      }
      if (sortKey === "total") {
        const leftVal = left.summary.totalDiff;
        const rightVal = right.summary.totalDiff;
        if (leftVal === null && rightVal === null) {
          return left.originalIndex - right.originalIndex;
        }
        if (leftVal === null) {
          return 1;
        }
        if (rightVal === null) {
          return -1;
        }
        return (leftVal - rightVal) * factor;
      }
      if (sortKey === "criterion") {
        return (
          (left.summary.maxCriterionDiff - right.summary.maxCriterionDiff) *
          factor
        );
      }
      const leftFlag = isItemDiffFlagged(left.summary) ? 1 : 0;
      const rightFlag = isItemDiffFlagged(right.summary) ? 1 : 0;
      return (leftFlag - rightFlag) * factor;
    });
    return rows;
  }, [globalDiffs, itemIndexMap, sortDir, sortKey]);

  const handleSortToggle = (key: DiffSortKey): void => {
    setCurrentPage(1);
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir("asc");
      return;
    }
    if (sortDir === "asc") {
      setSortDir("desc");
      return;
    }
    setSortKey("index");
    setSortDir("asc");
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredDiffs = useMemo(() => {
    if (normalizedSearch.length === 0) {
      return sortedDiffs;
    }
    return sortedDiffs.filter(
      ({ summary }) =>
        summary.item.id.toLowerCase().includes(normalizedSearch) ||
        summary.item.name.toLowerCase().includes(normalizedSearch),
    );
  }, [normalizedSearch, sortedDiffs]);

  const pageCount = Math.max(1, Math.ceil(filteredDiffs.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, pageCount);
  const visibleDiffs = filteredDiffs.slice(
    (safeCurrentPage - 1) * pageSize,
    safeCurrentPage * pageSize,
  );

  const openDeleteDialog = (grade: GradeRecord): void => {
    setDeleteTarget(grade);
  };

  const closeDeleteDialog = (): void => {
    setDeleteTarget(null);
  };

  const confirmDeleteGrade = async (): Promise<void> => {
    if (deleteTarget === null) {
      return;
    }
    setActionError(null);
    try {
      await controller.deleteGrade(deleteTarget.itemId, deleteTarget.id);
      closeDeleteDialog();
    } catch (error: unknown) {
      setActionError(toErrorMessage(error));
    }
  };

  if (selectedItem === null) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold">Diff</h2>
            <p className="text-xs opacity-70 mt-0.5">
              Items with two or more visible reviews.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              placeholder="Search..."
              aria-label="Search diff items"
              className="input input-bordered input-xs w-48"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setCurrentPage(1);
              }}
            />
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={onBackToDashboard}
            >
              Back
            </button>
          </div>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="global-diff-caption"
          className="overflow-x-auto bg-base-100 rounded-xl border border-base-300"
        >
          <table className="table table-sm">
            <caption id="global-diff-caption" className="sr-only">
              Items with two or more visible reviews.
            </caption>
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
                  label="ID"
                  columnKey="id"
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
                  label="Reviews"
                  columnKey="reviews"
                  activeKey={sortKey}
                  direction={sortDir}
                  onToggle={handleSortToggle}
                />
                <SortableHeader
                  label="Total"
                  columnKey="total"
                  activeKey={sortKey}
                  direction={sortDir}
                  onToggle={handleSortToggle}
                />
                <SortableHeader
                  label="Criterion"
                  columnKey="criterion"
                  activeKey={sortKey}
                  direction={sortDir}
                  onToggle={handleSortToggle}
                />
                <SortableHeader
                  label="Status"
                  columnKey="status"
                  activeKey={sortKey}
                  direction={sortDir}
                  onToggle={handleSortToggle}
                />
                <th scope="col" className="text-right">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredDiffs.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="text-center py-8 opacity-70 text-xs"
                  >
                    {normalizedSearch.length > 0
                      ? "No items match the current search."
                      : "No items currently have two or more visible reviews."}
                  </td>
                </tr>
              )}
              {visibleDiffs.map(({ summary, originalIndex }) => {
                const isFlagged = isItemDiffFlagged(summary);
                return (
                  <tr
                    key={summary.item.id}
                    className={
                      isFlagged
                        ? "bg-warning/10 hover:bg-warning/15"
                        : "hover:bg-base-200/60"
                    }
                  >
                    <td className="font-mono text-xs opacity-70 tabular-nums">
                      {originalIndex}
                    </td>
                    <td className="font-mono text-xs">{summary.item.id}</td>
                    <td className="max-w-xs truncate" title={summary.item.name}>
                      {summary.item.name}
                    </td>
                    <td className="font-mono">{summary.grades.length}</td>
                    <td
                      className={`font-mono tabular-nums ${
                        summary.hasTotalDiffWarning
                          ? "text-warning font-bold"
                          : ""
                      }`}
                    >
                      {summary.totalDiff ?? (
                        <span className="opacity-50">—</span>
                      )}
                    </td>
                    <td
                      className={`font-mono tabular-nums ${
                        summary.hasCriterionDiffWarning
                          ? "text-warning font-bold"
                          : ""
                      }`}
                    >
                      {summary.maxCriterionDiff}
                    </td>
                    <td>
                      {isFlagged ? (
                        <span className="badge badge-secondary badge-sm w-16 justify-center">
                          Flagged
                        </span>
                      ) : (
                        <span className="badge badge-ghost badge-sm w-16 justify-center">
                          Normal
                        </span>
                      )}
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        className="btn btn-xs btn-primary"
                        onClick={() => {
                          onSelectItem(summary.item);
                        }}
                      >
                        Compare
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <TablePaginationFooter
          totalCount={filteredDiffs.length}
          currentPage={safeCurrentPage}
          pageSize={pageSize}
          itemLabel="items"
          selectId="diff-page-size"
          onPageChange={setCurrentPage}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setCurrentPage(1);
          }}
        />
      </div>
    );
  }

  const itemGrades = filterVisibleGrades(
    snapshot.grades.filter((grade) => grade.itemId === selectedItem.id),
    snapshot.config.rules,
    judgeName,
    isHost,
    judgeId,
    snapshot.config.rubric,
  );
  const judgeLabels = buildDisambiguatedJudgeLabels(snapshot.grades);
  const itemDiff = computeItemDiff(
    selectedItem,
    itemGrades,
    snapshot.config.rubric,
    snapshot.config.rules,
  );
  const aggregatedItemScore = computeAggregatedItemScore(
    itemGrades,
    snapshot.config.rubric,
    snapshot.config.rules,
  );
  const totalCriteria = snapshot.config.rubric.criteria.length;
  const gradingLocked = snapshot.config.rules.gradingLocked === true;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-base-100 p-4 rounded-xl border border-base-300">
        <div className="min-w-0">
          <h2
            className="text-lg font-bold truncate"
            title={`${selectedItem.id} · ${selectedItem.name}`}
          >
            {selectedItem.id} · {selectedItem.name}
          </h2>
          <div className="flex flex-wrap items-center gap-2 mt-1">
            <span
              className={`badge badge-xs font-mono ${
                itemDiff.hasTotalDiffWarning ? "badge-secondary" : "badge-ghost"
              }`}
            >
              Total Diff: {itemDiff.totalDiff ?? "—"}
            </span>
            <span className="badge badge-ghost badge-xs font-mono">
              Max Criterion: {itemDiff.maxCriterionDiff}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => {
              setShowMediaPreview((prev) => !prev);
            }}
          >
            {showMediaPreview ? "Hide" : "Preview"}
          </button>
          {snapshot.config.rules.allowRegrading && (
            <TooltipWrapper
              text={
                selectedItem.disqualified === true
                  ? "This submission has been disqualified."
                  : !isHost && gradingLocked
                    ? "Grading is locked by the host."
                    : undefined
              }
              focusable={
                (!isHost && gradingLocked) || selectedItem.disqualified === true
              }
            >
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={
                  (!isHost && gradingLocked) ||
                  selectedItem.disqualified === true
                }
                title={
                  selectedItem.disqualified === true
                    ? "This submission has been disqualified."
                    : !isHost && gradingLocked
                      ? "Grading is locked by the host."
                      : undefined
                }
                onClick={() => {
                  onRegradeItem(selectedItem);
                }}
              >
                Regrade
              </button>
            </TooltipWrapper>
          )}
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={onBackToDashboard}
          >
            Back
          </button>
        </div>
      </div>

      {actionError !== null && (
        <div role="alert" className="alert alert-error text-xs">
          <span>{actionError}</span>
        </div>
      )}

      {showMediaPreview && (
        <div className="bg-base-100 p-4 rounded-xl border border-base-300">
          <MediaViewerPane controller={controller} item={selectedItem} />
        </div>
      )}

      <div
        tabIndex={0}
        role="region"
        aria-labelledby="item-diff-caption"
        className="overflow-x-auto bg-base-100 rounded-xl border border-base-300"
      >
        <table className="table table-sm">
          <caption id="item-diff-caption" className="sr-only">
            Criterion score comparison across judges
          </caption>
          <thead className="bg-base-200 text-xs uppercase tracking-wider">
            <tr>
              <th scope="col">Criterion</th>
              {itemGrades.map((grade) => (
                <th key={grade.id} scope="col">
                  {judgeLabels.get(grade.id) ?? grade.judgeName}
                </th>
              ))}
              <th scope="col" className="text-right">
                Avg
              </th>
              <th scope="col" className="text-right">
                Spread
              </th>
            </tr>
          </thead>
          <tbody>
            {itemDiff.criterionEntries.map((entry) => (
              <tr
                key={entry.criterion.id}
                className={
                  entry.exceedsThreshold
                    ? "bg-warning/10 hover:bg-warning/15"
                    : "hover:bg-base-200/60"
                }
              >
                <td className="font-medium">{entry.criterion.name}</td>
                {itemGrades.map((grade) => {
                  const score = grade.scores[entry.criterion.id];
                  const hasScore =
                    score !== undefined && Number.isFinite(score);
                  return (
                    <td
                      key={grade.id}
                      className={`font-mono tabular-nums ${hasScore ? "" : "opacity-40"}`}
                    >
                      {hasScore ? score : "—"}
                    </td>
                  );
                })}
                <td className="text-right font-mono tabular-nums">
                  {entry.averageScore ?? "—"}
                </td>
                <td
                  className={`text-right font-mono tabular-nums ${
                    entry.exceedsThreshold
                      ? "text-warning font-bold"
                      : "font-semibold"
                  }`}
                >
                  {entry.diff}
                </td>
              </tr>
            ))}
            <tr className="font-bold border-t-2 border-base-300">
              <td>Total</td>
              {itemGrades.map((grade) => {
                const scoredCount = snapshot.config.rubric.criteria.filter(
                  (criterion) => {
                    const score = grade.scores[criterion.id];
                    return score !== undefined && Number.isFinite(score);
                  },
                ).length;
                return (
                  <td key={grade.id} className="font-mono tabular-nums">
                    {scoredCount < totalCriteria
                      ? `${String(grade.totalScore)} (${String(scoredCount)}/${String(totalCriteria)})`
                      : grade.totalScore}
                  </td>
                );
              })}
              <td className="text-right font-mono tabular-nums">
                {aggregatedItemScore ?? "—"}
              </td>
              <td className="text-right font-mono tabular-nums">
                {itemDiff.totalDiff ?? "—"}
              </td>
            </tr>
            {isHost && itemGrades.length > 0 && (
              <tr className="bg-base-200/40">
                <td className="text-xs font-semibold uppercase tracking-wider opacity-70">
                  Action
                </td>
                {itemGrades.map((grade) => (
                  <td key={grade.id}>
                    <TooltipWrapper
                      text={
                        !gradingLocked
                          ? "Lock grading before deleting a review."
                          : undefined
                      }
                      focusable={!gradingLocked}
                    >
                      <button
                        type="button"
                        className="btn btn-xs btn-error btn-outline"
                        disabled={!gradingLocked}
                        title={
                          !gradingLocked
                            ? "Lock grading before deleting a review."
                            : undefined
                        }
                        onClick={() => {
                          openDeleteDialog(grade);
                        }}
                      >
                        Delete
                      </button>
                    </TooltipWrapper>
                  </td>
                ))}
                <td />
                <td />
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {itemGrades.map((grade) => {
          const criterionNotes = snapshot.config.rubric.criteria.flatMap(
            (criterion) => {
              const note =
                grade.criterionComments?.[criterion.id]?.trim() ?? "";
              return note.length > 0 ? [{ criterion, note }] : [];
            },
          );
          const hasOverallComment = grade.comment.trim().length > 0;
          return (
            <div
              key={grade.id}
              className="card bg-base-100 border border-base-300"
            >
              <div className="card-body p-4 gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="font-semibold text-sm flex items-center gap-1 min-w-0"
                    title={`${judgeLabels.get(grade.id) ?? grade.judgeName} (${String(grade.totalScore)})`}
                  >
                    <span className="truncate">
                      {judgeLabels.get(grade.id) ?? grade.judgeName}
                    </span>{" "}
                    <span className="shrink-0 tabular-nums">
                      ({grade.totalScore})
                    </span>
                  </span>
                </div>
                <p className="text-xs opacity-80 whitespace-pre-wrap">
                  {hasOverallComment
                    ? grade.comment
                    : criterionNotes.length === 0
                      ? "No comment."
                      : ""}
                </p>
                {criterionNotes.length > 0 && (
                  <div className="space-y-1 border-t border-base-300 pt-2">
                    {criterionNotes.map(({ criterion, note }) => (
                      <div key={criterion.id} className="text-xs">
                        <span className="font-semibold">
                          {criterion.name}:{" "}
                        </span>
                        <span className="opacity-80 whitespace-pre-wrap">
                          {note}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Review"
        message={`Remove the review submitted by ${deleteTarget?.judgeName ?? ""}?`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          void confirmDeleteGrade();
        }}
        onCancel={closeDeleteDialog}
      />
    </div>
  );
}
