import { useState, type JSX } from "react";
import type { RoomController } from "../../controller/RoomController";
import { resolveJudgeKey } from "../../controller/ScoringEngine";
import type { RoomSnapshot } from "../../model/DomainTypes";
import { toErrorMessage } from "../../util/GuardHelper";
import { SortableHeader } from "../components/SortableHeader";
import { TablePaginationFooter } from "../components/TablePaginationFooter";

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
  readonly onStatusMessage: (message: string) => void;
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
  onStatusMessage,
  onActionError,
  onClearFeedback,
}: ManageJudgesTabProps): JSX.Element {
  const [judgeSearch, setJudgeSearch] = useState("");
  const [judgeSortKey, setJudgeSortKey] = useState<JudgeSortKey>("status");
  const [judgeSortDir, setJudgeSortDir] = useState<SortDir>("asc");
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);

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
      onStatusMessage(`Released lock on ${row.activeLockItemId}.`);
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleJudgeSortToggle = (key: JudgeSortKey): void => {
    setCurrentPage(1);
    if (judgeSortKey !== key) {
      setJudgeSortKey(key);
      setJudgeSortDir("asc");
      return;
    }
    if (judgeSortDir === "asc") {
      setJudgeSortDir("desc");
      return;
    }
    setJudgeSortKey("status");
    setJudgeSortDir("asc");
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

  const pageCount = Math.max(1, Math.ceil(sortedJudgeRows.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, pageCount);
  const visibleJudgeRows = sortedJudgeRows.slice(
    (safeCurrentPage - 1) * pageSize,
    safeCurrentPage * pageSize,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <input
          type="search"
          placeholder="Search..."
          aria-label="Search judges"
          className="input input-bordered input-xs w-56"
          value={judgeSearch}
          onChange={(event) => {
            setJudgeSearch(event.target.value);
            setCurrentPage(1);
          }}
        />
      </div>

      <div className="overflow-x-auto bg-base-100 rounded-xl border border-base-300">
        <table className="table table-sm w-full">
          <thead className="bg-base-200 text-xs uppercase tracking-wider">
            <tr>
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
              />
              <th scope="col">Role</th>
              <SortableHeader
                label="Graded"
                columnKey="graded"
                activeKey={judgeSortKey}
                direction={judgeSortDir}
                onToggle={handleJudgeSortToggle}
              />
              <SortableHeader
                label="Average"
                columnKey="average"
                activeKey={judgeSortKey}
                direction={judgeSortDir}
                onToggle={handleJudgeSortToggle}
                {...(snapshot.config.rules.allowBlankScores === true
                  ? {
                      helpText:
                        "Mean of each judge's submitted partial or full total scores.",
                    }
                  : {})}
              />
              {!isConcurrentMode && (
                <>
                  <th scope="col">Active Lock</th>
                  <th scope="col" className="text-right">
                    Action
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {sortedJudgeRows.length === 0 && (
              <tr>
                <td
                  colSpan={isConcurrentMode ? 5 : 7}
                  className="text-center text-xs opacity-60 py-6"
                >
                  {normalizedQuery.length > 0
                    ? "No judges match the current search."
                    : "No judges recorded yet."}
                </td>
              </tr>
            )}
            {visibleJudgeRows.map((row) => (
              <tr key={row.key} className="hover:bg-base-200/60">
                <td className="font-medium">{row.judgeName}</td>
                <td>
                  <span
                    className={`badge badge-sm w-16 justify-center ${row.isOnline ? "badge-primary" : "badge-ghost"}`}
                  >
                    {row.isOnline ? "Online" : "Offline"}
                  </span>
                </td>
                <td>
                  <span
                    className={`badge badge-sm w-16 justify-center ${row.isHost ? "badge-secondary" : "badge-outline"}`}
                  >
                    {row.isHost ? "Host" : "Judge"}
                  </span>
                </td>
                <td className="tabular-nums">{row.gradedCount}</td>
                <td className="font-mono tabular-nums">
                  {row.averageScore !== null
                    ? row.averageScore.toFixed(2)
                    : "-"}
                </td>
                {!isConcurrentMode && (
                  <>
                    <td className="font-mono text-xs">
                      {row.activeLockItemId ?? "-"}
                    </td>
                    <td className="text-right">
                      {row.activeLockItemId !== undefined && (
                        <button
                          type="button"
                          className="btn btn-xs btn-outline"
                          disabled={isBusy}
                          onClick={() => void handleUnlockJudgeLock(row)}
                        >
                          Unlock
                        </button>
                      )}
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <TablePaginationFooter
        totalCount={sortedJudgeRows.length}
        currentPage={safeCurrentPage}
        pageSize={pageSize}
        itemLabel="judges"
        selectId="manage-judges-page-size"
        onPageChange={setCurrentPage}
        onPageSizeChange={(nextSize) => {
          setPageSize(nextSize);
          setCurrentPage(1);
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
