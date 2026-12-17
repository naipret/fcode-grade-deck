import { useState, type JSX, type SyntheticEvent } from "react";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../config/AppLimits";
import type { RoomController } from "../controller/RoomController";
import type { RoomRules, RoomSnapshot } from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { FormFieldHeader } from "./components/FormFieldHeader";
import { ModalDialog } from "./components/ModalDialog";
import { PasswordInput } from "./components/PasswordInput";
import { SectionCard } from "./components/SectionCard";
import { TooltipWrapper } from "./components/TooltipWrapper";
import { ManageJudgesTab } from "./manage/ManageJudgesTab";
import { ManageRubricTab } from "./manage/ManageRubricTab";
import { ManageSettingsTab } from "./manage/ManageSettingsTab";
import { ManageSubmissionsTab } from "./manage/ManageSubmissionsTab";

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

type ManageTab = "judges" | "rubric" | "submissions" | "rules";

/**
 * Renders the host-only management workspace with Judges, Rubric, Submissions, and Rules tabs.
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
  const [lockConfirmOpen, setLockConfirmOpen] = useState(false);
  const [unlockAllOpen, setUnlockAllOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);

  const isP2PMode = controller.getMode() === "p2p";
  const isGradingLocked = snapshot.config.rules.gradingLocked === true;
  const isConcurrentMode =
    (snapshot.config.rules.itemLockMode ?? "single") === "concurrent";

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
      setAuthError(toErrorMessage(error));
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
              <FormFieldHeader
                htmlFor="manage-host-password"
                label="Host Password"
                required
              />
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
                className="btn btn-sm btn-outline"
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

  const handleSetGradingLock = async (locked: boolean): Promise<void> => {
    clearFeedback();
    setIsBusy(true);
    try {
      const nextRules: RoomRules = {
        ...snapshot.config.rules,
        gradingLocked: locked,
      };
      await controller.updateRules(nextRules);
      setLockConfirmOpen(false);
      setStatusMessage(
        locked
          ? "Grading is now locked for judges."
          : "Grading is now unlocked for judges.",
      );
    } catch (error: unknown) {
      setActionError(toErrorMessage(error));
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
      setActionError(toErrorMessage(error));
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
      setActionError(toErrorMessage(error));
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
      setActionError(toErrorMessage(error));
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
      setActionError(toErrorMessage(error));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Room Management</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={`btn btn-sm ${isGradingLocked ? "btn-primary" : "btn-outline"}`}
            disabled={isBusy}
            onClick={() => {
              if (isGradingLocked) {
                void handleSetGradingLock(false);
                return;
              }
              setLockConfirmOpen(true);
            }}
          >
            {isGradingLocked ? "Unlock Grading" : "Lock Grading"}
          </button>
          {!isConcurrentMode && (
            <TooltipWrapper
              text={
                snapshot.locks.length === 0
                  ? "No active item locks to release."
                  : undefined
              }
              focusable={snapshot.locks.length === 0}
            >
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
            </TooltipWrapper>
          )}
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
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-base-300 pb-3">
        {(["judges", "rubric", "submissions", "rules"] as const).map((tab) => (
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
              : tab === "rubric"
                ? "Rubric"
                : tab === "submissions"
                  ? "Submissions"
                  : "Rules"}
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
        <ManageJudgesTab
          controller={controller}
          snapshot={snapshot}
          judgeName={judgeName}
          judgeId={judgeId}
          isHost={isHost}
          isBusy={isBusy}
          isConcurrentMode={isConcurrentMode}
          onBusyChange={setIsBusy}
          onStatusMessage={setStatusMessage}
          onActionError={setActionError}
          onClearFeedback={clearFeedback}
        />
      )}

      {activeTab === "rubric" && (
        <ManageRubricTab
          controller={controller}
          snapshot={snapshot}
          isBusy={isBusy}
          onBusyChange={setIsBusy}
          onStatusMessage={setStatusMessage}
          onActionError={setActionError}
          onClearFeedback={clearFeedback}
        />
      )}

      {activeTab === "submissions" && (
        <ManageSubmissionsTab
          controller={controller}
          snapshot={snapshot}
          isBusy={isBusy}
          isConcurrentMode={isConcurrentMode}
          onBusyChange={setIsBusy}
          onStatusMessage={setStatusMessage}
          onActionError={setActionError}
          onClearFeedback={clearFeedback}
        />
      )}

      {activeTab === "rules" && (
        <div className="bg-base-100 rounded-xl border border-base-300 p-4">
          <ManageSettingsTab
            controller={controller}
            snapshot={snapshot}
            isBusy={isBusy}
            onBusyChange={setIsBusy}
            onStatusMessage={setStatusMessage}
            onActionError={setActionError}
            onClearFeedback={clearFeedback}
          />
        </div>
      )}

      <ConfirmDialog
        open={lockConfirmOpen}
        title="Lock Grading"
        message={
          snapshot.locks.length > 0
            ? `Locking grading will automatically release all ${String(snapshot.locks.length)} active item locks and block judges from submitting reviews. Continue?`
            : "Locking grading will automatically release any active item locks and block judges from submitting reviews. Continue?"
        }
        confirmLabel="Lock Grading"
        busy={isBusy}
        onConfirm={() => {
          void handleSetGradingLock(true);
        }}
        onCancel={() => {
          setLockConfirmOpen(false);
        }}
      />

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
              className="btn btn-sm btn-outline"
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
    </div>
  );
}

function triggerFileDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}
