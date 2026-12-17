import { useState, type JSX } from "react";
import type { RoomController } from "../../controller/RoomController";
import { resolveJudgeKey } from "../../controller/ScoringEngine";
import type { RoomSnapshot } from "../../model/DomainTypes";
import { toErrorMessage } from "../../util/GuardHelper";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { SortableHeader } from "../components/SortableHeader";
import { PresenceBadge, RoleBadge } from "../components/StatusBadge";
import { toggleTableSort } from "../components/TableSortHelper";
import { TableToolbar } from "../components/TableToolbar";
import { TooltipWrapper } from "../components/TooltipWrapper";

const DELETE_JUDGE_LOCKED_TOOLTIP = "Lock grading to delete judge data.";

type JudgeSortKey = "name" | "status" | "graded" | "average";
type SortDir = "asc" | "desc";

interface JudgeSummaryRow {
  readonly key: string;
  readonly judgeName: string;
  readonly judgeId: string | undefined;
  readonly isOnline: boolean;
  readonly isHost: boolean;
  readonly gradedCount: number;
  readonly averageScore: number | null;
  readonly activeLockItemId: string | undefined;
  readonly activeLockHolderName: string | undefined;
  readonly activeLockHolderId: string | undefined;
}

/**
 * Props for the Judges management tab.
 */
export interface ManageJudgesTabProps {
  readonly controller: RoomController;
  readonly snapshot: RoomSnapshot;
  readonly judgeName: string;
  readonly judgeId: string;
  readonly isHost: boolean;
  readonly isBusy: boolean;
  readonly isConcurrentMode: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onActionError: (message: string) => void;
  readonly onClearFeedback: () => void;
}

/**
 * Renders the judge presence, grading progress, and active lock management table.
 */
export function ManageJudgesTab({
  controller,
  snapshot,
  judgeName,
  judgeId,
  isHost,
  isBusy,
  isConcurrentMode,
  onBusyChange,
  onActionError,
  onClearFeedback,
}: ManageJudgesTabProps): JSX.Element {
  const [judgeSearch, setJudgeSearch] = useState("");
  const [judgeSortKey, setJudgeSortKey] = useState<JudgeSortKey>("status");
  const [judgeSortDir, setJudgeSortDir] = useState<SortDir>("asc");
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [deletingJudge, setDeletingJudge] = useState<JudgeSummaryRow | null>(
    null,
  );

  const isGradingLocked = snapshot.config.rules.gradingLocked === true;
  const currentViewerKey = resolveJudgeKey({ judgeId, judgeName });
  const showActionColumn = !isConcurrentMode || isHost;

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

  const handleUnlockJudgeLock = async (row: JudgeSummaryRow): Promise<void> => {
    if (
      row.activeLockItemId === undefined ||
      row.activeLockHolderName === undefined
    ) {
      return;
    }
    onClearFeedback();
    onBusyChange(true);
    try {
      await controller.releaseLock(
        row.activeLockItemId,
        row.activeLockHolderName,
        true,
        row.activeLockHolderId,
      );
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleConfirmDeleteJudge = async (): Promise<void> => {
    if (deletingJudge === null) {
      return;
    }
    const targetKey = deletingJudge.key;
    onClearFeedback();
    onBusyChange(true);
    try {
      await controller.deleteJudge(targetKey);
      setDeletingJudge(null);
    } catch (error: unknown) {
      setDeletingJudge(null);
      onActionError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleJudgeSortToggle = (key: JudgeSortKey): void => {
    const next = toggleTableSort(judgeSortKey, judgeSortDir, key, "status");
    setJudgeSortKey(next.key);
    setJudgeSortDir(next.direction);
  };

  const judgeRows = buildJudgeSummaryRows(snapshot, judgeName, judgeId, isHost);
  const normalizedQuery = judgeSearch.trim().toLowerCase();
  const filteredJudgeRows = judgeRows.filter(
    (row) =>
      normalizedQuery.length === 0 ||
      row.judgeName.toLowerCase().includes(normalizedQuery) ||
      (row.isHost ? "host" : "judge").includes(normalizedQuery) ||
      (row.activeLockItemId ?? "").toLowerCase().includes(normalizedQuery),
  );

  const sortedJudgeRows = [...filteredJudgeRows].sort((left, right) => {
    const factor = judgeSortDir === "asc" ? 1 : -1;
    if (judgeSortKey === "name") {
      return left.judgeName.localeCompare(right.judgeName) * factor;
    }
    if (judgeSortKey === "status") {
      if (left.isOnline !== right.isOnline) {
        return (left.isOnline ? -1 : 1) * factor;
      }
      return left.judgeName.localeCompare(right.judgeName);
    }
    if (judgeSortKey === "graded") {
      return (left.gradedCount - right.gradedCount) * factor;
    }
    if (left.averageScore === null && right.averageScore === null) {
      return left.judgeName.localeCompare(right.judgeName);
    }
    if (left.averageScore === null) {
      return 1;
    }
    if (right.averageScore === null) {
      return -1;
    }
    return (left.averageScore - right.averageScore) * factor;
  });

  return (
    <div className="space-y-4">
      <TableToolbar
        search={{
          value: judgeSearch,
          onChange: setJudgeSearch,
          ariaLabel: "Search judges",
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
              <th scope="col" className="w-12">
                #
              </th>
              <SortableHeader
                label="Name"
                columnKey="name"
                activeKey={judgeSortKey}
                direction={judgeSortDir}
                onToggle={handleJudgeSortToggle}
              />
              <SortableHeader
                label="Status"
                columnKey="status"
                activeKey={judgeSortKey}
                direction={judgeSortDir}
                onToggle={handleJudgeSortToggle}
                align="center"
              />
              <th scope="col" className="text-center">
                Role
              </th>
              <SortableHeader
                label="Graded"
                columnKey="graded"
                activeKey={judgeSortKey}
                direction={judgeSortDir}
                onToggle={handleJudgeSortToggle}
                align="center"
              />
              <SortableHeader
                label="Average"
                columnKey="average"
                activeKey={judgeSortKey}
                direction={judgeSortDir}
                onToggle={handleJudgeSortToggle}
                align="center"
                {...(snapshot.config.rules.allowBlankScores === true
                  ? {
                      helpText:
                        "Mean of each judge's submitted partial or full total scores.",
                    }
                  : {})}
              />
              {!isConcurrentMode && (
                <th scope="col" className="text-center">
                  Active Lock
                </th>
              )}
              {showActionColumn && (
                <th scope="col" className="text-right">
                  Action
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {sortedJudgeRows.length === 0 && (
              <tr>
                <td
                  colSpan={
                    6 + (!isConcurrentMode ? 1 : 0) + (showActionColumn ? 1 : 0)
                  }
                  className="text-center text-xs opacity-60 py-6"
                >
                  {normalizedQuery.length > 0
                    ? "No judges match the current search."
                    : "No judges recorded yet."}
                </td>
              </tr>
            )}
            {sortedJudgeRows.map((row, index) => {
              const isSelf = row.key === currentViewerKey;
              const hasDeletableData =
                row.gradedCount > 0 || row.activeLockItemId !== undefined;
              const deleteDisabled =
                isBusy || !isGradingLocked || isSelf || !hasDeletableData;
              const deleteTitle = !isGradingLocked
                ? DELETE_JUDGE_LOCKED_TOOLTIP
                : isSelf
                  ? "You cannot delete your own judge data."
                  : !hasDeletableData
                    ? "This judge has no reviews or active locks to delete."
                    : undefined;
              return (
                <tr key={row.key} className="hover:bg-base-200/60">
                  <td className="font-mono text-xs opacity-70 tabular-nums">
                    {index + 1}
                  </td>
                  <td className="font-medium">{row.judgeName}</td>
                  <td className="text-center">
                    <PresenceBadge online={row.isOnline} />
                  </td>
                  <td className="text-center">
                    <RoleBadge isHost={row.isHost} />
                  </td>
                  <td className="text-center tabular-nums">
                    {row.gradedCount}
                  </td>
                  <td className="text-center font-mono tabular-nums">
                    {row.averageScore !== null
                      ? row.averageScore.toFixed(2)
                      : "-"}
                  </td>
                  {!isConcurrentMode && (
                    <td className="text-center font-mono text-xs">
                      {row.activeLockItemId ?? "-"}
                    </td>
                  )}
                  {showActionColumn && (
                    <td className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {!isConcurrentMode &&
                          row.activeLockItemId !== undefined && (
                            <button
                              type="button"
                              className="btn btn-xs btn-outline"
                              disabled={isBusy}
                              onClick={() => void handleUnlockJudgeLock(row)}
                            >
                              Unlock
                            </button>
                          )}
                        {isHost && (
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
                                setDeletingJudge(row);
                              }}
                            >
                              Delete
                            </button>
                          </TooltipWrapper>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={deletingJudge !== null}
        title="Delete Judge Data"
        message={
          deletingJudge !== null
            ? `Remove all reviews (${String(deletingJudge.gradedCount)}) and any active lock belonging to "${deletingJudge.judgeName}"? This action cannot be undone.`
            : ""
        }
        confirmLabel="Delete"
        destructive
        busy={isBusy}
        onConfirm={() => {
          void handleConfirmDeleteJudge();
        }}
        onCancel={() => {
          setDeletingJudge(null);
        }}
      />
    </div>
  );
}

function buildJudgeSummaryRows(
  snapshot: RoomSnapshot,
  currentJudgeName: string,
  currentJudgeId: string,
  currentIsHost: boolean,
): JudgeSummaryRow[] {
  const map = new Map<
    string,
    {
      judgeName: string;
      judgeId: string | undefined;
      isOnline: boolean;
      isHost: boolean;
      totalScoreSum: number;
      gradedCount: number;
      activeLockItemId: string | undefined;
      activeLockHolderName: string | undefined;
      activeLockHolderId: string | undefined;
    }
  >();

  const ensureEntry = (
    key: string,
    name: string,
    id: string | undefined,
  ): {
    judgeName: string;
    judgeId: string | undefined;
    isOnline: boolean;
    isHost: boolean;
    totalScoreSum: number;
    gradedCount: number;
    activeLockItemId: string | undefined;
    activeLockHolderName: string | undefined;
    activeLockHolderId: string | undefined;
  } => {
    const existing = map.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const created = {
      judgeName: name,
      judgeId: id,
      isOnline: false,
      isHost: false,
      totalScoreSum: 0,
      gradedCount: 0,
      activeLockItemId: undefined,
      activeLockHolderName: undefined,
      activeLockHolderId: undefined,
    };
    map.set(key, created);
    return created;
  };

  const currentKey = resolveJudgeKey({
    judgeId: currentJudgeId,
    judgeName: currentJudgeName,
  });
  const selfEntry = ensureEntry(currentKey, currentJudgeName, currentJudgeId);
  selfEntry.isOnline = true;
  if (currentIsHost) {
    selfEntry.isHost = true;
  }

  for (const peer of snapshot.onlineJudges ?? []) {
    const key = resolveJudgeKey({
      judgeId: peer.judgeId,
      judgeName: peer.judgeName,
    });
    const entry = ensureEntry(key, peer.judgeName, peer.judgeId);
    entry.isOnline = true;
    if (peer.isHost) {
      entry.isHost = true;
    }
  }

  for (const grade of snapshot.grades) {
    const key = resolveJudgeKey({
      judgeId: grade.judgeId,
      judgeName: grade.judgeName,
    });
    const entry = ensureEntry(key, grade.judgeName, grade.judgeId);
    entry.gradedCount += 1;
    entry.totalScoreSum += grade.totalScore;
  }

  for (const lock of snapshot.locks) {
    const key = resolveJudgeKey({
      judgeId: lock.judgeId,
      judgeName: lock.judgeName,
    });
    const entry = ensureEntry(key, lock.judgeName, lock.judgeId);
    entry.activeLockItemId = lock.itemId;
    entry.activeLockHolderName = lock.judgeName;
    entry.activeLockHolderId = lock.judgeId;
  }

  const rows: JudgeSummaryRow[] = [];
  for (const [key, entry] of map.entries()) {
    rows.push({
      key,
      judgeName: entry.judgeName,
      judgeId: entry.judgeId,
      isOnline: entry.isOnline,
      isHost: entry.isHost,
      gradedCount: entry.gradedCount,
      averageScore:
        entry.gradedCount > 0 ? entry.totalScoreSum / entry.gradedCount : null,
      activeLockItemId: entry.activeLockItemId,
      activeLockHolderName: entry.activeLockHolderName,
      activeLockHolderId: entry.activeLockHolderId,
    });
  }

  return rows.sort((a, b) => {
    if (a.isOnline !== b.isOnline) {
      return a.isOnline ? -1 : 1;
    }
    return a.judgeName.localeCompare(b.judgeName);
  });
}
