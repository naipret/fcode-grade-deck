import { useMemo, useState } from "react";
import type { ChangeEvent, ReactElement } from "react";
import { computeItemDiff } from "../controller/DiffEngine";
import type { RoomController } from "../controller/RoomController";
import {
  aggregateScores,
  filterVisibleGrades,
  isPassScore,
} from "../controller/ScoringEngine";
import type { RoomSnapshot, SubmissionItem } from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { buildShareableRoomUrl } from "./RouterHelper";

type FilterTab = "all" | "ungraded" | "partial" | "complete" | "high_diff";

interface DashboardViewProps {
  controller: RoomController;
  snapshot: RoomSnapshot;
  judgeName: string;
  isHost: boolean;
  onStartGradingItem: (item: SubmissionItem) => void;
  onOpenItemDiff: (item: SubmissionItem) => void;
  onOpenGlobalDiff: () => void;
}

/**
 * Renders the main room dashboard with status indicators, live cutoff control, filter tabs, and items table.
 *
 * @param props controller, synchronized snapshot, viewer identity, and navigation callbacks
 * @returns dashboard view component
 */
export function DashboardView({
  controller,
  snapshot,
  judgeName,
  isHost,
  onStartGradingItem,
  onOpenItemDiff,
  onOpenGlobalDiff,
}: DashboardViewProps): ReactElement {
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [liveCutoff, setLiveCutoff] = useState<number>(
    snapshot.config.rules.passCutoff,
  );
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  const effectiveCutoff = isHost
    ? snapshot.config.rules.passCutoff
    : liveCutoff;

  const itemRows = useMemo(() => {
    const activeCutoff = effectiveCutoff;
    return snapshot.items.map((item) => {
      const rawGrades = snapshot.grades.filter(
        (grade) => grade.itemId === item.id,
      );
      const visibleGrades = filterVisibleGrades(
        rawGrades,
        snapshot.config.rules,
        judgeName,
        isHost,
      );
      const activeLock = snapshot.locks.find(
        (lock) => lock.itemId === item.id && lock.expiresAt > Date.now(),
      );
      const finalScore = aggregateScores(
        visibleGrades.map((grade) => grade.totalScore),
        snapshot.config.rules.aggregation,
      );
      const diff = computeItemDiff(
        item,
        visibleGrades,
        snapshot.config.rubric,
        snapshot.config.rules,
      );
      const passStatus = isPassScore(finalScore, activeCutoff);
      return {
        item,
        rawCount: rawGrades.length,
        visibleGrades,
        activeLock,
        finalScore,
        diff,
        passStatus,
      };
    });
  }, [effectiveCutoff, isHost, judgeName, snapshot]);

  const completedCount = itemRows.filter(
    (row) => row.rawCount >= snapshot.config.rules.judgesPerItem,
  ).length;

  const filteredRows = useMemo(() => {
    const target = snapshot.config.rules.judgesPerItem;
    return itemRows.filter((row) => {
      if (filterTab === "ungraded") {
        return row.rawCount === 0;
      }
      if (filterTab === "partial") {
        return row.rawCount > 0 && row.rawCount < target;
      }
      if (filterTab === "complete") {
        return row.rawCount >= target;
      }
      if (filterTab === "high_diff") {
        return row.diff.hasTotalDiffWarning || row.diff.hasCriterionDiffWarning;
      }
      return true;
    });
  }, [filterTab, itemRows, snapshot.config.rules.judgesPerItem]);

  const handleStartRandom = (): void => {
    setNotice(null);
    const picked = controller.pickRandomItem(snapshot, judgeName);
    if (picked === null) {
      setNotice("All items have been graded or are currently being graded.");
      return;
    }
    onStartGradingItem(picked);
  };

  const handleCutoffChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const parsed = Number(event.target.value);
    if (!Number.isFinite(parsed)) {
      return;
    }
    setLiveCutoff(parsed);
    if (isHost) {
      try {
        await controller.updateRules({
          ...snapshot.config.rules,
          passCutoff: parsed,
        });
      } catch (error: unknown) {
        setErrorMessage(toErrorMessage(error));
      }
    }
  };

  const handleExportExcel = async (): Promise<void> => {
    setErrorMessage(null);
    try {
      const exportSnapshot: RoomSnapshot = {
        ...snapshot,
        config: {
          ...snapshot.config,
          rules: { ...snapshot.config.rules, passCutoff: effectiveCutoff },
        },
      };
      const bytes = await controller.exportExcel(exportSnapshot);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      triggerFileDownload(
        new Blob([copy], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
        `${snapshot.config.roomId}-results.xlsx`,
      );
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleExportBackup = async (): Promise<void> => {
    setErrorMessage(null);
    try {
      const backup = await controller.exportBackup();
      triggerFileDownload(
        new Blob([JSON.stringify(backup, null, 2)], {
          type: "application/json",
        }),
        `${snapshot.config.roomId}-backup.json`,
      );
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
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
      await controller.releaseLock(itemId, holderName, true);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const handleCopyRoomLink = async (): Promise<void> => {
    const shareUrl = buildShareableRoomUrl(snapshot.config.roomId);
    await navigator.clipboard.writeText(shareUrl);
    setCopiedLink(true);
    setTimeout(() => {
      setCopiedLink(false);
    }, 2000);
  };

  return (
    <div className="space-y-4">
      <section className="card bg-base-100 border border-base-300 shadow-sm">
        <div className="card-body p-4 gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold">{snapshot.config.title}</h2>
              <p className="text-xs opacity-75">
                Room ID:{" "}
                <span className="font-mono font-semibold">
                  {snapshot.config.roomId}
                </span>{" "}
                | Host: {snapshot.config.hostName} | Transport:{" "}
                {controller.getMode() === "http"
                  ? "Localhost Server"
                  : "Browser P2P"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`badge ${
                  snapshot.hostOnline ? "badge-success" : "badge-error"
                }`}
              >
                {snapshot.hostOnline ? "Host Online" : "Host Offline"}
              </span>
              <span className="badge badge-outline">
                Peers: {snapshot.connectedPeers}
              </span>
              <button
                type="button"
                className="btn btn-xs btn-outline"
                onClick={() => {
                  void handleCopyRoomLink();
                }}
              >
                {copiedLink ? "Link Copied" : "Copy Room Link"}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex-1 min-w-60 space-y-1">
              <div className="flex justify-between text-xs font-medium">
                <span>
                  Target Progress ({snapshot.config.rules.judgesPerItem} reviews
                  per item)
                </span>
                <span>
                  {completedCount} of {snapshot.items.length} complete
                </span>
              </div>
              <progress
                className="progress progress-primary w-full"
                value={completedCount}
                max={Math.max(1, snapshot.items.length)}
              />
            </div>

            <div className="flex items-center gap-2">
              <label
                htmlFor="live-pass-cutoff"
                className="text-sm font-medium whitespace-nowrap"
              >
                Pass Cutoff:
              </label>
              <input
                id="live-pass-cutoff"
                type="number"
                step="any"
                className="input input-bordered input-sm w-24 font-mono text-right"
                value={effectiveCutoff}
                onChange={(event) => {
                  void handleCutoffChange(event);
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleStartRandom}
              >
                Start Random Grading
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={onOpenGlobalDiff}
              >
                Global Diff
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => {
                  void handleExportExcel();
                }}
              >
                Export Excel (.xlsx)
              </button>
              {isHost && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    void handleExportBackup();
                  }}
                >
                  Backup JSON
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  void handleRefresh();
                }}
              >
                Refresh
              </button>
            </div>

            <div className="join">
              {(
                [
                  ["all", "All"],
                  ["ungraded", "Ungraded"],
                  ["partial", "Partial"],
                  ["complete", "Complete"],
                  ["high_diff", "High Diff"],
                ] as const
              ).map(([tabKey, label]) => (
                <button
                  key={tabKey}
                  type="button"
                  className={`btn btn-xs join-item ${
                    filterTab === tabKey ? "btn-active btn-neutral" : ""
                  }`}
                  onClick={() => {
                    setFilterTab(tabKey);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {notice !== null && (
        <div role="status" className="alert alert-info">
          <span>{notice}</span>
        </div>
      )}

      {errorMessage !== null && (
        <div role="alert" className="alert alert-error">
          <span>{errorMessage}</span>
        </div>
      )}

      <div
        tabIndex={0}
        role="region"
        aria-labelledby="dashboard-items-caption"
        className="overflow-x-auto bg-base-100 rounded-box border border-base-300 shadow-sm"
      >
        <table className="table table-zebra table-sm">
          <caption
            id="dashboard-items-caption"
            className="text-left px-4 py-2 font-semibold text-sm"
          >
            Submission Items ({filteredRows.length} shown)
          </caption>
          <thead>
            <tr>
              <th scope="col">ID</th>
              <th scope="col">Name</th>
              <th scope="col">Format</th>
              <th scope="col">Status</th>
              <th scope="col">Judge Scores</th>
              <th scope="col">Final Score</th>
              <th scope="col">Diff</th>
              <th scope="col">Result</th>
              <th scope="col">Comments</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan={10} className="text-center py-6 opacity-70">
                  No submission items match the active filter.
                </td>
              </tr>
            )}
            {filteredRows.map((row) => {
              const formatLabel =
                row.item.media?.kind ??
                (row.item.externalUrl.length > 0 ? "link" : "none");
              const hasComments = row.visibleGrades.some(
                (grade) => grade.comment.trim().length > 0,
              );
              const hasDiffWarning =
                row.diff.hasTotalDiffWarning ||
                row.diff.hasCriterionDiffWarning;

              return (
                <tr key={row.item.id}>
                  <td className="font-mono text-xs">{row.item.id}</td>
                  <td>
                    <div className="font-medium">{row.item.name}</div>
                    {row.item.tag.length > 0 && (
                      <span className="badge badge-ghost badge-xs">
                        {row.item.tag}
                      </span>
                    )}
                  </td>
                  <td className="uppercase text-xs font-mono">{formatLabel}</td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="badge badge-outline badge-xs">
                        {row.rawCount} / {snapshot.config.rules.judgesPerItem}
                      </span>
                      {row.activeLock !== undefined && (
                        <span className="badge badge-warning badge-xs">
                          Locked: {row.activeLock.judgeName}
                        </span>
                      )}
                      {isHost && row.activeLock !== undefined && (
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost"
                          onClick={() => {
                            if (row.activeLock !== undefined) {
                              void handleHostUnlock(
                                row.item.id,
                                row.activeLock.judgeName,
                              );
                            }
                          }}
                        >
                          Unlock
                        </button>
                      )}
                    </div>
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      {row.visibleGrades.map((grade) => (
                        <span
                          key={grade.id}
                          className="badge badge-neutral badge-xs font-mono"
                        >
                          {grade.judgeName}: {grade.totalScore}
                        </span>
                      ))}
                      {row.visibleGrades.length === 0 && row.rawCount > 0 && (
                        <span className="text-xs opacity-60">
                          Blind until complete
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="font-mono font-semibold tabular-nums">
                    {row.finalScore ?? "-"}
                  </td>
                  <td>
                    {row.visibleGrades.length >= 2 ? (
                      <span
                        className={`badge badge-xs font-mono ${
                          hasDiffWarning ? "badge-warning" : "badge-ghost"
                        }`}
                      >
                        {row.diff.totalDiff}
                      </span>
                    ) : (
                      <span className="opacity-50">-</span>
                    )}
                  </td>
                  <td>
                    {row.passStatus === null && (
                      <span className="badge badge-ghost badge-xs">
                        Pending
                      </span>
                    )}
                    {row.passStatus === true && (
                      <span className="badge badge-success badge-xs">Pass</span>
                    )}
                    {row.passStatus === false && (
                      <span className="badge badge-error badge-xs">Fail</span>
                    )}
                  </td>
                  <td className="text-xs">
                    {hasComments ? "Present" : "None"}
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        className="btn btn-xs btn-primary"
                        onClick={() => {
                          onStartGradingItem(row.item);
                        }}
                      >
                        Grade
                      </button>
                      <button
                        type="button"
                        className="btn btn-xs btn-outline"
                        onClick={() => {
                          onOpenItemDiff(row.item);
                        }}
                      >
                        View Diff
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function triggerFileDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
