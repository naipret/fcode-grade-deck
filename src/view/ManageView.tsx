import { useState, type JSX, type SyntheticEvent } from "react";
import type { RoomController } from "../controller/RoomController";
import {
  computeRubricMaxTotal,
  resolveJudgeKey,
} from "../controller/ScoringEngine";
import {
  MAX_EXTERNAL_URL_LENGTH,
  MAX_ITEM_EMAIL_LENGTH,
  MAX_ITEM_ID_LENGTH,
  MAX_ITEM_NAME_LENGTH,
  MAX_ITEM_TAG_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from "../config/AppLimits";
import type {
  AggregationMode,
  AssignmentMode,
  MediaUploadEntry,
  RoomRules,
  RoomSnapshot,
  SubmissionItem,
  VisibilityMode,
} from "../model/DomainTypes";
import { detectMediaKind, resolveMimeType } from "../util/MediaHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { ModalDialog } from "./components/ModalDialog";
import { PasswordInput } from "./components/PasswordInput";
import { SectionCard } from "./components/SectionCard";

/**
 * Props for the dedicated host room management view.
 */
export interface ManageViewProps {
  readonly controller: RoomController;
  readonly snapshot: RoomSnapshot;
  readonly judgeName: string;
  readonly judgeId: string;
  readonly isHost: boolean;
  readonly onHostAuthenticated: () => void;
  readonly onBackToDashboard: () => void;
}

type ManageTab = "judges" | "settings" | "submissions";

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
 * Renders the host-only management workspace with Judges, Settings, and Submissions tabs.
 */
export function ManageView({
  controller,
  snapshot,
  judgeName,
  judgeId,
  isHost,
  onHostAuthenticated,
  onBackToDashboard,
}: ManageViewProps): JSX.Element {
  const [hostPassword, setHostPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);

  const [activeTab, setActiveTab] = useState<ManageTab>("judges");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [unlockAllOpen, setUnlockAllOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);

  const [assignmentMode, setAssignmentMode] = useState<AssignmentMode>(
    snapshot.config.rules.assignmentMode ?? "random",
  );
  const [passCutoff, setPassCutoff] = useState(
    String(snapshot.config.rules.passCutoff),
  );
  const [visibility, setVisibility] = useState<VisibilityMode>(
    snapshot.config.rules.visibility,
  );
  const [aggregation, setAggregation] = useState<AggregationMode>(
    snapshot.config.rules.aggregation,
  );
  const [totalDiffThreshold, setTotalDiffThreshold] = useState(
    String(snapshot.config.rules.totalDiffThreshold),
  );
  const [criterionDiffThreshold, setCriterionDiffThreshold] = useState(
    String(snapshot.config.rules.criterionDiffThreshold),
  );
  const [allowRegrading, setAllowRegrading] = useState(
    snapshot.config.rules.allowRegrading,
  );
  const [allowNegativeScores, setAllowNegativeScores] = useState(
    snapshot.config.rules.allowNegativeScores,
  );

  const [newItemId, setNewItemId] = useState("");
  const [newItemName, setNewItemName] = useState("");
  const [newItemEmail, setNewItemEmail] = useState("");
  const [newItemTag, setNewItemTag] = useState("");
  const [newItemUrl, setNewItemUrl] = useState("");
  const [newItemFile, setNewItemFile] = useState<File | null>(null);

  const [editingItem, setEditingItem] = useState<SubmissionItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editTag, setEditTag] = useState("");
  const [editUrl, setEditUrl] = useState("");
  const [editFile, setEditFile] = useState<File | null>(null);

  const isP2PMode = controller.getMode() === "p2p";
  const isGradingLocked = snapshot.config.rules.gradingLocked === true;
  const maxPossibleScore = computeRubricMaxTotal(snapshot.config.rubric);

  const handleHostUnlock = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    setAuthError(null);
    setIsAuthenticating(true);
    try {
      await controller.authenticateHost(hostPassword);
      setHostPassword("");
      onHostAuthenticated();
    } catch (error: unknown) {
      setAuthError(
        error instanceof Error ? error.message : "Host authentication failed.",
      );
    } finally {
      setIsAuthenticating(false);
    }
  };

  if (!isHost) {
    if (isP2PMode) {
      return (
        <div className="max-w-lg mx-auto py-8">
          <SectionCard
            title="Host Access"
            description="Only the browser that created this P2P room has host access."
          >
            <div className="flex justify-end">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={onBackToDashboard}
              >
                Back to Dashboard
              </button>
            </div>
          </SectionCard>
        </div>
      );
    }

    return (
      <div className="max-w-lg mx-auto py-8">
        <SectionCard
          title="Host Access"
          description="Enter the room host password to unlock room management controls."
        >
          <form
            onSubmit={(event) => void handleHostUnlock(event)}
            className="space-y-4"
          >
            <div className="form-control">
              <label className="label" htmlFor="manage-host-password">
                <span className="label-text text-xs font-medium">
                  Host Password
                </span>
              </label>
              <PasswordInput
                id="manage-host-password"
                className="input input-bordered input-sm w-full"
                value={hostPassword}
                onChange={(event) => {
                  setHostPassword(event.target.value);
                }}
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={MAX_PASSWORD_LENGTH}
                required
              />
            </div>

            {authError !== null && (
              <div className="alert alert-error text-xs">{authError}</div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={onBackToDashboard}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-sm btn-primary"
                disabled={isAuthenticating}
              >
                {isAuthenticating ? "Unlocking..." : "Unlock"}
              </button>
            </div>
          </form>
        </SectionCard>
      </div>
    );
  }

  const clearFeedback = (): void => {
    setStatusMessage(null);
    setActionError(null);
  };

  const handleToggleGradingLock = async (): Promise<void> => {
    clearFeedback();
    setIsBusy(true);
    try {
      const nextRules: RoomRules = {
        ...snapshot.config.rules,
        gradingLocked: !isGradingLocked,
      };
      await controller.updateRules(nextRules);
      setStatusMessage(
        nextRules.gradingLocked
          ? "Grading is now locked for judges."
          : "Grading is now unlocked for judges.",
      );
    } catch (error: unknown) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Failed to update grading lock.",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmUnlockAll = async (): Promise<void> => {
    clearFeedback();
    setIsBusy(true);
    try {
      await controller.releaseAllLocks();
      setUnlockAllOpen(false);
      setStatusMessage("Released all active item locks.");
    } catch (error: unknown) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Failed to release item locks.",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportExcel = async (): Promise<void> => {
    clearFeedback();
    setIsBusy(true);
    try {
      const bytes = await controller.exportExcel(snapshot);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      triggerFileDownload(
        new Blob([copy], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
        `${snapshot.config.roomId}-grades.xlsx`,
      );
      setExportDialogOpen(false);
      setStatusMessage("Exported workbook.");
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : "Failed to export workbook.",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportCsvZip = async (): Promise<void> => {
    clearFeedback();
    setIsBusy(true);
    try {
      const bytes = await controller.exportCsvZip(snapshot);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      triggerFileDownload(
        new Blob([copy], {
          type: "application/zip",
        }),
        `${snapshot.config.roomId}-grades-csv.zip`,
      );
      setExportDialogOpen(false);
      setStatusMessage("Exported CSV archive.");
    } catch (error: unknown) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Failed to export CSV archive.",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleExportBackup = async (): Promise<void> => {
    clearFeedback();
    setIsBusy(true);
    try {
      const backup = await controller.exportBackup();
      triggerFileDownload(
        new Blob([JSON.stringify(backup, null, 2)], {
          type: "application/json",
        }),
        `${snapshot.config.roomId}-backup.json`,
      );
      setStatusMessage("Downloaded room backup.");
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : "Failed to export backup.",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleUnlockJudgeLock = async (row: JudgeSummaryRow): Promise<void> => {
    if (
      row.activeLockItemId === undefined ||
      row.activeLockHolderName === undefined
    ) {
      return;
    }
    clearFeedback();
    setIsBusy(true);
    try {
      await controller.releaseLock(
        row.activeLockItemId,
        row.activeLockHolderName,
        true,
        row.activeLockHolderId,
      );
      setStatusMessage(`Released lock on ${row.activeLockItemId}.`);
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : "Failed to release lock.",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveSettings = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    clearFeedback();
    const parsedCutoff = Number(passCutoff);
    const parsedTotalDiff = Number(totalDiffThreshold);
    const parsedCriterionDiff = Number(criterionDiffThreshold);

    if (
      Number.isNaN(parsedCutoff) ||
      parsedCutoff < 0 ||
      parsedCutoff > maxPossibleScore
    ) {
      setActionError(
        `Cutoff must be between 0 and ${String(maxPossibleScore)}.`,
      );
      return;
    }
    if (Number.isNaN(parsedTotalDiff) || parsedTotalDiff < 0) {
      setActionError("Total Diff threshold must be 0 or greater.");
      return;
    }
    if (Number.isNaN(parsedCriterionDiff) || parsedCriterionDiff < 0) {
      setActionError("Criterion Diff threshold must be 0 or greater.");
      return;
    }

    setIsBusy(true);
    try {
      const nextRules: RoomRules = {
        ...snapshot.config.rules,
        assignmentMode,
        passCutoff: parsedCutoff,
        visibility,
        aggregation,
        totalDiffThreshold: parsedTotalDiff,
        criterionDiffThreshold: parsedCriterionDiff,
        allowRegrading,
        allowNegativeScores,
      };
      await controller.updateRules(nextRules);
      setStatusMessage("Room settings saved.");
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : "Failed to save settings.",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddSubmission = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    clearFeedback();

    const trimmedId = newItemId.trim();
    const trimmedName = newItemName.trim();
    const trimmedEmail = newItemEmail.trim();
    const trimmedTag = newItemTag.trim();
    const trimmedUrl = newItemUrl.trim();

    if (trimmedId.length === 0 || trimmedName.length === 0) {
      setActionError("Submission ID and Name are required.");
      return;
    }
    if (
      snapshot.items.some(
        (existing) => existing.id.toLowerCase() === trimmedId.toLowerCase(),
      )
    ) {
      setActionError(`Submission ID ${trimmedId} already exists.`);
      return;
    }

    const fileName = newItemFile?.name ?? "";
    const mimeType =
      newItemFile !== null ? resolveMimeType(fileName, newItemFile.type) : "";

    const createdItem: SubmissionItem = {
      id: trimmedId,
      name: trimmedName,
      email: trimmedEmail,
      tag: trimmedTag,
      externalUrl: trimmedUrl,
      fileReference: fileName,
      metadata: {},
      media:
        newItemFile !== null
          ? {
              fileName,
              mimeType,
              byteLength: newItemFile.size,
              kind: detectMediaKind(fileName, mimeType, trimmedUrl),
            }
          : null,
    };

    const mediaEntries: MediaUploadEntry[] =
      newItemFile !== null
        ? [
            {
              itemId: trimmedId,
              file: newItemFile,
              mimeType,
              fileName,
            },
          ]
        : [];

    setIsBusy(true);
    try {
      await controller.updateItems(
        [...snapshot.items, createdItem],
        mediaEntries,
      );
      setNewItemId("");
      setNewItemName("");
      setNewItemEmail("");
      setNewItemTag("");
      setNewItemUrl("");
      setNewItemFile(null);
      setStatusMessage(`Added submission ${trimmedId}.`);
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : "Failed to add submission.",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const openEditModal = (item: SubmissionItem): void => {
    clearFeedback();
    setEditingItem(item);
    setEditName(item.name);
    setEditEmail(item.email);
    setEditTag(item.tag);
    setEditUrl(item.externalUrl);
    setEditFile(null);
  };

  const handleSaveEditedSubmission = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (editingItem === null) {
      return;
    }
    clearFeedback();

    const trimmedName = editName.trim();
    if (trimmedName.length === 0) {
      setActionError("Submission Name is required.");
      return;
    }

    const trimmedEmail = editEmail.trim();
    const trimmedTag = editTag.trim();
    const trimmedUrl = editUrl.trim();

    let nextItem: SubmissionItem = {
      ...editingItem,
      name: trimmedName,
      email: trimmedEmail,
      tag: trimmedTag,
      externalUrl: trimmedUrl,
    };

    const mediaEntries: MediaUploadEntry[] = [];
    if (editFile !== null) {
      const fileName = editFile.name;
      const mimeType = resolveMimeType(fileName, editFile.type);
      nextItem = {
        ...nextItem,
        fileReference: fileName,
        media: {
          fileName,
          mimeType,
          byteLength: editFile.size,
          kind: detectMediaKind(fileName, mimeType, trimmedUrl),
        },
      };
      mediaEntries.push({
        itemId: editingItem.id,
        file: editFile,
        mimeType,
        fileName,
      });
    }

    const updatedItems = snapshot.items.map((item) =>
      item.id === editingItem.id ? nextItem : item,
    );

    setIsBusy(true);
    try {
      await controller.updateItems(updatedItems, mediaEntries);
      setEditingItem(null);
      setEditFile(null);
      setStatusMessage(`Updated submission ${editingItem.id}.`);
    } catch (error: unknown) {
      setActionError(
        error instanceof Error ? error.message : "Failed to update submission.",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const judgeRows = buildJudgeSummaryRows(snapshot, judgeName, judgeId, isHost);
  const editingItemLocked =
    editingItem !== null &&
    snapshot.locks.some((lock) => lock.itemId === editingItem.id);

  return (
    <div className="space-y-4">
      <SectionCard
        title="Room Management"
        description="Manage judges, rules, and submissions."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={`btn btn-sm ${isGradingLocked ? "btn-primary" : "btn-outline"}`}
              disabled={isBusy}
              onClick={() => void handleToggleGradingLock()}
            >
              {isGradingLocked ? "Unlock Grading" : "Lock Grading"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={isBusy || snapshot.locks.length === 0}
              onClick={() => {
                setUnlockAllOpen(true);
              }}
            >
              Unlock All ({snapshot.locks.length})
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={isBusy}
              onClick={() => {
                setExportDialogOpen(true);
              }}
            >
              Export
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={isBusy}
              onClick={() => void handleExportBackup()}
            >
              Backup
            </button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-base-300 pb-3">
          {(["judges", "settings", "submissions"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              className={`btn btn-sm ${activeTab === tab ? "btn-primary" : "btn-ghost"}`}
              onClick={() => {
                clearFeedback();
                setActiveTab(tab);
              }}
            >
              {tab === "judges"
                ? "Judges"
                : tab === "settings"
                  ? "Settings"
                  : "Submissions"}
            </button>
          ))}
        </div>

        {statusMessage !== null && (
          <div className="alert alert-success text-xs">{statusMessage}</div>
        )}
        {actionError !== null && (
          <div className="alert alert-error text-xs">{actionError}</div>
        )}

        {activeTab === "judges" && (
          <div className="overflow-x-auto">
            <table className="table table-sm w-full">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Status</th>
                  <th>Role</th>
                  <th>Graded</th>
                  <th>Average</th>
                  <th>Active Lock</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {judgeRows.length === 0 && (
                  <tr>
                    <td
                      colSpan={7}
                      className="text-center text-xs opacity-60 py-6"
                    >
                      No judges recorded yet.
                    </td>
                  </tr>
                )}
                {judgeRows.map((row) => (
                  <tr key={row.key}>
                    <td className="font-medium">{row.judgeName}</td>
                    <td>
                      <span
                        className={`badge badge-sm ${row.isOnline ? "badge-primary" : "badge-ghost"}`}
                      >
                        {row.isOnline ? "Online" : "Offline"}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`badge badge-sm ${row.isHost ? "badge-secondary" : "badge-outline"}`}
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === "settings" && (
          <form
            onSubmit={(event) => void handleSaveSettings(event)}
            className="space-y-4 max-w-2xl"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="form-control">
                <label className="label" htmlFor="manage-rule-assignment">
                  <span className="label-text text-xs font-medium">
                    Assignment
                  </span>
                </label>
                <select
                  id="manage-rule-assignment"
                  className="select select-bordered select-sm"
                  value={assignmentMode}
                  onChange={(event) => {
                    setAssignmentMode(event.target.value as AssignmentMode);
                  }}
                >
                  <option value="random">Random</option>
                  <option value="manual">Manual</option>
                </select>
              </div>

              <div className="form-control">
                <label className="label" htmlFor="manage-rule-cutoff">
                  <span className="label-text text-xs font-medium">
                    Cutoff (Max {maxPossibleScore})
                  </span>
                </label>
                <input
                  id="manage-rule-cutoff"
                  type="number"
                  min={0}
                  max={maxPossibleScore}
                  step="any"
                  className="input input-bordered input-sm"
                  value={passCutoff}
                  onChange={(event) => {
                    setPassCutoff(event.target.value);
                  }}
                  required
                />
              </div>

              <div className="form-control">
                <label className="label" htmlFor="manage-rule-visibility">
                  <span className="label-text text-xs font-medium">
                    Visibility
                  </span>
                </label>
                <select
                  id="manage-rule-visibility"
                  className="select select-bordered select-sm"
                  value={visibility}
                  onChange={(event) => {
                    setVisibility(event.target.value as VisibilityMode);
                  }}
                >
                  <option value="public">Public</option>
                  <option value="blind">Blind</option>
                </select>
              </div>

              <div className="form-control">
                <label className="label" htmlFor="manage-rule-aggregation">
                  <span className="label-text text-xs font-medium">
                    Aggregation
                  </span>
                </label>
                <select
                  id="manage-rule-aggregation"
                  className="select select-bordered select-sm"
                  value={aggregation}
                  onChange={(event) => {
                    setAggregation(event.target.value as AggregationMode);
                  }}
                >
                  <option value="average">Average</option>
                  <option value="trimmed_mean">Trimmed Mean</option>
                  <option value="sum">Sum</option>
                </select>
              </div>

              <div className="form-control">
                <label className="label" htmlFor="manage-rule-total-diff">
                  <span className="label-text text-xs font-medium">
                    Total Diff
                  </span>
                </label>
                <input
                  id="manage-rule-total-diff"
                  type="number"
                  min={0}
                  step="any"
                  className="input input-bordered input-sm"
                  value={totalDiffThreshold}
                  onChange={(event) => {
                    setTotalDiffThreshold(event.target.value);
                  }}
                  required
                />
              </div>

              <div className="form-control">
                <label className="label" htmlFor="manage-rule-criterion-diff">
                  <span className="label-text text-xs font-medium">
                    Criterion Diff
                  </span>
                </label>
                <input
                  id="manage-rule-criterion-diff"
                  type="number"
                  min={0}
                  step="any"
                  className="input input-bordered input-sm"
                  value={criterionDiffThreshold}
                  onChange={(event) => {
                    setCriterionDiffThreshold(event.target.value);
                  }}
                  required
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 pt-1">
              <label className="label cursor-pointer gap-2">
                <input
                  id="manage-rule-regrading"
                  type="checkbox"
                  className="checkbox checkbox-sm checkbox-primary"
                  checked={allowRegrading}
                  onChange={(event) => {
                    setAllowRegrading(event.target.checked);
                  }}
                />
                <span className="label-text text-xs">Allow Regrading</span>
              </label>
              <label className="label cursor-pointer gap-2">
                <input
                  id="manage-rule-negative"
                  type="checkbox"
                  className="checkbox checkbox-sm checkbox-primary"
                  checked={allowNegativeScores}
                  onChange={(event) => {
                    setAllowNegativeScores(event.target.checked);
                  }}
                />
                <span className="label-text text-xs">
                  Allow Negative Scores
                </span>
              </label>
            </div>

            <div>
              <button
                type="submit"
                className="btn btn-sm btn-primary"
                disabled={isBusy}
              >
                {isBusy ? "Saving..." : "Save"}
              </button>
            </div>
          </form>
        )}

        {activeTab === "submissions" && (
          <div className="space-y-5">
            <form
              onSubmit={(event) => void handleAddSubmission(event)}
              className="rounded-lg border border-base-300 bg-base-200/40 p-4 space-y-3"
            >
              <h3 className="text-xs font-semibold uppercase tracking-wide text-base-content/70">
                Add Submission
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="form-control">
                  <label className="label" htmlFor="add-item-id">
                    <span className="label-text text-xs">ID</span>
                  </label>
                  <input
                    id="add-item-id"
                    type="text"
                    className="input input-bordered input-sm"
                    value={newItemId}
                    onChange={(event) => {
                      setNewItemId(event.target.value);
                    }}
                    maxLength={MAX_ITEM_ID_LENGTH}
                    required
                  />
                </div>
                <div className="form-control">
                  <label className="label" htmlFor="add-item-name">
                    <span className="label-text text-xs">Name</span>
                  </label>
                  <input
                    id="add-item-name"
                    type="text"
                    className="input input-bordered input-sm"
                    value={newItemName}
                    onChange={(event) => {
                      setNewItemName(event.target.value);
                    }}
                    maxLength={MAX_ITEM_NAME_LENGTH}
                    required
                  />
                </div>
                <div className="form-control">
                  <label className="label" htmlFor="add-item-email">
                    <span className="label-text text-xs">Email</span>
                  </label>
                  <input
                    id="add-item-email"
                    type="email"
                    className="input input-bordered input-sm"
                    value={newItemEmail}
                    onChange={(event) => {
                      setNewItemEmail(event.target.value);
                    }}
                    maxLength={MAX_ITEM_EMAIL_LENGTH}
                  />
                </div>
                <div className="form-control">
                  <label className="label" htmlFor="add-item-tag">
                    <span className="label-text text-xs">Tag</span>
                  </label>
                  <input
                    id="add-item-tag"
                    type="text"
                    className="input input-bordered input-sm"
                    value={newItemTag}
                    onChange={(event) => {
                      setNewItemTag(event.target.value);
                    }}
                    maxLength={MAX_ITEM_TAG_LENGTH}
                  />
                </div>
                <div className="form-control">
                  <label className="label" htmlFor="add-item-url">
                    <span className="label-text text-xs">External Link</span>
                  </label>
                  <input
                    id="add-item-url"
                    type="url"
                    className="input input-bordered input-sm"
                    value={newItemUrl}
                    onChange={(event) => {
                      setNewItemUrl(event.target.value);
                    }}
                    maxLength={MAX_EXTERNAL_URL_LENGTH}
                  />
                </div>
                <div className="form-control">
                  <label className="label" htmlFor="add-item-file">
                    <span className="label-text text-xs">File</span>
                  </label>
                  <input
                    id="add-item-file"
                    type="file"
                    className="file-input file-input-bordered file-input-sm w-full"
                    onChange={(event) => {
                      setNewItemFile(event.target.files?.[0] ?? null);
                    }}
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="btn btn-sm btn-primary"
                  disabled={isBusy}
                >
                  Add
                </button>
              </div>
            </form>

            <div className="overflow-x-auto">
              <table className="table table-sm w-full">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Name</th>
                    <th>Tag</th>
                    <th>Media</th>
                    <th>Lock</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.items.map((item) => {
                    const activeLock = snapshot.locks.find(
                      (lock) => lock.itemId === item.id,
                    );
                    return (
                      <tr key={item.id}>
                        <td className="font-mono text-xs">{item.id}</td>
                        <td className="font-medium">{item.name}</td>
                        <td>{item.tag || "-"}</td>
                        <td className="text-xs">
                          {item.media?.fileName ??
                            (item.externalUrl.length > 0 ? "Link" : "None")}
                        </td>
                        <td className="text-xs">
                          {activeLock !== undefined
                            ? activeLock.judgeName
                            : "-"}
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            className="btn btn-xs btn-outline"
                            onClick={() => {
                              openEditModal(item);
                            }}
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </SectionCard>

      <ConfirmDialog
        open={unlockAllOpen}
        title="Unlock All Items"
        message="Release every active item lock so judges can claim submissions?"
        confirmLabel="Unlock All"
        busy={isBusy}
        onConfirm={() => {
          void handleConfirmUnlockAll();
        }}
        onCancel={() => {
          setUnlockAllOpen(false);
        }}
      />

      <ModalDialog
        open={exportDialogOpen}
        title="Export Results"
        subtitle="Choose a format for exporting grading results."
        onClose={() => {
          setExportDialogOpen(false);
        }}
      >
        <div className="space-y-2.5">
          <button
            type="button"
            className="btn btn-outline w-full justify-start h-auto py-3 text-left"
            disabled={isBusy}
            onClick={() => {
              void handleExportExcel();
            }}
          >
            <div>
              <div className="text-sm font-semibold">Excel (.xlsx)</div>
              <div className="text-xs font-normal opacity-75">
                Full workbook with Summary and CriteriaDetail sheets.
              </div>
            </div>
          </button>
          <button
            type="button"
            className="btn btn-outline w-full justify-start h-auto py-3 text-left"
            disabled={isBusy}
            onClick={() => {
              void handleExportCsvZip();
            }}
          >
            <div>
              <div className="text-sm font-semibold">CSV (.zip)</div>
              <div className="text-xs font-normal opacity-75">
                Single ZIP archive containing summary.csv and
                criteria-detail.csv.
              </div>
            </div>
          </button>
          <div className="flex justify-end pt-2">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={isBusy}
              onClick={() => {
                setExportDialogOpen(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      </ModalDialog>

      <ModalDialog
        open={editingItem !== null}
        title={editingItem !== null ? `Edit ${editingItem.id}` : "Edit Item"}
        onClose={() => {
          setEditingItem(null);
          setEditFile(null);
        }}
      >
        <form
          onSubmit={(event) => void handleSaveEditedSubmission(event)}
          className="space-y-3"
        >
          <div className="form-control">
            <label className="label" htmlFor="edit-item-name">
              <span className="label-text text-xs">Name</span>
            </label>
            <input
              id="edit-item-name"
              type="text"
              className="input input-bordered input-sm"
              value={editName}
              onChange={(event) => {
                setEditName(event.target.value);
              }}
              maxLength={MAX_ITEM_NAME_LENGTH}
              required
            />
          </div>
          <div className="form-control">
            <label className="label" htmlFor="edit-item-email">
              <span className="label-text text-xs">Email</span>
            </label>
            <input
              id="edit-item-email"
              type="email"
              className="input input-bordered input-sm"
              value={editEmail}
              onChange={(event) => {
                setEditEmail(event.target.value);
              }}
              maxLength={MAX_ITEM_EMAIL_LENGTH}
            />
          </div>
          <div className="form-control">
            <label className="label" htmlFor="edit-item-tag">
              <span className="label-text text-xs">Tag</span>
            </label>
            <input
              id="edit-item-tag"
              type="text"
              className="input input-bordered input-sm"
              value={editTag}
              onChange={(event) => {
                setEditTag(event.target.value);
              }}
              maxLength={MAX_ITEM_TAG_LENGTH}
            />
          </div>
          <div className="form-control">
            <label className="label" htmlFor="edit-item-url">
              <span className="label-text text-xs">External Link</span>
            </label>
            <input
              id="edit-item-url"
              type="url"
              className="input input-bordered input-sm"
              value={editUrl}
              onChange={(event) => {
                setEditUrl(event.target.value);
              }}
              maxLength={MAX_EXTERNAL_URL_LENGTH}
            />
          </div>
          <div className="form-control">
            <label className="label" htmlFor="edit-item-file">
              <span className="label-text text-xs">Replace File</span>
            </label>
            <input
              id="edit-item-file"
              type="file"
              className="file-input file-input-bordered file-input-sm w-full"
              disabled={editingItemLocked}
              onChange={(event) => {
                setEditFile(event.target.files?.[0] ?? null);
              }}
            />
            {editingItemLocked && (
              <p className="text-xs text-warning mt-1">
                Unlock this item before replacing its attached file.
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setEditingItem(null);
                setEditFile(null);
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={isBusy}
            >
              {isBusy ? "Saving..." : "Save"}
            </button>
          </div>
        </form>
      </ModalDialog>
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

function triggerFileDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}
