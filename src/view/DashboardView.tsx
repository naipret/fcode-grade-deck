import { useMemo, useRef, useState } from "react";
import type { ChangeEvent, ReactElement, SyntheticEvent } from "react";
import { computeItemDiff } from "../controller/DiffEngine";
import type { RoomController } from "../controller/RoomController";
import {
  aggregateScores,
  buildDisambiguatedJudgeLabels,
  filterVisibleGrades,
  isPassScore,
} from "../controller/ScoringEngine";
import type {
  AggregationMode,
  RoomRules,
  RoomSnapshot,
  SubmissionItem,
  VisibilityMode,
} from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { buildShareableRoomUrl } from "./RouterHelper";

type FilterTab = "all" | "ungraded" | "partial" | "complete" | "high_diff";

interface DashboardViewProps {
  controller: RoomController;
  snapshot: RoomSnapshot;
  judgeName: string;
  judgeId: string;
  isHost: boolean;
  onHostAuthenticated: () => void;
  onStartGradingItem: (item: SubmissionItem) => void;
  onOpenItemDiff: (item: SubmissionItem) => void;
  onOpenGlobalDiff: () => void;
}

/**
 * Renders the room dashboard with four KPI cards, live cutoff and settings, search, and seven-column items table.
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
  onHostAuthenticated,
  onStartGradingItem,
  onOpenItemDiff,
  onOpenGlobalDiff,
}: DashboardViewProps): ReactElement {
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [liveCutoff, setLiveCutoff] = useState<number>(
    snapshot.config.rules.passCutoff,
  );
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [draftRules, setDraftRules] = useState<RoomRules>(
    snapshot.config.rules,
  );
  const [unlockTarget, setUnlockTarget] = useState<{
    itemId: string;
    holderName: string;
    holderId?: string;
  } | null>(null);
  const [hostAuthPassword, setHostAuthPassword] = useState<string>("");
  const [hostAuthError, setHostAuthError] = useState<string | null>(null);
  const [isAuthenticatingHost, setIsAuthenticatingHost] =
    useState<boolean>(false);
  const settingsDialogRef = useRef<HTMLDialogElement | null>(null);
  const hostAuthDialogRef = useRef<HTMLDialogElement | null>(null);

  const effectiveCutoff = isHost
    ? snapshot.config.rules.passCutoff
    : liveCutoff;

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
    const activeCutoff = effectiveCutoff;
    return snapshot.items.map((item) => {
      const rawGrades = gradesByItemId.get(item.id) ?? [];
      const visibleGrades = filterVisibleGrades(
        rawGrades,
        snapshot.config.rules,
        judgeName,
        isHost,
        judgeId,
      );
      const activeLock = (locksByItemId.get(item.id) ?? []).find(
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
  }, [
    effectiveCutoff,
    gradesByItemId,
    isHost,
    judgeId,
    judgeName,
    locksByItemId,
    snapshot,
  ]);

  const completedCount = itemRows.filter(
    (row) => row.rawCount >= snapshot.config.rules.judgesPerItem,
  ).length;
  const scoredRows = itemRows.filter((row) => row.finalScore !== null);
  const passingCount = scoredRows.filter(
    (row) => row.passStatus === true,
  ).length;
  const passPercent =
    scoredRows.length > 0
      ? Math.round((passingCount / scoredRows.length) * 100)
      : 0;
  const highDiffCount = itemRows.filter(
    (row) => row.diff.hasTotalDiffWarning || row.diff.hasCriterionDiffWarning,
  ).length;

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
  }, [filterTab, itemRows, searchQuery, snapshot.config.rules.judgesPerItem]);

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const visibleRows = filteredRows.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  const handleStartRandom = (): void => {
    setNotice(null);
    const picked = controller.pickRandomItem(snapshot, judgeName, judgeId);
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

  const openSettingsDialog = (): void => {
    if (!isHost) {
      setHostAuthPassword("");
      setHostAuthError(null);
      hostAuthDialogRef.current?.showModal();
      return;
    }
    setDraftRules(snapshot.config.rules);
    settingsDialogRef.current?.showModal();
  };

  const handleHostAuthSubmit = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (hostAuthPassword.trim().length === 0) {
      setHostAuthError("Enter the Host Password.");
      return;
    }
    setHostAuthError(null);
    setIsAuthenticatingHost(true);
    try {
      const updated = await controller.authenticateHost(
        hostAuthPassword.trim(),
      );
      onHostAuthenticated();
      hostAuthDialogRef.current?.close();
      setHostAuthPassword("");
      setDraftRules(updated.config.rules);
      settingsDialogRef.current?.showModal();
    } catch (error: unknown) {
      setHostAuthError(toErrorMessage(error));
    } finally {
      setIsAuthenticatingHost(false);
    }
  };

  const handleSaveSettings = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setErrorMessage(null);
    try {
      await controller.updateRules(draftRules);
      settingsDialogRef.current?.close();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error));
    }
  };

  const progressPercent =
    snapshot.items.length > 0
      ? Math.round((completedCount / snapshot.items.length) * 100)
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
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={openSettingsDialog}
          >
            Settings
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={handleStartRandom}
          >
            Start
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-base-100 border border-base-300 rounded-xl p-4 space-y-2">
          <div className="text-xs font-medium opacity-70">Progress</div>
          <div className="text-2xl font-bold tabular-nums">
            {completedCount} / {snapshot.items.length}
          </div>
          <progress
            className="progress progress-primary w-full"
            value={progressPercent}
            max={100}
          />
        </div>

        <div className="bg-base-100 border border-base-300 rounded-xl p-4 space-y-1">
          <div className="text-xs font-medium opacity-70">Pass</div>
          <div className="text-2xl font-bold tabular-nums text-primary">
            {passingCount} / {scoredRows.length}
          </div>
          <div className="text-xs opacity-70">
            {passPercent}% of scored items
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenGlobalDiff}
          className="bg-base-100 border border-base-300 rounded-xl p-4 space-y-1 text-left hover:bg-base-200 transition-colors"
        >
          <div className="text-xs font-medium opacity-70">Disagreement</div>
          <div
            className={`text-2xl font-bold tabular-nums ${
              highDiffCount > 0 ? "text-secondary" : ""
            }`}
          >
            {highDiffCount}
          </div>
          <div className="text-xs opacity-70">
            Spread {snapshot.config.rules.totalDiffThreshold}+
          </div>
        </button>

        <div className="bg-base-100 border border-base-300 rounded-xl p-4 space-y-1.5">
          <label
            htmlFor="live-pass-cutoff"
            className="block text-xs font-medium opacity-70"
          >
            Cutoff
          </label>
          <input
            id="live-pass-cutoff"
            type="number"
            step="any"
            className="input input-bordered input-sm w-full text-lg font-bold font-mono tabular-nums"
            value={effectiveCutoff}
            onChange={(event) => {
              void handleCutoffChange(event);
            }}
          />
        </div>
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
            onClick={onOpenGlobalDiff}
          >
            Diff
          </button>
          <button
            type="button"
            className="btn btn-xs btn-outline"
            onClick={() => {
              void handleExportExcel();
            }}
          >
            Export
          </button>
          {isHost && (
            <button
              type="button"
              className="btn btn-xs btn-outline"
              onClick={() => {
                void handleExportBackup();
              }}
            >
              Backup
            </button>
          )}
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

      <div
        tabIndex={0}
        role="region"
        aria-labelledby="dashboard-items-caption"
        className="overflow-x-auto bg-base-100 rounded-xl border border-base-300"
      >
        <table className="table table-sm">
          <caption id="dashboard-items-caption" className="sr-only">
            Submission items
          </caption>
          <thead className="bg-base-200 text-xs uppercase tracking-wider">
            <tr>
              <th scope="col">Submission</th>
              <th scope="col">Status</th>
              <th scope="col">Reviews</th>
              <th scope="col">Final</th>
              <th scope="col">Diff</th>
              <th scope="col">Result</th>
              <th scope="col" className="text-right">
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan={7} className="text-center py-8 opacity-70 text-xs">
                  No submissions match the current filter.
                </td>
              </tr>
            )}
            {visibleRows.map((row) => {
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
                <tr key={row.item.id} className="hover:bg-base-200/60">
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
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="badge badge-outline badge-sm font-mono whitespace-nowrap">
                        {row.rawCount} / {snapshot.config.rules.judgesPerItem}
                      </span>
                      {row.activeLock !== undefined && (
                        <span className="badge badge-secondary badge-sm">
                          Locked: {row.activeLock.judgeName}
                        </span>
                      )}
                      {isHost && row.activeLock !== undefined && (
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
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1">
                      {row.visibleGrades.map((grade) => (
                        <span
                          key={grade.id}
                          className="badge badge-neutral badge-sm font-mono whitespace-nowrap max-w-44 truncate"
                          title={`${judgeLabels.get(grade.id) ?? grade.judgeName}: ${String(grade.totalScore)}`}
                        >
                          {judgeLabels.get(grade.id) ?? grade.judgeName}:{" "}
                          {grade.totalScore}
                        </span>
                      ))}
                      {row.visibleGrades.length === 0 && row.rawCount > 0 && (
                        <span className="text-xs opacity-60">Blind</span>
                      )}
                      {hasComments && (
                        <span className="text-xs opacity-60">Note</span>
                      )}
                    </div>
                  </td>
                  <td className="font-mono font-semibold tabular-nums">
                    {row.finalScore ?? "-"}
                  </td>
                  <td>
                    {row.visibleGrades.length >= 2 ? (
                      <span
                        className={`badge badge-sm font-mono ${
                          hasDiffWarning ? "badge-secondary" : "badge-ghost"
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
                      <span className="badge badge-ghost badge-sm">
                        Pending
                      </span>
                    )}
                    {row.passStatus === true && (
                      <span className="badge badge-primary badge-sm">Pass</span>
                    )}
                    {row.passStatus === false && (
                      <span className="badge badge-error badge-sm">Fail</span>
                    )}
                  </td>
                  <td className="text-right space-x-1.5 whitespace-nowrap">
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
                      Compare
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className="text-base-content/70">
          {filteredRows.length === 0
            ? "0 items"
            : `${String((currentPage - 1) * pageSize + 1)} to ${String(Math.min(currentPage * pageSize, filteredRows.length))} of ${String(filteredRows.length)} items`}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="dashboard-page-size" className="text-base-content/70">
            Rows
          </label>
          <select
            id="dashboard-page-size"
            className="select select-bordered select-xs"
            value={pageSize}
            onChange={(event) => {
              setPageSize(Number(event.target.value));
              setCurrentPage(1);
            }}
          >
            {[25, 50, 100].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          <span className="tabular-nums">
            Page {currentPage} of {pageCount}
          </span>
          <button
            type="button"
            className="btn btn-xs btn-outline"
            disabled={currentPage <= 1}
            onClick={() => {
              setCurrentPage((page) => Math.max(1, page - 1));
            }}
          >
            Prev
          </button>
          <button
            type="button"
            className="btn btn-xs btn-outline"
            disabled={currentPage >= pageCount}
            onClick={() => {
              setCurrentPage((page) => Math.min(pageCount, page + 1));
            }}
          >
            Next
          </button>
        </div>
      </div>

      <dialog ref={settingsDialogRef} className="modal">
        <div className="modal-box bg-base-100 border border-base-300 max-w-md">
          <form
            onSubmit={(event) => {
              void handleSaveSettings(event);
            }}
            className="space-y-4"
          >
            <h3 className="text-base font-bold">Settings</h3>
            <div className="grid grid-cols-2 gap-3">
              <div className="form-control">
                <label htmlFor="live-rule-visibility" className="label py-1">
                  <span className="label-text text-xs">Visibility</span>
                </label>
                <select
                  id="live-rule-visibility"
                  className="select select-bordered select-sm w-full"
                  value={draftRules.visibility}
                  onChange={(event) => {
                    setDraftRules((prev) => ({
                      ...prev,
                      visibility: event.target.value as VisibilityMode,
                    }));
                  }}
                >
                  <option value="public">Public</option>
                  <option value="blind">Blind</option>
                </select>
              </div>

              <div className="form-control">
                <label htmlFor="live-rule-aggregation" className="label py-1">
                  <span className="label-text text-xs">Aggregation</span>
                </label>
                <select
                  id="live-rule-aggregation"
                  className="select select-bordered select-sm w-full"
                  value={draftRules.aggregation}
                  onChange={(event) => {
                    setDraftRules((prev) => ({
                      ...prev,
                      aggregation: event.target.value as AggregationMode,
                    }));
                  }}
                >
                  <option value="average">Average</option>
                  <option value="trimmed_mean">Trimmed Mean</option>
                  <option value="sum">Sum</option>
                </select>
              </div>

              <div className="form-control">
                <label htmlFor="live-rule-total-diff" className="label py-1">
                  <span className="label-text text-xs">Total Diff</span>
                </label>
                <input
                  id="live-rule-total-diff"
                  type="number"
                  min={0}
                  step="any"
                  className="input input-bordered input-sm w-full"
                  value={draftRules.totalDiffThreshold}
                  onChange={(event) => {
                    setDraftRules((prev) => ({
                      ...prev,
                      totalDiffThreshold: Math.max(
                        0,
                        Number(event.target.value),
                      ),
                    }));
                  }}
                />
              </div>

              <div className="form-control">
                <label htmlFor="live-rule-crit-diff" className="label py-1">
                  <span className="label-text text-xs">Criterion Diff</span>
                </label>
                <input
                  id="live-rule-crit-diff"
                  type="number"
                  min={0}
                  step="any"
                  className="input input-bordered input-sm w-full"
                  value={draftRules.criterionDiffThreshold}
                  onChange={(event) => {
                    setDraftRules((prev) => ({
                      ...prev,
                      criterionDiffThreshold: Math.max(
                        0,
                        Number(event.target.value),
                      ),
                    }));
                  }}
                />
              </div>

              <div className="form-control">
                <label htmlFor="live-rule-regrading" className="label py-1">
                  <span className="label-text text-xs">Regrading</span>
                </label>
                <select
                  id="live-rule-regrading"
                  className="select select-bordered select-sm w-full"
                  value={draftRules.allowRegrading ? "allowed" : "disabled"}
                  onChange={(event) => {
                    setDraftRules((prev) => ({
                      ...prev,
                      allowRegrading: event.target.value === "allowed",
                    }));
                  }}
                >
                  <option value="allowed">Allowed</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>

              <div className="form-control">
                <label htmlFor="live-rule-negative" className="label py-1">
                  <span className="label-text text-xs">Negative</span>
                </label>
                <select
                  id="live-rule-negative"
                  className="select select-bordered select-sm w-full"
                  value={
                    draftRules.allowNegativeScores ? "allowed" : "disabled"
                  }
                  onChange={(event) => {
                    setDraftRules((prev) => ({
                      ...prev,
                      allowNegativeScores: event.target.value === "allowed",
                    }));
                  }}
                >
                  <option value="allowed">Allowed</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  settingsDialogRef.current?.close();
                }}
              >
                Close
              </button>
              <button type="submit" className="btn btn-sm btn-primary">
                Save
              </button>
            </div>
          </form>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button type="submit" aria-label="Close">
            close
          </button>
        </form>
      </dialog>

      <dialog ref={hostAuthDialogRef} className="modal">
        <div className="modal-box bg-base-100 border border-base-300 max-w-sm">
          <form
            onSubmit={(event) => {
              void handleHostAuthSubmit(event);
            }}
            className="space-y-4"
          >
            <div>
              <h3 className="text-base font-bold">Host Access</h3>
              <p className="text-xs text-base-content/75 mt-1">
                Enter the Host Password to unlock room settings and host
                actions.
              </p>
            </div>
            {hostAuthError !== null && (
              <div role="alert" className="alert alert-error text-xs">
                <span>{hostAuthError}</span>
              </div>
            )}
            <div className="form-control">
              <label htmlFor="settings-host-password" className="label py-1">
                <span className="label-text text-xs font-medium">
                  Host Password{" "}
                  <span className="text-error" aria-hidden="true">
                    *
                  </span>
                </span>
              </label>
              <input
                id="settings-host-password"
                type="password"
                autoComplete="current-password"
                className="input input-bordered w-full"
                required
                value={hostAuthPassword}
                onChange={(event) => {
                  setHostAuthPassword(event.target.value);
                  setHostAuthError(null);
                }}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                disabled={isAuthenticatingHost}
                onClick={() => {
                  hostAuthDialogRef.current?.close();
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-sm btn-primary"
                disabled={isAuthenticatingHost}
              >
                {isAuthenticatingHost ? "Verifying..." : "Unlock"}
              </button>
            </div>
          </form>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button type="submit" aria-label="Close">
            close
          </button>
        </form>
      </dialog>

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
