import { useEffect, useMemo, useState } from "react";
import type { ReactElement } from "react";
import { computeItemDiff, isItemDiffFlagged } from "../controller/DiffEngine";
import type { RoomController } from "../controller/RoomController";
import {
  buildDisambiguatedJudgeLabels,
  computeAggregatedItemScore,
  countCoveredCriteria,
  filterVisibleGrades,
  isPassScore,
  resolveJudgeKey,
} from "../controller/ScoringEngine";
import type { RoomSnapshot, SubmissionItem } from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { DisqualifyItemDialog } from "./components/DisqualifyItemDialog";
import { SortableHeader } from "./components/SortableHeader";
import { StatCard } from "./components/StatCard";
import { TablePaginationFooter } from "./components/TablePaginationFooter";
import { TooltipWrapper } from "./components/TooltipWrapper";
import { buildShareableRoomUrl } from "./RouterHelper";

type FilterTab =
  "all" | "ungraded" | "partial" | "complete" | "high_diff" | "disqualified";
type SortKey = "index" | "submission" | "status" | "final" | "diff" | "result";
type SortDir = "asc" | "desc";

interface DashboardViewProps {
  controller: RoomController;
  snapshot: RoomSnapshot;
  judgeName: string;
  judgeId: string;
  isHost: boolean;
  onStartGradingItem: (item: SubmissionItem) => void;
  onOpenItemDiff: (item: SubmissionItem) => void;
  onLeaveRoom?: () => void;
}

/**
 * Renders the room dashboard with three KPI cards, search filters, and submission table.
 *
 * @param props controller, synchronized snapshot, viewer identity, and navigation callbacks
 * @returns dashboard view component
 */
export function DashboardView({
  controller,
  snapshot,
  judgeName,
  judgeId,
  isHost,
  onStartGradingItem,
  onOpenItemDiff,
  onLeaveRoom,
}: DashboardViewProps): ReactElement {
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortKey, setSortKey] = useState<SortKey>("index");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [unlockTarget, setUnlockTarget] = useState<{
    itemId: string;
    holderName: string;
    holderId?: string;
  } | null>(null);
  const [disqualifyTarget, setDisqualifyTarget] =
    useState<SubmissionItem | null>(null);
  const [disqualifyError, setDisqualifyError] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<SubmissionItem | null>(
    null,
  );
  const [isMutatingDisqualification, setIsMutatingDisqualification] =
    useState<boolean>(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 767px)").matches
      : false,
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 767px)");
    const handleChange = (event: MediaQueryListEvent): void => {
      setIsMobileViewport(event.matches);
    };
    mediaQuery.addEventListener("change", handleChange);
    return (): void => {
      mediaQuery.removeEventListener("change", handleChange);
    };
  }, []);

  const gradingLocked = snapshot.config.rules.gradingLocked === true;
  const isConcurrentMode =
    (snapshot.config.rules.itemLockMode ?? "single") === "concurrent";
  const assignmentMode = snapshot.config.rules.assignmentMode ?? "random";
  const allowRegrading = snapshot.config.rules.allowRegrading;
  const passCutoff = snapshot.config.rules.passCutoff;
  const viewerKey = resolveJudgeKey({ judgeId, judgeName });

  const gradesByItemId = useMemo(() => {
    const grouped = new Map<string, RoomSnapshot["grades"]>();
    for (const grade of snapshot.grades) {
      const grades = grouped.get(grade.itemId) ?? [];
      grades.push(grade);
      grouped.set(grade.itemId, grades);
    }
    return grouped;
  }, [snapshot.grades]);

  const locksByItemId = useMemo(() => {
    const grouped = new Map<string, RoomSnapshot["locks"]>();
    for (const lock of snapshot.locks) {
      const locks = grouped.get(lock.itemId) ?? [];
      locks.push(lock);
      grouped.set(lock.itemId, locks);
    }
    return grouped;
  }, [snapshot.locks]);

  const judgeLabels = useMemo(
    () => buildDisambiguatedJudgeLabels(snapshot.grades),
    [snapshot.grades],
  );

  const itemRows = useMemo(() => {
    return snapshot.items.map((item, index) => {
      const rawGrades = gradesByItemId.get(item.id) ?? [];
      const rawCount =
        snapshot.gradeCountsByItem?.[item.id] ?? rawGrades.length;
      const hasViewerGraded = rawGrades.some(
        (grade) =>
          resolveJudgeKey({
            judgeId: grade.judgeId,
            judgeName: grade.judgeName,
          }) === viewerKey,
      );
      const visibleGrades = filterVisibleGrades(
        rawGrades,
        snapshot.config.rules,
        judgeName,
        isHost,
        judgeId,
        snapshot.config.rubric,
      );
      const activeLock = (locksByItemId.get(item.id) ?? []).find(
        (lock) => lock.itemId === item.id && lock.expiresAt > Date.now(),
      );
      const finalScore = computeAggregatedItemScore(
        visibleGrades,
        snapshot.config.rubric,
        snapshot.config.rules,
      );
      const coveredCriteria = countCoveredCriteria(
        visibleGrades,
        snapshot.config.rubric,
      );
      const totalCriteria = snapshot.config.rubric.criteria.length;
      const isCoverageIncomplete =
        snapshot.config.rules.allowBlankScores === true &&
        visibleGrades.length > 0 &&
        coveredCriteria < totalCriteria;
      const diff = computeItemDiff(
        item,
        visibleGrades,
        snapshot.config.rubric,
        snapshot.config.rules,
      );
      const passStatus = isCoverageIncomplete
        ? null
        : isPassScore(finalScore, passCutoff);
      return {
        originalIndex: index + 1,
        item,
        rawCount,
        hasViewerGraded,
        visibleGrades,
        activeLock,
        finalScore,
        coveredCriteria,
        totalCriteria,
        isCoverageIncomplete,
        diff,
        passStatus,
      };
    });
  }, [
    gradesByItemId,
    isHost,
    judgeId,
    judgeName,
    locksByItemId,
    passCutoff,
    snapshot,
    viewerKey,
  ]);

  const activeItemRows = itemRows.filter(
    (row) => row.item.disqualified !== true,
  );
  const completedCount = activeItemRows.filter(
    (row) => row.rawCount >= snapshot.config.rules.judgesPerItem,
  ).length;
  const scoredRows = activeItemRows.filter((row) => row.passStatus !== null);
  const passingCount = scoredRows.filter(
    (row) => row.passStatus === true,
  ).length;
  const highDiffCount = activeItemRows.filter((row) =>
    isItemDiffFlagged(row.diff),
  ).length;
  const diffWarningDescription = `Total ≥ ${String(snapshot.config.rules.totalDiffThreshold)} or Criterion ≥ ${String(snapshot.config.rules.criterionDiffThreshold)}`;

  const filteredRows = useMemo(() => {
    const target = snapshot.config.rules.judgesPerItem;
    const normalizedQuery = searchQuery.trim().toLowerCase();
    return itemRows.filter((row) => {
      const matchesQuery =
        normalizedQuery.length === 0 ||
        row.item.id.toLowerCase().includes(normalizedQuery) ||
        row.item.name.toLowerCase().includes(normalizedQuery) ||
        row.item.tag.toLowerCase().includes(normalizedQuery);
      if (!matchesQuery) {
        return false;
      }
      if (filterTab === "disqualified") {
        return row.item.disqualified === true;
      }
      if (filterTab === "ungraded") {
        return row.item.disqualified !== true && row.rawCount === 0;
      }
      if (filterTab === "partial") {
        return (
          row.item.disqualified !== true &&
          row.rawCount > 0 &&
          row.rawCount < target
        );
      }
      if (filterTab === "complete") {
        return row.item.disqualified !== true && row.rawCount >= target;
      }
      if (filterTab === "high_diff") {
        return row.item.disqualified !== true && isItemDiffFlagged(row.diff);
      }
      return true;
    });
  }, [filterTab, itemRows, searchQuery, snapshot.config.rules]);

  const sortedRows = useMemo(() => {
    const copy = [...filteredRows];
    if (sortKey === "index" && sortDir === "asc") {
      return copy;
    }
    const factor = sortDir === "asc" ? 1 : -1;
    copy.sort((left, right) => {
      if (sortKey === "index") {
        return (left.originalIndex - right.originalIndex) * factor;
      }
      if (sortKey === "submission") {
        return (
          left.item.name.localeCompare(right.item.name, undefined, {
            sensitivity: "base",
          }) * factor
        );
      }
      if (sortKey === "status") {
        return (left.rawCount - right.rawCount) * factor;
      }
      if (sortKey === "final") {
        if (left.finalScore === null && right.finalScore === null) {
          return left.originalIndex - right.originalIndex;
        }
        if (left.finalScore === null) {
          return 1;
        }
        if (right.finalScore === null) {
          return -1;
        }
        return (left.finalScore - right.finalScore) * factor;
      }
      if (sortKey === "diff") {
        const leftDiff =
          left.visibleGrades.length >= 2 ? left.diff.totalDiff : null;
        const rightDiff =
          right.visibleGrades.length >= 2 ? right.diff.totalDiff : null;
        if (leftDiff === null && rightDiff === null) {
          return left.originalIndex - right.originalIndex;
        }
        if (leftDiff === null) {
          return 1;
        }
        if (rightDiff === null) {
          return -1;
        }
        return (leftDiff - rightDiff) * factor;
      }
      const rankStatus = (status: boolean | null): number =>
        status === true ? 2 : status === false ? 1 : 0;
      return (
        (rankStatus(left.passStatus) - rankStatus(right.passStatus)) * factor
      );
    });
    return copy;
  }, [filteredRows, sortDir, sortKey]);

  const handleSortToggle = (key: SortKey): void => {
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

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, pageCount);
  const visibleRows = sortedRows.slice(
    (safeCurrentPage - 1) * pageSize,
    safeCurrentPage * pageSize,
  );

  const handleStartRandom = (): void => {
    if (gradingLocked && !isHost) {
      return;
    }
    setNotice(null);
    const picked = controller.pickRandomItem(snapshot, judgeName, judgeId);
    if (picked === null) {
      setNotice("All items have been graded or are currently being graded.");
      return;
    }
    onStartGradingItem(picked);
  };

  const handleRefresh = async (): Promise<void> => {
    setErrorMessage(null);
    try {
      await controller.getSnapshot();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleHostUnlock = async (
    itemId: string,
    holderName: string,
  ): Promise<void> => {
    setErrorMessage(null);
    try {
      await controller.releaseLock(
        itemId,
        holderName,
        true,
        unlockTarget?.holderId,
      );
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleCopyRoomLink = async (): Promise<void> => {
    const shareUrl = buildShareableRoomUrl(
      snapshot.config.roomId,
      snapshot.config.rules,
    );
    await navigator.clipboard.writeText(shareUrl);
    setCopiedLink(true);
    setTimeout(() => {
      setCopiedLink(false);
    }, 2000);
  };

  const handleConfirmDisqualify = async (reason: string): Promise<void> => {
    if (disqualifyTarget === null) {
      return;
    }
    setDisqualifyError(null);
    setErrorMessage(null);
    setIsMutatingDisqualification(true);
    try {
      await controller.setItemDisqualification(
        disqualifyTarget.id,
        true,
        reason,
      );
      setDisqualifyTarget(null);
    } catch (error: unknown) {
      setDisqualifyError(toErrorMessage(error));
    } finally {
      setIsMutatingDisqualification(false);
    }
  };

  const handleConfirmRestore = async (): Promise<void> => {
    if (restoreTarget === null) {
      return;
    }
    setErrorMessage(null);
    setIsMutatingDisqualification(true);
    try {
      await controller.setItemDisqualification(restoreTarget.id, false);
      setRestoreTarget(null);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    } finally {
      setIsMutatingDisqualification(false);
    }
  };

  const progressPercent =
    activeItemRows.length > 0
      ? Math.round((completedCount / activeItemRows.length) * 100)
      : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2
            className="text-xl font-bold truncate"
            title={snapshot.config.title}
          >
            {snapshot.config.title}
          </h2>
          <p className="text-xs opacity-70 mt-0.5 truncate">
            Host: {snapshot.config.hostName} · Peers: {snapshot.connectedPeers}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => {
              void handleCopyRoomLink();
            }}
          >
            {copiedLink ? "Copied" : "Share"}
          </button>
          <TooltipWrapper
            text={
              gradingLocked && !isHost
                ? "Grading is locked by the host."
                : undefined
            }
            focusable={gradingLocked && !isHost}
          >
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={gradingLocked && !isHost}
              onClick={handleStartRandom}
            >
              Start
            </button>
          </TooltipWrapper>
          {onLeaveRoom !== undefined && (
            <button
              type="button"
              className="btn btn-sm btn-outline btn-error"
              onClick={onLeaveRoom}
            >
              Leave
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <StatCard
          label="Progress"
          value={`${String(completedCount)} / ${String(activeItemRows.length)}`}
          footer={
            <progress
              className="progress progress-primary w-full"
              value={progressPercent}
              max={100}
            />
          }
        />
        <StatCard
          label="Pass"
          value={`${String(passingCount)} / ${String(scoredRows.length)}`}
          sublabel={`Final score ≥ ${String(passCutoff)}`}
          accentClass="text-primary"
        />
        <StatCard
          label="Disagreement"
          value={String(highDiffCount)}
          sublabel={diffWarningDescription}
          accentClass={highDiffCount > 0 ? "text-secondary" : undefined}
        />
      </div>

      {notice !== null && (
        <div role="status" className="alert alert-info text-xs">
          <span>{notice}</span>
        </div>
      )}

      {errorMessage !== null && (
        <div role="alert" className="alert alert-error text-xs">
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["all", "All"],
              ["ungraded", "Ungraded"],
              ["partial", "Partial"],
              ["complete", "Complete"],
              ["high_diff", "Flagged"],
              ["disqualified", "Disqualified"],
            ] as const
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              className={`btn btn-xs ${
                filterTab === tabKey ? "btn-primary" : "btn-outline"
              }`}
              onClick={() => {
                setFilterTab(tabKey);
                setCurrentPage(1);
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            placeholder="Search..."
            aria-label="Search submissions"
            className="input input-bordered input-xs w-48"
            value={searchQuery}
            onChange={(event) => {
              setSearchQuery(event.target.value);
              setCurrentPage(1);
            }}
          />
          <button
            type="button"
            className="btn btn-xs btn-outline"
            onClick={() => {
              void handleRefresh();
            }}
          >
            Refresh
          </button>
        </div>
      </div>

      {isMobileViewport ? (
        <div className="space-y-2.5">
          {sortedRows.length === 0 && (
            <div className="bg-base-100 rounded-xl border border-base-300 text-center py-8 opacity-70 text-xs">
              No submissions match the current filter.
            </div>
          )}
          {visibleRows.map((row) => {
            const formatLabel =
              row.item.media?.kind ??
              (row.item.externalUrl.length > 0 ? "link" : "none");
            const isDisqualified = row.item.disqualified === true;
            const hasDiffWarning =
              !isDisqualified && isItemDiffFlagged(row.diff);
            const alertRowHighlight = snapshot.config.rules.alertRowHighlight;
            const diffRowHighlight = snapshot.config.rules.diffRowHighlight;
            const hasAlertHighlight =
              alertRowHighlight === "disqualified"
                ? isDisqualified
                : alertRowHighlight === "fail_and_disqualified"
                  ? isDisqualified || row.passStatus === false
                  : false;
            const hasDiffHighlight =
              !isDisqualified &&
              (diffRowHighlight === "total"
                ? row.diff.hasTotalDiffWarning
                : diffRowHighlight === "any"
                  ? row.diff.hasTotalDiffWarning ||
                    row.diff.hasCriterionDiffWarning
                  : false);
            const disqualifiedTooltip = isDisqualified
              ? "This submission has been disqualified."
              : undefined;
            const judgeActionTooltip = isDisqualified
              ? "This submission has been disqualified."
              : gradingLocked
                ? "Grading is locked by the host."
                : undefined;

            return (
              <div
                key={row.item.id}
                className={`rounded-xl border border-base-300 p-3.5 space-y-2.5 ${
                  hasAlertHighlight
                    ? "bg-error/10"
                    : hasDiffHighlight
                      ? "bg-warning/10"
                      : "bg-base-100"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div
                      className="font-semibold text-sm truncate"
                      title={row.item.name}
                    >
                      <span className="font-mono text-xs opacity-60 mr-1.5 tabular-nums">
                        #{row.originalIndex}
                      </span>
                      {row.item.name}
                    </div>
                    <div className="text-xs opacity-70 font-mono truncate mt-0.5">
                      {row.item.id} · {formatLabel.toUpperCase()}
                      {row.item.tag.length > 0 ? ` · ${row.item.tag}` : ""}
                    </div>
                  </div>
                  <div className="shrink-0">
                    {isDisqualified ? (
                      <span
                        className="badge badge-error badge-sm min-w-24 justify-center"
                        title={row.item.disqualifiedReason}
                      >
                        Disqualified
                      </span>
                    ) : row.passStatus === null ? (
                      <span
                        className="badge badge-ghost badge-sm min-w-24 justify-center"
                        title={
                          row.isCoverageIncomplete
                            ? `${String(row.coveredCriteria)} of ${String(row.totalCriteria)} criteria scored`
                            : undefined
                        }
                      >
                        Pending
                      </span>
                    ) : row.passStatus ? (
                      <span className="badge badge-primary badge-sm min-w-24 justify-center">
                        Pass
                      </span>
                    ) : (
                      <span className="badge badge-error badge-sm min-w-24 justify-center">
                        Fail
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="badge badge-outline badge-sm font-mono tabular-nums">
                    {row.rawCount} / {snapshot.config.rules.judgesPerItem}
                  </span>
                  <span className="font-mono tabular-nums">
                    <span className="opacity-65">Final: </span>
                    <span className="font-semibold">
                      {row.finalScore ?? "-"}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums">
                    <span className="opacity-65">Diff: </span>
                    <span
                      className={hasDiffWarning ? "text-warning font-bold" : ""}
                    >
                      {row.visibleGrades.length >= 2
                        ? (row.diff.totalDiff ?? "—")
                        : "-"}
                    </span>
                  </span>
                </div>

                {(row.visibleGrades.length > 0 ||
                  row.rawCount > 0 ||
                  (!isConcurrentMode && row.activeLock !== undefined)) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {row.visibleGrades.map((grade) => {
                      const label =
                        judgeLabels.get(grade.id) ?? grade.judgeName;
                      const scoredCount =
                        snapshot.config.rubric.criteria.filter((criterion) => {
                          const score = grade.scores[criterion.id];
                          return score !== undefined && Number.isFinite(score);
                        }).length;
                      const scoreSuffix =
                        scoredCount < row.totalCriteria
                          ? `: ${String(grade.totalScore)} (${String(scoredCount)}/${String(row.totalCriteria)})`
                          : `: ${String(grade.totalScore)}`;
                      return (
                        <span
                          key={grade.id}
                          className="badge badge-neutral badge-sm font-mono tabular-nums"
                        >
                          {label}
                          {scoreSuffix}
                        </span>
                      );
                    })}
                    {row.visibleGrades.length === 0 && row.rawCount > 0 && (
                      <span className="text-xs opacity-60">Blind</span>
                    )}
                    {!isConcurrentMode && row.activeLock !== undefined && (
                      <div className="inline-flex items-center gap-1.5">
                        <span className="badge badge-secondary badge-sm font-mono">
                          {row.activeLock.judgeName}: Locked
                        </span>
                        {isHost && (
                          <button
                            type="button"
                            className="btn btn-xs btn-outline"
                            onClick={() => {
                              if (row.activeLock !== undefined) {
                                setUnlockTarget({
                                  itemId: row.item.id,
                                  holderName: row.activeLock.judgeName,
                                  ...(row.activeLock.judgeId !== undefined
                                    ? { holderId: row.activeLock.judgeId }
                                    : {}),
                                });
                              }
                            }}
                          >
                            Unlock
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1 border-t border-base-300">
                  {isHost &&
                    (isDisqualified ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => {
                          setRestoreTarget(row.item);
                        }}
                      >
                        Restore
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline btn-error"
                        onClick={() => {
                          setDisqualifyError(null);
                          setDisqualifyTarget(row.item);
                        }}
                      >
                        Disqualify
                      </button>
                    ))}
                  {isHost ? (
                    <TooltipWrapper
                      text={disqualifiedTooltip}
                      focusable={isDisqualified}
                    >
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={isDisqualified}
                        title={disqualifiedTooltip}
                        onClick={() => {
                          onStartGradingItem(row.item);
                        }}
                      >
                        {row.hasViewerGraded ? "Edit" : "Grade"}
                      </button>
                    </TooltipWrapper>
                  ) : row.hasViewerGraded ? (
                    allowRegrading ? (
                      <TooltipWrapper
                        text={judgeActionTooltip}
                        focusable={gradingLocked || isDisqualified}
                      >
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={gradingLocked || isDisqualified}
                          title={judgeActionTooltip}
                          onClick={() => {
                            onStartGradingItem(row.item);
                          }}
                        >
                          Edit
                        </button>
                      </TooltipWrapper>
                    ) : (
                      <span className="text-xs text-base-content/60 px-2">
                        Submitted
                      </span>
                    )
                  ) : assignmentMode === "manual" ? (
                    <TooltipWrapper
                      text={judgeActionTooltip}
                      focusable={gradingLocked || isDisqualified}
                    >
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={gradingLocked || isDisqualified}
                        title={judgeActionTooltip}
                        onClick={() => {
                          onStartGradingItem(row.item);
                        }}
                      >
                        Grade
                      </button>
                    </TooltipWrapper>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-sm btn-outline"
                    onClick={() => {
                      onOpenItemDiff(row.item);
                    }}
                  >
                    Compare
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="dashboard-items-caption"
          className="overflow-x-auto bg-base-100 rounded-xl border border-base-300"
        >
          <table className="table table-xs lg:table-sm">
            <caption id="dashboard-items-caption" className="sr-only">
              Submission items
            </caption>
            <thead className="bg-base-200 text-xs uppercase tracking-wider">
              <tr>
                <SortableHeader
                  label="#"
                  columnKey="index"
                  activeKey={sortKey}
                  direction={sortDir}
                  onToggle={handleSortToggle}
                  className="hidden lg:table-cell w-12"
                />
                <SortableHeader
                  label="Submission"
                  columnKey="submission"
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
                <th scope="col">Reviews</th>
                <SortableHeader
                  label="Final"
                  columnKey="final"
                  activeKey={sortKey}
                  direction={sortDir}
                  onToggle={handleSortToggle}
                />
                <SortableHeader
                  label="Diff"
                  columnKey="diff"
                  activeKey={sortKey}
                  direction={sortDir}
                  onToggle={handleSortToggle}
                />
                <SortableHeader
                  label="Result"
                  columnKey="result"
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
              {sortedRows.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="text-center py-8 opacity-70 text-xs"
                  >
                    No submissions match the current filter.
                  </td>
                </tr>
              )}
              {visibleRows.map((row) => {
                const formatLabel =
                  row.item.media?.kind ??
                  (row.item.externalUrl.length > 0 ? "link" : "none");
                const isDisqualified = row.item.disqualified === true;
                const hasDiffWarning =
                  !isDisqualified && isItemDiffFlagged(row.diff);
                const alertRowHighlight =
                  snapshot.config.rules.alertRowHighlight;
                const diffRowHighlight = snapshot.config.rules.diffRowHighlight;
                const hasAlertHighlight =
                  alertRowHighlight === "disqualified"
                    ? isDisqualified
                    : alertRowHighlight === "fail_and_disqualified"
                      ? isDisqualified || row.passStatus === false
                      : false;
                const hasDiffHighlight =
                  !isDisqualified &&
                  (diffRowHighlight === "total"
                    ? row.diff.hasTotalDiffWarning
                    : diffRowHighlight === "any"
                      ? row.diff.hasTotalDiffWarning ||
                        row.diff.hasCriterionDiffWarning
                      : false);
                const disqualifiedTooltip = isDisqualified
                  ? "This submission has been disqualified."
                  : undefined;
                const judgeActionTooltip = isDisqualified
                  ? "This submission has been disqualified."
                  : gradingLocked
                    ? "Grading is locked by the host."
                    : undefined;

                return (
                  <tr
                    key={row.item.id}
                    className={
                      hasAlertHighlight
                        ? "bg-error/10 hover:bg-error/15"
                        : hasDiffHighlight
                          ? "bg-warning/10 hover:bg-warning/15"
                          : "hover:bg-base-200/60"
                    }
                  >
                    <td className="hidden lg:table-cell font-mono text-xs opacity-70 tabular-nums">
                      {row.originalIndex}
                    </td>
                    <td className="max-w-xs">
                      <div
                        className="font-semibold truncate"
                        title={row.item.name}
                      >
                        {row.item.name}
                      </div>
                      <div className="text-xs opacity-70 font-mono truncate">
                        {row.item.id} · {formatLabel.toUpperCase()}
                        {row.item.tag.length > 0 ? ` · ${row.item.tag}` : ""}
                      </div>
                    </td>
                    <td>
                      <span className="badge badge-outline badge-sm font-mono whitespace-nowrap">
                        {row.rawCount} / {snapshot.config.rules.judgesPerItem}
                      </span>
                    </td>
                    <td>
                      <div className="flex flex-col items-start gap-1">
                        {row.visibleGrades.map((grade) => {
                          const label =
                            judgeLabels.get(grade.id) ?? grade.judgeName;
                          const scoredCount =
                            snapshot.config.rubric.criteria.filter(
                              (criterion) => {
                                const score = grade.scores[criterion.id];
                                return (
                                  score !== undefined && Number.isFinite(score)
                                );
                              },
                            ).length;
                          const scoreSuffix =
                            scoredCount < row.totalCriteria
                              ? `: ${String(grade.totalScore)} (${String(scoredCount)}/${String(row.totalCriteria)})`
                              : `: ${String(grade.totalScore)}`;
                          const reviewLabel = `${label}${scoreSuffix}`;
                          return (
                            <div
                              key={grade.id}
                              className="flex items-center gap-1.5"
                            >
                              <span
                                className="badge badge-neutral badge-sm font-mono max-w-48 inline-flex items-center"
                                title={reviewLabel}
                              >
                                <span className="truncate min-w-0">
                                  {label}
                                </span>
                                <span className="shrink-0 tabular-nums">
                                  {scoreSuffix}
                                </span>
                              </span>
                            </div>
                          );
                        })}
                        {row.visibleGrades.length === 0 && row.rawCount > 0 && (
                          <span className="text-xs opacity-60">Blind</span>
                        )}
                        {!isConcurrentMode && row.activeLock !== undefined && (
                          <div className="flex items-center gap-1.5">
                            <span
                              className="badge badge-secondary badge-sm font-mono max-w-48 inline-flex items-center"
                              title={`${row.activeLock.judgeName}: Locked`}
                            >
                              <span className="truncate min-w-0">
                                {row.activeLock.judgeName}
                              </span>
                              <span className="shrink-0">: Locked</span>
                            </span>
                            {isHost && (
                              <button
                                type="button"
                                className="btn btn-xs btn-outline"
                                onClick={() => {
                                  if (row.activeLock !== undefined) {
                                    setUnlockTarget({
                                      itemId: row.item.id,
                                      holderName: row.activeLock.judgeName,
                                      ...(row.activeLock.judgeId !== undefined
                                        ? { holderId: row.activeLock.judgeId }
                                        : {}),
                                    });
                                  }
                                }}
                              >
                                Unlock
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="font-mono font-semibold tabular-nums">
                      {row.finalScore ?? "-"}
                    </td>
                    <td className="font-mono tabular-nums">
                      {row.visibleGrades.length >= 2 ? (
                        row.diff.totalDiff !== null ? (
                          <span
                            className={
                              hasDiffWarning ? "text-warning font-bold" : ""
                            }
                          >
                            {row.diff.totalDiff}
                          </span>
                        ) : (
                          <span className="opacity-50">—</span>
                        )
                      ) : (
                        <span className="opacity-50">-</span>
                      )}
                    </td>
                    <td>
                      {isDisqualified ? (
                        <span
                          className="badge badge-error badge-sm min-w-20 lg:min-w-24 justify-center"
                          title={row.item.disqualifiedReason}
                        >
                          Disqualified
                        </span>
                      ) : (
                        <>
                          {row.passStatus === null && (
                            <span
                              className="badge badge-ghost badge-sm min-w-20 lg:min-w-24 justify-center"
                              title={
                                row.isCoverageIncomplete
                                  ? `${String(row.coveredCriteria)} of ${String(row.totalCriteria)} criteria scored`
                                  : undefined
                              }
                            >
                              Pending
                            </span>
                          )}
                          {row.passStatus === true && (
                            <span className="badge badge-primary badge-sm min-w-20 lg:min-w-24 justify-center">
                              Pass
                            </span>
                          )}
                          {row.passStatus === false && (
                            <span className="badge badge-error badge-sm min-w-20 lg:min-w-24 justify-center">
                              Fail
                            </span>
                          )}
                        </>
                      )}
                    </td>
                    <td className="text-right space-x-1.5 whitespace-nowrap">
                      {isHost &&
                        (isDisqualified ? (
                          <button
                            type="button"
                            className="btn btn-xs btn-outline"
                            onClick={() => {
                              setRestoreTarget(row.item);
                            }}
                          >
                            Restore
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-xs btn-outline btn-error"
                            onClick={() => {
                              setDisqualifyError(null);
                              setDisqualifyTarget(row.item);
                            }}
                          >
                            Disqualify
                          </button>
                        ))}
                      {isHost ? (
                        <TooltipWrapper
                          text={disqualifiedTooltip}
                          focusable={isDisqualified}
                        >
                          <button
                            type="button"
                            className="btn btn-xs btn-primary"
                            disabled={isDisqualified}
                            title={disqualifiedTooltip}
                            onClick={() => {
                              onStartGradingItem(row.item);
                            }}
                          >
                            {row.hasViewerGraded ? "Edit" : "Grade"}
                          </button>
                        </TooltipWrapper>
                      ) : row.hasViewerGraded ? (
                        allowRegrading ? (
                          <TooltipWrapper
                            text={judgeActionTooltip}
                            focusable={gradingLocked || isDisqualified}
                          >
                            <button
                              type="button"
                              className="btn btn-xs btn-primary"
                              disabled={gradingLocked || isDisqualified}
                              title={judgeActionTooltip}
                              onClick={() => {
                                onStartGradingItem(row.item);
                              }}
                            >
                              Edit
                            </button>
                          </TooltipWrapper>
                        ) : (
                          <span className="text-xs text-base-content/60 px-2">
                            Submitted
                          </span>
                        )
                      ) : assignmentMode === "manual" ? (
                        <TooltipWrapper
                          text={judgeActionTooltip}
                          focusable={gradingLocked || isDisqualified}
                        >
                          <button
                            type="button"
                            className="btn btn-xs btn-primary"
                            disabled={gradingLocked || isDisqualified}
                            title={judgeActionTooltip}
                            onClick={() => {
                              onStartGradingItem(row.item);
                            }}
                          >
                            Grade
                          </button>
                        </TooltipWrapper>
                      ) : null}
                      <button
                        type="button"
                        className="btn btn-xs btn-outline"
                        onClick={() => {
                          onOpenItemDiff(row.item);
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
      )}

      <TablePaginationFooter
        totalCount={filteredRows.length}
        currentPage={safeCurrentPage}
        pageSize={pageSize}
        itemLabel="items"
        selectId="dashboard-page-size"
        onPageChange={setCurrentPage}
        onPageSizeChange={(nextSize) => {
          setPageSize(nextSize);
          setCurrentPage(1);
        }}
      />

      <ConfirmDialog
        open={unlockTarget !== null}
        title="Force Unlock"
        message={
          unlockTarget !== null
            ? `Release the active grading lock held by ${unlockTarget.holderName} on ${unlockTarget.itemId}?`
            : ""
        }
        confirmLabel="Unlock"
        destructive
        onConfirm={() => {
          const target = unlockTarget;
          setUnlockTarget(null);
          if (target !== null) {
            void handleHostUnlock(target.itemId, target.holderName);
          }
        }}
        onCancel={() => {
          setUnlockTarget(null);
        }}
      />

      <DisqualifyItemDialog
        item={disqualifyTarget}
        busy={isMutatingDisqualification}
        errorMessage={disqualifyError}
        onConfirm={(reason) => {
          void handleConfirmDisqualify(reason);
        }}
        onClose={() => {
          setDisqualifyTarget(null);
          setDisqualifyError(null);
        }}
      />

      <ConfirmDialog
        open={restoreTarget !== null}
        title="Restore Submission"
        message={
          restoreTarget !== null
            ? `Restore "${restoreTarget.name}" (${restoreTarget.id}) to active grading? Existing reviews will be preserved.`
            : ""
        }
        confirmLabel="Restore"
        busy={isMutatingDisqualification}
        onConfirm={() => {
          void handleConfirmRestore();
        }}
        onCancel={() => {
          setRestoreTarget(null);
        }}
      />
    </div>
  );
}
