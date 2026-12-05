import { useRef, useState, type JSX, type SyntheticEvent } from "react";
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
  DiffWarningMode,
  MediaUploadEntry,
  RoomRules,
  RoomSnapshot,
  SubmissionItem,
  VisibilityMode,
} from "../model/DomainTypes";
import { detectMediaKind, resolveMimeType } from "../util/MediaHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { HelpTooltip } from "./components/HelpTooltip";
import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
} from "./components/Icons";
import { ModalDialog } from "./components/ModalDialog";
import { PasswordInput } from "./components/PasswordInput";
import { SectionCard } from "./components/SectionCard";

type JudgeSortKey = "name" | "status" | "graded" | "average";
type SubmissionSortKey = "index" | "id" | "name" | "tag";
type SortDir = "asc" | "desc";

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
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [submissionSearch, setSubmissionSearch] = useState("");
  const [judgeSortKey, setJudgeSortKey] = useState<JudgeSortKey>("status");
  const [judgeSortDir, setJudgeSortDir] = useState<SortDir>("asc");
  const [submissionSortKey, setSubmissionSortKey] =
    useState<SubmissionSortKey>("index");
  const [submissionSortDir, setSubmissionSortDir] = useState<SortDir>("asc");
  const addFileInputRef = useRef<HTMLInputElement | null>(null);
  const editFileInputRef = useRef<HTMLInputElement | null>(null);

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
  const [diffWarningMode, setDiffWarningMode] = useState<DiffWarningMode>(
    snapshot.config.rules.diffWarningMode ?? "total_and_criterion",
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
        diffWarningMode,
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
    setAddError(null);

    const trimmedId = newItemId.trim();
    const trimmedName = newItemName.trim();
    const trimmedEmail = newItemEmail.trim();
    const trimmedTag = newItemTag.trim();
    const trimmedUrl = newItemUrl.trim();

    if (trimmedId.length === 0 || trimmedName.length === 0) {
      setAddError("Submission ID and Name are required.");
      return;
    }
    if (
      snapshot.items.some(
        (existing) => existing.id.toLowerCase() === trimmedId.toLowerCase(),
      )
    ) {
      setAddError(`Submission ID ${trimmedId} already exists.`);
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
      setAddDialogOpen(false);
      setStatusMessage(`Added submission ${trimmedId}.`);
    } catch (error: unknown) {
      setAddError(
        error instanceof Error ? error.message : "Failed to add submission.",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const openEditModal = (item: SubmissionItem): void => {
    clearFeedback();
    setEditError(null);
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
    setEditError(null);

    const trimmedName = editName.trim();
    if (trimmedName.length === 0) {
      setEditError("Submission Name is required.");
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
      setEditError(
        error instanceof Error ? error.message : "Failed to update submission.",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const judgeRows = buildJudgeSummaryRows(snapshot, judgeName, judgeId, isHost);

  const sortedJudgeRows = [...judgeRows].sort((left, right) => {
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

  const normalizedSubmissionQuery = submissionSearch.trim().toLowerCase();
  const sortedSubmissionRows = snapshot.items
    .map((item, index) => ({ item, originalIndex: index + 1 }))
    .filter(
      ({ item }) =>
        normalizedSubmissionQuery.length === 0 ||
        item.id.toLowerCase().includes(normalizedSubmissionQuery) ||
        item.name.toLowerCase().includes(normalizedSubmissionQuery) ||
        item.tag.toLowerCase().includes(normalizedSubmissionQuery),
    );
  if (!(submissionSortKey === "index" && submissionSortDir === "asc")) {
    const factor = submissionSortDir === "asc" ? 1 : -1;
    sortedSubmissionRows.sort((left, right) => {
      if (submissionSortKey === "index") {
        return (left.originalIndex - right.originalIndex) * factor;
      }
      if (submissionSortKey === "id") {
        return left.item.id.localeCompare(right.item.id) * factor;
      }
      if (submissionSortKey === "name") {
        return left.item.name.localeCompare(right.item.name) * factor;
      }
      return left.item.tag.localeCompare(right.item.tag) * factor;
    });
  }

  const handleJudgeSortToggle = (key: JudgeSortKey): void => {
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

  const handleSubmissionSortToggle = (key: SubmissionSortKey): void => {
    if (submissionSortKey !== key) {
      setSubmissionSortKey(key);
      setSubmissionSortDir("asc");
      return;
    }
    if (submissionSortDir === "asc") {
      setSubmissionSortDir("desc");
      return;
    }
    setSubmissionSortKey("index");
    setSubmissionSortDir("asc");
  };

  const renderJudgeSortIcon = (key: JudgeSortKey): JSX.Element => {
    if (judgeSortKey !== key) {
      return <ArrowUpDownIcon className="w-3 h-3 opacity-40" />;
    }
    return judgeSortDir === "asc" ? (
      <ArrowUpIcon className="w-3 h-3 text-primary" />
    ) : (
      <ArrowDownIcon className="w-3 h-3 text-primary" />
    );
  };

  const renderSubmissionSortIcon = (key: SubmissionSortKey): JSX.Element => {
    if (submissionSortKey !== key) {
      return <ArrowUpDownIcon className="w-3 h-3 opacity-40" />;
    }
    return submissionSortDir === "asc" ? (
      <ArrowUpIcon className="w-3 h-3 text-primary" />
    ) : (
      <ArrowDownIcon className="w-3 h-3 text-primary" />
    );
  };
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
          <div className="overflow-x-auto rounded-lg border border-base-300">
            <table className="table table-sm w-full">
              <thead className="bg-base-200 text-xs uppercase tracking-wider">
                <tr>
                  <th>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 uppercase hover:text-primary"
                      onClick={() => {
                        handleJudgeSortToggle("name");
                      }}
                    >
                      <span>Name</span>
                      {renderJudgeSortIcon("name")}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 uppercase hover:text-primary"
                      onClick={() => {
                        handleJudgeSortToggle("status");
                      }}
                    >
                      <span>Status</span>
                      {renderJudgeSortIcon("status")}
                    </button>
                  </th>
                  <th>Role</th>
                  <th>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 uppercase hover:text-primary"
                      onClick={() => {
                        handleJudgeSortToggle("graded");
                      }}
                    >
                      <span>Graded</span>
                      {renderJudgeSortIcon("graded")}
                    </button>
                  </th>
                  <th>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 uppercase hover:text-primary"
                      onClick={() => {
                        handleJudgeSortToggle("average");
                      }}
                    >
                      <span>Average</span>
                      {renderJudgeSortIcon("average")}
                    </button>
                  </th>
                  <th>Active Lock</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {sortedJudgeRows.length === 0 && (
                  <tr>
                    <td
                      colSpan={7}
                      className="text-center text-xs opacity-60 py-6"
                    >
                      No judges recorded yet.
                    </td>
                  </tr>
                )}
                {sortedJudgeRows.map((row) => (
                  <tr key={row.key}>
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
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <h3 className="col-span-full border-b border-base-300 pb-1 text-xs font-semibold uppercase text-base-content/70">
                Grading and scoring
              </h3>
              <div className="form-control">
                <label className="label py-1" htmlFor="manage-rule-judges">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Judges
                    <HelpTooltip text="Number of independent reviews required for each submission. This is set when the room is created." />
                  </span>
                </label>
                <input
                  id="manage-rule-judges"
                  type="number"
                  className="input input-bordered input-sm w-full"
                  value={snapshot.config.rules.judgesPerItem}
                  disabled
                />
              </div>
              <div className="form-control">
                <label className="label py-1" htmlFor="manage-rule-aggregation">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Aggregation
                    <HelpTooltip text="How multiple judge scores combine into the final score." />
                  </span>
                </label>
                <select
                  id="manage-rule-aggregation"
                  className="select select-bordered select-sm w-full"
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
                <label className="label py-1" htmlFor="manage-rule-visibility">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Visibility
                    <HelpTooltip text="Blind mode hides other judges' scores until host review." />
                  </span>
                </label>
                <select
                  id="manage-rule-visibility"
                  className="select select-bordered select-sm w-full"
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
                <label className="label py-1" htmlFor="manage-rule-assignment">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Assignment
                    <HelpTooltip text="Random assigns the next available item; Manual lets judges pick." />
                  </span>
                </label>
                <select
                  id="manage-rule-assignment"
                  className="select select-bordered select-sm w-full"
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
                <label className="label py-1" htmlFor="manage-rule-cutoff">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Cutoff
                    <HelpTooltip text="Minimum final score required to mark a submission as Pass." />
                  </span>
                </label>
                <input
                  id="manage-rule-cutoff"
                  type="number"
                  min={0}
                  max={maxPossibleScore}
                  step="any"
                  className="input input-bordered input-sm w-full"
                  value={passCutoff}
                  onChange={(event) => {
                    setPassCutoff(event.target.value);
                  }}
                  required
                />
              </div>

              <h3 className="col-span-full border-b border-base-300 pb-1 pt-2 text-xs font-semibold uppercase text-base-content/70">
                Disagreement warnings
              </h3>
              <div className="form-control">
                <label className="label py-1" htmlFor="manage-rule-total-diff">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Total score spread
                    <HelpTooltip text="Difference between the highest and lowest judge total scores. An item reaches this warning threshold at this value." />
                  </span>
                </label>
                <input
                  id="manage-rule-total-diff"
                  type="number"
                  min={0}
                  step="any"
                  className="input input-bordered input-sm w-full"
                  value={totalDiffThreshold}
                  onChange={(event) => {
                    setTotalDiffThreshold(event.target.value);
                  }}
                  required
                />
              </div>

              <div className="form-control">
                <label
                  className="label py-1"
                  htmlFor="manage-rule-criterion-diff"
                >
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Criterion spread
                    <HelpTooltip text="Difference between the highest and lowest scores on one rubric criterion. An item reaches this warning threshold when any criterion does." />
                  </span>
                </label>
                <input
                  id="manage-rule-criterion-diff"
                  type="number"
                  min={0}
                  step="any"
                  className="input input-bordered input-sm w-full"
                  value={criterionDiffThreshold}
                  onChange={(event) => {
                    setCriterionDiffThreshold(event.target.value);
                  }}
                  required
                />
              </div>

              <div className="form-control">
                <label
                  className="label py-1"
                  htmlFor="manage-rule-diff-warning"
                >
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Flag items when
                    <HelpTooltip text="Choose whether an item is flagged by its total score spread alone or by its total score or any criterion spread." />
                  </span>
                </label>
                <select
                  id="manage-rule-diff-warning"
                  className="select select-bordered select-sm w-full"
                  value={diffWarningMode}
                  onChange={(event) => {
                    setDiffWarningMode(event.target.value as DiffWarningMode);
                  }}
                >
                  <option value="total_and_criterion">
                    Total score or any criterion
                  </option>
                  <option value="total_only">Total score only</option>
                </select>
              </div>

              <h3 className="col-span-full border-b border-base-300 pb-1 pt-2 text-xs font-semibold uppercase text-base-content/70">
                Room behavior
              </h3>
              <div className="form-control">
                <label className="label py-1" htmlFor="manage-rule-lock">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Lock timeout (seconds)
                    <HelpTooltip text="Seconds before an inactive grading lock expires automatically. This is set when the room is created." />
                  </span>
                </label>
                <input
                  id="manage-rule-lock"
                  type="number"
                  className="input input-bordered input-sm w-full"
                  value={snapshot.config.rules.lockTimeoutSeconds}
                  disabled
                />
              </div>
              <div className="form-control">
                <label className="label py-1" htmlFor="manage-rule-heartbeat">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Heartbeat interval (seconds)
                    <HelpTooltip text="Interval for renewing an active grading lock. This is set when the room is created." />
                  </span>
                </label>
                <input
                  id="manage-rule-heartbeat"
                  type="number"
                  className="input input-bordered input-sm w-full"
                  value={snapshot.config.rules.heartbeatIntervalSeconds}
                  disabled
                />
              </div>
              <div className="form-control">
                <label className="label py-1" htmlFor="manage-rule-regrading">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Regrading
                    <HelpTooltip text="Allow judges to edit and resubmit their own grades." />
                  </span>
                </label>
                <select
                  id="manage-rule-regrading"
                  className="select select-bordered select-sm w-full"
                  value={allowRegrading ? "allowed" : "disabled"}
                  onChange={(event) => {
                    setAllowRegrading(event.target.value === "allowed");
                  }}
                >
                  <option value="allowed">Allowed</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>

              <div className="form-control">
                <label className="label py-1" htmlFor="manage-rule-negative">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Negative scores
                    <HelpTooltip text="Allow negative criterion scores and negative total scores." />
                  </span>
                </label>
                <select
                  id="manage-rule-negative"
                  className="select select-bordered select-sm w-full"
                  value={allowNegativeScores ? "allowed" : "disabled"}
                  onChange={(event) => {
                    setAllowNegativeScores(event.target.value === "allowed");
                  }}
                >
                  <option value="allowed">Allowed</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>

              <h3 className="col-span-full border-b border-base-300 pb-1 pt-2 text-xs font-semibold uppercase text-base-content/70">
                P2P connection
              </h3>
              <div className="form-control">
                <label className="label py-1" htmlFor="manage-rule-relays">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    Relays
                    <HelpTooltip text="WebRTC signaling relay URLs. This is set when the room is created." />
                  </span>
                </label>
                <textarea
                  id="manage-rule-relays"
                  rows={2}
                  className="textarea textarea-bordered font-mono text-xs w-full resize-y"
                  value={snapshot.config.rules.p2pRelays.join(", ")}
                  disabled
                />
              </div>
              <div className="form-control">
                <label className="label py-1" htmlFor="manage-rule-ice">
                  <span className="label-text text-xs inline-flex items-center gap-1">
                    ICE Servers
                    <HelpTooltip text="STUN and TURN servers used by P2P WebRTC connections. This is set when the room is created." />
                  </span>
                </label>
                <textarea
                  id="manage-rule-ice"
                  rows={2}
                  className="textarea textarea-bordered font-mono text-xs w-full resize-y"
                  value={JSON.stringify(
                    snapshot.config.rules.iceServers,
                    null,
                    2,
                  )}
                  disabled
                />
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-base-300">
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
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="search"
                placeholder="Search..."
                aria-label="Search managed submissions"
                className="input input-bordered input-xs w-56"
                value={submissionSearch}
                onChange={(event) => {
                  setSubmissionSearch(event.target.value);
                }}
              />
              <button
                type="button"
                className="btn btn-xs btn-primary"
                disabled={isBusy}
                onClick={() => {
                  clearFeedback();
                  setAddError(null);
                  setAddDialogOpen(true);
                }}
              >
                Add
              </button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-base-300">
              <table className="table table-sm w-full">
                <thead className="bg-base-200 text-xs uppercase tracking-wider">
                  <tr>
                    <th className="w-12">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 uppercase hover:text-primary"
                        onClick={() => {
                          handleSubmissionSortToggle("index");
                        }}
                      >
                        <span>#</span>
                        {renderSubmissionSortIcon("index")}
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 uppercase hover:text-primary"
                        onClick={() => {
                          handleSubmissionSortToggle("id");
                        }}
                      >
                        <span>ID</span>
                        {renderSubmissionSortIcon("id")}
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 uppercase hover:text-primary"
                        onClick={() => {
                          handleSubmissionSortToggle("name");
                        }}
                      >
                        <span>Name</span>
                        {renderSubmissionSortIcon("name")}
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 uppercase hover:text-primary"
                        onClick={() => {
                          handleSubmissionSortToggle("tag");
                        }}
                      >
                        <span>Tag</span>
                        {renderSubmissionSortIcon("tag")}
                      </button>
                    </th>
                    <th>Media</th>
                    <th>Lock</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedSubmissionRows.length === 0 && (
                    <tr>
                      <td
                        colSpan={7}
                        className="text-center text-xs opacity-60 py-6"
                      >
                        No submissions match the current search.
                      </td>
                    </tr>
                  )}
                  {sortedSubmissionRows.map(({ item, originalIndex }) => {
                    const activeLock = snapshot.locks.find(
                      (lock) => lock.itemId === item.id,
                    );
                    return (
                      <tr key={item.id} className="hover:bg-base-200/60">
                        <td className="font-mono text-xs opacity-70 tabular-nums">
                          {originalIndex}
                        </td>
                        <td className="font-mono text-xs">{item.id}</td>
                        <td className="font-medium">{item.name}</td>
                        <td>{item.tag || "-"}</td>
                        <td className="text-xs font-mono">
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
        open={addDialogOpen}
        title="Add Submission"
        subtitle="Add a new item or upload an attachment."
        onClose={() => {
          setAddDialogOpen(false);
          setAddError(null);
          setNewItemFile(null);
        }}
      >
        <form
          onSubmit={(event) => void handleAddSubmission(event)}
          className="space-y-3"
        >
          {addError !== null && (
            <div role="alert" className="alert alert-error text-xs">
              <span>{addError}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="form-control">
              <label className="label py-1" htmlFor="add-item-id">
                <span className="label-text text-xs">ID</span>
              </label>
              <input
                id="add-item-id"
                type="text"
                className="input input-bordered input-sm w-full"
                value={newItemId}
                onChange={(event) => {
                  setNewItemId(event.target.value);
                }}
                maxLength={MAX_ITEM_ID_LENGTH}
                required
              />
            </div>
            <div className="form-control">
              <label className="label py-1" htmlFor="add-item-name">
                <span className="label-text text-xs">Name</span>
              </label>
              <input
                id="add-item-name"
                type="text"
                className="input input-bordered input-sm w-full"
                value={newItemName}
                onChange={(event) => {
                  setNewItemName(event.target.value);
                }}
                maxLength={MAX_ITEM_NAME_LENGTH}
                required
              />
            </div>
            <div className="form-control">
              <label className="label py-1" htmlFor="add-item-email">
                <span className="label-text text-xs">Email</span>
              </label>
              <input
                id="add-item-email"
                type="email"
                className="input input-bordered input-sm w-full"
                value={newItemEmail}
                onChange={(event) => {
                  setNewItemEmail(event.target.value);
                }}
                maxLength={MAX_ITEM_EMAIL_LENGTH}
              />
            </div>
            <div className="form-control">
              <label className="label py-1" htmlFor="add-item-tag">
                <span className="label-text text-xs">Tag</span>
              </label>
              <input
                id="add-item-tag"
                type="text"
                className="input input-bordered input-sm w-full"
                value={newItemTag}
                onChange={(event) => {
                  setNewItemTag(event.target.value);
                }}
                maxLength={MAX_ITEM_TAG_LENGTH}
              />
            </div>
          </div>
          <div className="form-control">
            <label className="label py-1" htmlFor="add-item-url">
              <span className="label-text text-xs">External Link</span>
            </label>
            <input
              id="add-item-url"
              type="url"
              className="input input-bordered input-sm w-full"
              value={newItemUrl}
              onChange={(event) => {
                setNewItemUrl(event.target.value);
              }}
              maxLength={MAX_EXTERNAL_URL_LENGTH}
            />
          </div>
          <div className="form-control">
            <label className="label py-1" htmlFor="add-item-file">
              <span className="label-text text-xs">Attachment</span>
            </label>
            <input
              ref={addFileInputRef}
              id="add-item-file"
              type="file"
              className="hidden"
              onChange={(event) => {
                setNewItemFile(event.target.files?.[0] ?? null);
              }}
            />
            <div className="flex items-center justify-between gap-2 rounded-lg border border-base-300 bg-base-100 px-3 py-2">
              <span className="text-xs font-mono truncate opacity-75">
                {newItemFile?.name ?? "No file"}
              </span>
              <button
                type="button"
                className="btn btn-xs btn-outline shrink-0"
                onClick={() => {
                  addFileInputRef.current?.click();
                }}
              >
                {newItemFile !== null ? "Replace" : "Attach"}
              </button>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setAddDialogOpen(false);
                setNewItemFile(null);
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={isBusy}
            >
              Add
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={editingItem !== null}
        title={editingItem !== null ? `Edit ${editingItem.id}` : "Edit Item"}
        onClose={() => {
          setEditingItem(null);
          setEditError(null);
          setEditFile(null);
        }}
      >
        <form
          onSubmit={(event) => void handleSaveEditedSubmission(event)}
          className="space-y-3"
        >
          {editError !== null && (
            <div role="alert" className="alert alert-error text-xs">
              <span>{editError}</span>
            </div>
          )}
          <div className="form-control">
            <label className="label py-1" htmlFor="edit-item-name">
              <span className="label-text text-xs">Name</span>
            </label>
            <input
              id="edit-item-name"
              type="text"
              className="input input-bordered input-sm w-full"
              value={editName}
              onChange={(event) => {
                setEditName(event.target.value);
              }}
              maxLength={MAX_ITEM_NAME_LENGTH}
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="form-control">
              <label className="label py-1" htmlFor="edit-item-email">
                <span className="label-text text-xs">Email</span>
              </label>
              <input
                id="edit-item-email"
                type="email"
                className="input input-bordered input-sm w-full"
                value={editEmail}
                onChange={(event) => {
                  setEditEmail(event.target.value);
                }}
                maxLength={MAX_ITEM_EMAIL_LENGTH}
              />
            </div>
            <div className="form-control">
              <label className="label py-1" htmlFor="edit-item-tag">
                <span className="label-text text-xs">Tag</span>
              </label>
              <input
                id="edit-item-tag"
                type="text"
                className="input input-bordered input-sm w-full"
                value={editTag}
                onChange={(event) => {
                  setEditTag(event.target.value);
                }}
                maxLength={MAX_ITEM_TAG_LENGTH}
              />
            </div>
          </div>
          <div className="form-control">
            <label className="label py-1" htmlFor="edit-item-url">
              <span className="label-text text-xs">External Link</span>
            </label>
            <input
              id="edit-item-url"
              type="url"
              className="input input-bordered input-sm w-full"
              value={editUrl}
              onChange={(event) => {
                setEditUrl(event.target.value);
              }}
              maxLength={MAX_EXTERNAL_URL_LENGTH}
            />
          </div>
          <div className="form-control">
            <label className="label py-1" htmlFor="edit-item-file">
              <span className="label-text text-xs">Attachment</span>
            </label>
            <input
              ref={editFileInputRef}
              id="edit-item-file"
              type="file"
              className="hidden"
              disabled={editingItemLocked}
              onChange={(event) => {
                setEditFile(event.target.files?.[0] ?? null);
              }}
            />
            <div className="flex items-center justify-between gap-2 rounded-lg border border-base-300 bg-base-100 px-3 py-2">
              <span className="text-xs font-mono truncate opacity-75">
                {editFile?.name ?? editingItem?.media?.fileName ?? "No file"}
              </span>
              <button
                type="button"
                className="btn btn-xs btn-outline shrink-0"
                disabled={editingItemLocked}
                onClick={() => {
                  editFileInputRef.current?.click();
                }}
              >
                {editFile !== null || editingItem?.media !== null
                  ? "Replace"
                  : "Attach"}
              </button>
            </div>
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
