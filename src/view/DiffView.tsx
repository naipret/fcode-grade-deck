import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import {
  computeGlobalDiff,
  computeItemDiff,
  isItemDiffFlagged,
  shouldHighlightDiffRow,
} from "../controller/DiffEngine";
import type { RoomController } from "../controller/RoomController";
import {
  buildDisambiguatedJudgeLabels,
  computeAggregatedItemScore,
  filterVisibleGrades,
  resolveJudgeKey,
  sortGradesChronologically,
} from "../controller/ScoringEngine";
import type {
  GradeRecord,
  RoomSnapshot,
  SubmissionItem,
} from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { ItemGradeActionButton } from "./components/ItemGradeActionButton";
import { SortableHeader } from "./components/SortableHeader";
import { ItemStatusBadge } from "./components/StatusBadge";
import { TablePaginationFooter } from "./components/TablePaginationFooter";
import { toggleTableSort } from "./components/TableSortHelper";
import { TableToolbar } from "./components/TableToolbar";
import { TooltipWrapper } from "./components/TooltipWrapper";
import { MediaViewerPane } from "./MediaViewerPane";

type DiffSortKey = "index" | "id" | "name" | "reviews" | "total" | "criterion";
type CompareSortKey =
  "index" | "criterion" | "range" | "avg" | "diff" | `grade:${string}`;
type DiffFilterTab = "all" | "total" | "criterion";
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
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [diffFilterTab, setDiffFilterTab] = useState<DiffFilterTab>("all");
  const [sortKey, setSortKey] = useState<DiffSortKey>("index");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [compareSortKey, setCompareSortKey] = useState<CompareSortKey>("index");
  const [compareSortDir, setCompareSortDir] = useState<SortDir>("asc");
  const [trackedCompareItemId, setTrackedCompareItemId] = useState<
    string | null
  >(selectedItem?.id ?? null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const viewerKey = resolveJudgeKey({ judgeId, judgeName });
  const gradingLocked = snapshot.config.rules.gradingLocked === true;
  const allowRegrading = snapshot.config.rules.allowRegrading;
  const assignmentMode = snapshot.config.rules.assignmentMode ?? "random";

  const currentCompareItemId = selectedItem?.id ?? null;
  if (currentCompareItemId !== trackedCompareItemId) {
    setTrackedCompareItemId(currentCompareItemId);
    setCompareSortKey("index");
    setCompareSortDir("asc");
  }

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
      ).filter((summary) => isItemDiffFlagged(summary)),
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
      return (
        (left.summary.maxCriterionDiff - right.summary.maxCriterionDiff) *
        factor
      );
    });
    return rows;
  }, [globalDiffs, itemIndexMap, sortDir, sortKey]);

  const handleSortToggle = (key: DiffSortKey): void => {
    setCurrentPage(1);
    const next = toggleTableSort(sortKey, sortDir, key, "index");
    setSortKey(next.key);
    setSortDir(next.direction);
  };

  const handleRefresh = async (): Promise<void> => {
    setActionError(null);
    setIsRefreshing(true);
    try {
      await controller.getSnapshot();
    } catch (error: unknown) {
      setActionError(toErrorMessage(error));
    } finally {
      setIsRefreshing(false);
    }
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredDiffs = useMemo(() => {
    return sortedDiffs.filter(({ summary }) => {
      if (diffFilterTab === "total" && !summary.hasTotalDiffWarning) {
        return false;
      }
      if (diffFilterTab === "criterion" && !summary.hasCriterionDiffWarning) {
        return false;
      }
      if (normalizedSearch.length === 0) {
        return true;
      }
      return (
        summary.item.id.toLowerCase().includes(normalizedSearch) ||
        summary.item.name.toLowerCase().includes(normalizedSearch)
      );
    });
  }, [diffFilterTab, normalizedSearch, sortedDiffs]);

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
        <div>
          <h2 className="text-xl font-bold">Diff</h2>
          <p className="text-xs opacity-70 mt-0.5">
            Items exceeding total or criterion disagreement thresholds.
          </p>
        </div>

        {actionError !== null && (
          <div role="alert" className="alert alert-error text-xs">
            <span>{actionError}</span>
          </div>
        )}

        <TableToolbar
          left={(
            [
              ["all", "All"],
              ["total", "Total Diff"],
              ["criterion", "Criterion Diff"],
            ] as const
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              className={`btn btn-xs ${
                diffFilterTab === tabKey ? "btn-primary" : "btn-outline"
              }`}
              onClick={() => {
                setDiffFilterTab(tabKey);
                setCurrentPage(1);
              }}
            >
              {label}
            </button>
          ))}
          search={{
            value: searchQuery,
            onChange: (value) => {
              setSearchQuery(value);
              setCurrentPage(1);
            },
            ariaLabel: "Search diff items",
          }}
          refresh={{
            onClick: () => {
              void handleRefresh();
            },
            isRefreshing,
          }}
        />

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="global-diff-caption"
          className="overflow-x-auto bg-base-100 rounded-xl border border-base-300"
        >
          <table className="table table-sm">
            <caption id="global-diff-caption" className="sr-only">
              Items exceeding disagreement thresholds.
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
                  align="center"
                />
                <SortableHeader
                  label="Total"
                  columnKey="total"
                  activeKey={sortKey}
                  direction={sortDir}
                  onToggle={handleSortToggle}
                  align="center"
                />
                <SortableHeader
                  label="Criterion"
                  columnKey="criterion"
                  activeKey={sortKey}
                  direction={sortDir}
                  onToggle={handleSortToggle}
                  align="center"
                />
                <th scope="col" className="text-center">
                  Status
                </th>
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
                    {normalizedSearch.length > 0 || diffFilterTab !== "all"
                      ? "No flagged items match the current filter."
                      : "No items currently exceed disagreement thresholds."}
                  </td>
                </tr>
              )}
              {visibleDiffs.map(({ summary, originalIndex }) => {
                const hasDiffHighlight = shouldHighlightDiffRow(
                  summary,
                  snapshot.config.rules,
                );
                const rawItemGrades = gradesByItemId.get(summary.item.id) ?? [];
                const hasViewerGraded = rawItemGrades.some(
                  (grade) =>
                    resolveJudgeKey({
                      judgeId: grade.judgeId,
                      judgeName: grade.judgeName,
                    }) === viewerKey,
                );
                const judgeActionTooltip = gradingLocked
                  ? "Grading is locked by the host."
                  : undefined;
                return (
                  <tr
                    key={summary.item.id}
                    className={
                      hasDiffHighlight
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
                    <td className="text-center font-mono tabular-nums">
                      {summary.grades.length}
                    </td>
                    <td
                      className={`text-center font-mono tabular-nums ${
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
                      className={`text-center font-mono tabular-nums ${
                        summary.hasCriterionDiffWarning
                          ? "text-warning font-bold"
                          : ""
                      }`}
                    >
                      {summary.maxCriterionDiff}
                    </td>
                    <td className="text-center">
                      <ItemStatusBadge status="flag" />
                    </td>
                    <td className="text-right space-x-1.5 whitespace-nowrap">
                      {isHost ? (
                        <ItemGradeActionButton
                          hasExistingGrade={hasViewerGraded}
                          onClick={() => {
                            onRegradeItem(summary.item);
                          }}
                        />
                      ) : hasViewerGraded ? (
                        allowRegrading ? (
                          <ItemGradeActionButton
                            hasExistingGrade
                            disabled={gradingLocked}
                            title={judgeActionTooltip}
                            onClick={() => {
                              onRegradeItem(summary.item);
                            }}
                          />
                        ) : null
                      ) : assignmentMode === "manual" ? (
                        <ItemGradeActionButton
                          hasExistingGrade={false}
                          disabled={gradingLocked}
                          title={judgeActionTooltip}
                          onClick={() => {
                            onRegradeItem(summary.item);
                          }}
                        />
                      ) : null}
                      <button
                        type="button"
                        className="btn btn-xs btn-outline"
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

  const itemGrades = sortGradesChronologically(
    filterVisibleGrades(
      snapshot.grades.filter((grade) => grade.itemId === selectedItem.id),
      snapshot.config.rules,
      judgeName,
      isHost,
      judgeId,
      snapshot.config.rubric,
    ),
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

  const gradeById = new Map<string, GradeRecord>();
  for (const grade of itemGrades) {
    gradeById.set(grade.id, grade);
  }

  const hasStaleGradeSort =
    compareSortKey.startsWith("grade:") &&
    !gradeById.has(compareSortKey.slice(6));
  const effectiveCompareSortKey: CompareSortKey = hasStaleGradeSort
    ? "index"
    : compareSortKey;
  const effectiveCompareSortDir: SortDir = hasStaleGradeSort
    ? "asc"
    : compareSortDir;

  const handleCompareSortToggle = (key: CompareSortKey): void => {
    const next = toggleTableSort(
      effectiveCompareSortKey,
      effectiveCompareSortDir,
      key,
      "index",
    );
    setCompareSortKey(next.key);
    setCompareSortDir(next.direction);
  };

  const sortedCriterionRows = itemDiff.criterionEntries.map((entry, index) => ({
    entry,
    originalIndex: index + 1,
  }));
  if (!(
    effectiveCompareSortKey === "index" && effectiveCompareSortDir === "asc"
  )) {
    const factor = effectiveCompareSortDir === "asc" ? 1 : -1;
    sortedCriterionRows.sort((left, right) => {
      if (effectiveCompareSortKey === "index") {
        return (left.originalIndex - right.originalIndex) * factor;
      }
      if (effectiveCompareSortKey === "criterion") {
        return (
          left.entry.criterion.name.localeCompare(right.entry.criterion.name) *
          factor
        );
      }
      if (effectiveCompareSortKey === "range") {
        if (left.entry.criterion.maxScore !== right.entry.criterion.maxScore) {
          return (
            (left.entry.criterion.maxScore - right.entry.criterion.maxScore) *
            factor
          );
        }
        const leftMin = left.entry.criterion.minScore ?? -Infinity;
        const rightMin = right.entry.criterion.minScore ?? -Infinity;
        if (leftMin !== rightMin) {
          return (leftMin - rightMin) * factor;
        }
        return left.originalIndex - right.originalIndex;
      }
      if (effectiveCompareSortKey === "avg") {
        const leftVal = left.entry.averageScore;
        const rightVal = right.entry.averageScore;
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
      if (effectiveCompareSortKey === "diff") {
        return (left.entry.diff - right.entry.diff) * factor;
      }
      if (effectiveCompareSortKey.startsWith("grade:")) {
        const targetGrade = gradeById.get(effectiveCompareSortKey.slice(6));
        if (targetGrade === undefined) {
          return left.originalIndex - right.originalIndex;
        }
        const rawLeft = targetGrade.scores[left.entry.criterion.id];
        const rawRight = targetGrade.scores[right.entry.criterion.id];
        const leftVal =
          rawLeft !== undefined && Number.isFinite(rawLeft) ? rawLeft : null;
        const rightVal =
          rawRight !== undefined && Number.isFinite(rawRight) ? rawRight : null;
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
      return left.originalIndex - right.originalIndex;
    });
  }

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
                itemDiff.hasTotalDiffWarning ? "badge-warning" : "badge-ghost"
              }`}
            >
              Total Diff: {itemDiff.totalDiff ?? "—"}
            </span>
            <span
              className={`badge badge-xs font-mono ${
                itemDiff.hasCriterionDiffWarning
                  ? "badge-warning"
                  : "badge-ghost"
              }`}
            >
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
              <SortableHeader
                label="#"
                columnKey="index"
                activeKey={effectiveCompareSortKey}
                direction={effectiveCompareSortDir}
                onToggle={handleCompareSortToggle}
                className="w-12 min-w-12 max-w-12 sticky left-0 z-20 bg-base-200"
              />
              <SortableHeader
                label="Criterion"
                columnKey="criterion"
                activeKey={effectiveCompareSortKey}
                direction={effectiveCompareSortDir}
                onToggle={handleCompareSortToggle}
                className="min-w-44 max-w-64 sticky left-12 z-20 bg-base-200 border-r border-base-300"
              />
              <SortableHeader
                label="Range"
                columnKey="range"
                activeKey={effectiveCompareSortKey}
                direction={effectiveCompareSortDir}
                onToggle={handleCompareSortToggle}
                align="center"
                className="whitespace-nowrap"
              />
              {itemGrades.map((grade) => (
                <SortableHeader
                  key={grade.id}
                  label={judgeLabels.get(grade.id) ?? grade.judgeName}
                  columnKey={`grade:${grade.id}`}
                  activeKey={effectiveCompareSortKey}
                  direction={effectiveCompareSortDir}
                  onToggle={handleCompareSortToggle}
                  align="center"
                  className="whitespace-nowrap"
                />
              ))}
              <SortableHeader
                label="Avg"
                columnKey="avg"
                activeKey={effectiveCompareSortKey}
                direction={effectiveCompareSortDir}
                onToggle={handleCompareSortToggle}
                align="center"
                className="whitespace-nowrap"
              />
              <SortableHeader
                label="Diff"
                columnKey="diff"
                activeKey={effectiveCompareSortKey}
                direction={effectiveCompareSortDir}
                onToggle={handleCompareSortToggle}
                align="center"
                className="whitespace-nowrap"
              />
            </tr>
          </thead>
          <tbody>
            {sortedCriterionRows.map(({ entry, originalIndex }) => {
              const rangeLabel = `${entry.criterion.minScore === null ? "?" : String(entry.criterion.minScore)} to ${String(entry.criterion.maxScore)}`;
              const stickyCellBg = entry.exceedsThreshold
                ? "bg-[color-mix(in_oklab,var(--color-warning)_10%,var(--color-base-100))] group-hover:bg-[color-mix(in_oklab,var(--color-warning)_15%,var(--color-base-100))]"
                : "bg-base-100 group-hover:bg-[color-mix(in_oklab,var(--color-base-200)_60%,var(--color-base-100))]";
              return (
                <tr
                  key={entry.criterion.id}
                  className={
                    entry.exceedsThreshold
                      ? "group bg-warning/10 hover:bg-warning/15"
                      : "group hover:bg-base-200/60"
                  }
                >
                  <td
                    className={`w-12 min-w-12 max-w-12 sticky left-0 z-10 font-mono text-xs text-base-content/70 tabular-nums ${stickyCellBg}`}
                  >
                    {originalIndex}
                  </td>
                  <td
                    className={`min-w-44 max-w-64 sticky left-12 z-10 font-medium border-r border-base-300 ${stickyCellBg}`}
                  >
                    {entry.criterion.name}
                  </td>
                  <td className="text-center font-mono text-xs tabular-nums whitespace-nowrap">
                    {rangeLabel}
                  </td>
                  {itemGrades.map((grade) => {
                    const score = grade.scores[entry.criterion.id];
                    const hasScore =
                      score !== undefined && Number.isFinite(score);
                    return (
                      <td
                        key={grade.id}
                        className={`text-center font-mono tabular-nums whitespace-nowrap ${hasScore ? "" : "opacity-40"}`}
                      >
                        {hasScore ? score : "—"}
                      </td>
                    );
                  })}
                  <td className="text-center font-mono tabular-nums whitespace-nowrap">
                    {entry.averageScore ?? "—"}
                  </td>
                  <td
                    className={`text-center font-mono tabular-nums whitespace-nowrap ${
                      entry.exceedsThreshold
                        ? "text-warning font-bold"
                        : "font-semibold"
                    }`}
                  >
                    {entry.diff}
                  </td>
                </tr>
              );
            })}
            <tr className="font-bold border-t-2 border-base-300">
              <td className="w-12 min-w-12 max-w-12 sticky left-0 z-10 bg-base-100" />
              <td className="min-w-44 max-w-64 sticky left-12 z-10 bg-base-100 border-r border-base-300">
                Total
              </td>
              <td />
              {itemGrades.map((grade) => {
                const scoredCount = snapshot.config.rubric.criteria.filter(
                  (criterion) => {
                    const score = grade.scores[criterion.id];
                    return score !== undefined && Number.isFinite(score);
                  },
                ).length;
                return (
                  <td
                    key={grade.id}
                    className="text-center font-mono tabular-nums whitespace-nowrap"
                  >
                    {scoredCount < totalCriteria
                      ? `${String(grade.totalScore)} (${String(scoredCount)}/${String(totalCriteria)})`
                      : grade.totalScore}
                  </td>
                );
              })}
              <td className="text-center font-mono tabular-nums whitespace-nowrap">
                {aggregatedItemScore ?? "—"}
              </td>
              <td
                className={`text-center font-mono tabular-nums whitespace-nowrap ${
                  itemDiff.hasTotalDiffWarning ? "text-warning font-bold" : ""
                }`}
              >
                {itemDiff.totalDiff ?? "—"}
              </td>
            </tr>
            {isHost && itemGrades.length > 0 && (
              <tr className="bg-base-200/40">
                <td className="w-12 min-w-12 max-w-12 sticky left-0 z-10 bg-[color-mix(in_oklab,var(--color-base-200)_40%,var(--color-base-100))]" />
                <td className="min-w-44 max-w-64 sticky left-12 z-10 bg-[color-mix(in_oklab,var(--color-base-200)_40%,var(--color-base-100))] border-r border-base-300 text-xs font-semibold uppercase tracking-wider text-base-content/70">
                  Action
                </td>
                <td />
                {itemGrades.map((grade) => (
                  <td key={grade.id} className="text-center whitespace-nowrap">
                    <button
                      type="button"
                      className="btn btn-xs btn-error btn-outline"
                      onClick={() => {
                        openDeleteDialog(grade);
                      }}
                    >
                      Delete
                    </button>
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
