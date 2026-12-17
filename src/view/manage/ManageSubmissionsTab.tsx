import { useMemo, useRef, useState, type ChangeEvent, type JSX } from "react";
import type { RoomController } from "../../controller/RoomController";
import type {
  MediaUploadEntry,
  RoomSnapshot,
  SubmissionItem,
} from "../../model/DomainTypes";
import { toErrorMessage } from "../../util/GuardHelper";
import { detectMediaKind, resolveMimeType } from "../../util/MediaHelper";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DisqualifyItemDialog } from "../components/DisqualifyItemDialog";
import { DisqualifyToggleButton } from "../components/DisqualifyToggleButton";
import { exportSubmissionsTabular } from "../components/FileDownloadHelper";
import { ReorderButtons } from "../components/ReorderButtons";
import {
  SortableHeader,
  type SortDirection,
} from "../components/SortableHeader";
import {
  SubmissionFormModal,
  type SubmissionFormSubmitPayload,
} from "../components/SubmissionFormModal";
import {
  SubmissionImportModal,
  type SubmissionImportResult,
} from "../components/SubmissionImportModal";
import { toggleTableSort } from "../components/TableSortHelper";
import { TableToolbar } from "../components/TableToolbar";
import {
  TabularExportModal,
  type TabularExportFormat,
} from "../components/TabularExportModal";
import {
  loadTabularFileForImport,
  type LoadedTabularSource,
} from "../components/TabularImportHelper";
import { TooltipWrapper } from "../components/TooltipWrapper";

type SubmissionSortKey = "index" | "id" | "name" | "tag";

/**
 * Props for the Submissions management tab.
 */
export interface ManageSubmissionsTabProps {
  readonly controller: RoomController;
  readonly snapshot: RoomSnapshot;
  readonly isBusy: boolean;
  readonly isConcurrentMode: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onActionError: (message: string) => void;
  readonly onClearFeedback: () => void;
}

const ADD_LOCKED_TOOLTIP = "Lock grading before adding a submission.";
const IMPORT_LOCKED_TOOLTIP = "Lock grading before importing submissions.";

/**
 * Renders the submission search, creation, reordering, editing, disqualification, and deletion controls.
 *
 * @param props controller, synchronized snapshot, busy flag, lock mode, and error callbacks
 * @returns submissions management tab component
 */
export function ManageSubmissionsTab({
  controller,
  snapshot,
  isBusy,
  isConcurrentMode,
  onBusyChange,
  onActionError,
  onClearFeedback,
}: ManageSubmissionsTabProps): JSX.Element {
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<SubmissionItem | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [submissionSearch, setSubmissionSearch] = useState("");
  const [submissionSortKey, setSubmissionSortKey] =
    useState<SubmissionSortKey>("index");
  const [submissionSortDir, setSubmissionSortDir] =
    useState<SortDirection>("asc");
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [deletingItem, setDeletingItem] = useState<SubmissionItem | null>(null);
  const [disqualifyItem, setDisqualifyItem] = useState<SubmissionItem | null>(
    null,
  );
  const [disqualifyError, setDisqualifyError] = useState<string | null>(null);
  const [restoreItem, setRestoreItem] = useState<SubmissionItem | null>(null);
  const [importSource, setImportSource] = useState<LoadedTabularSource | null>(
    null,
  );
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const isGradingLocked = snapshot.config.rules.gradingLocked === true;
  const existingItemIdSet = useMemo(
    () => new Set(snapshot.items.map((item) => item.id.trim().toLowerCase())),
    [snapshot.items],
  );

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

  const handleAddSubmission = async (
    payload: SubmissionFormSubmitPayload,
  ): Promise<void> => {
    onClearFeedback();
    setAddError(null);

    if (
      snapshot.items.some(
        (existing) => existing.id.toLowerCase() === payload.id.toLowerCase(),
      )
    ) {
      setAddError(`Submission ID ${payload.id} already exists.`);
      return;
    }

    const fileName = payload.file?.name ?? "";
    const mimeType =
      payload.file !== null ? resolveMimeType(fileName, payload.file.type) : "";

    const createdItem: SubmissionItem = {
      id: payload.id,
      name: payload.name,
      email: payload.email,
      tag: payload.tag,
      externalUrl: payload.externalUrl,
      fileReference: fileName,
      metadata: {},
      media:
        payload.file !== null
          ? {
              fileName,
              mimeType,
              byteLength: payload.file.size,
              kind: detectMediaKind(fileName, mimeType, payload.externalUrl),
            }
          : null,
    };

    const mediaEntries: MediaUploadEntry[] =
      payload.file !== null
        ? [
            {
              itemId: payload.id,
              file: payload.file,
              mimeType,
              fileName,
            },
          ]
        : [];

    onBusyChange(true);
    try {
      await controller.updateItems(
        [...snapshot.items, createdItem],
        mediaEntries,
      );
      setAddDialogOpen(false);
    } catch (error: unknown) {
      setAddError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleSaveEditedSubmission = async (
    payload: SubmissionFormSubmitPayload,
  ): Promise<void> => {
    if (editingItem === null) {
      return;
    }
    onClearFeedback();
    setEditError(null);

    let nextItem: SubmissionItem = {
      ...editingItem,
      name: payload.name,
      email: payload.email,
      tag: payload.tag,
      externalUrl: payload.externalUrl,
    };

    const mediaEntries: MediaUploadEntry[] = [];
    if (payload.file !== null) {
      const fileName = payload.file.name;
      const mimeType = resolveMimeType(fileName, payload.file.type);
      nextItem = {
        ...nextItem,
        fileReference: fileName,
        media: {
          fileName,
          mimeType,
          byteLength: payload.file.size,
          kind: detectMediaKind(fileName, mimeType, payload.externalUrl),
        },
      };
      mediaEntries.push({
        itemId: editingItem.id,
        file: payload.file,
        mimeType,
        fileName,
      });
    }

    const updatedItems = snapshot.items.map((item) =>
      item.id === editingItem.id ? nextItem : item,
    );

    onBusyChange(true);
    try {
      await controller.updateItems(updatedItems, mediaEntries);
      setEditingItem(null);
    } catch (error: unknown) {
      setEditError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleMoveSubmission = async (
    index: number,
    direction: -1 | 1,
  ): Promise<void> => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= snapshot.items.length) {
      return;
    }
    const nextItems = [...snapshot.items];
    const current = nextItems[index];
    const target = nextItems[targetIndex];
    if (current === undefined || target === undefined) {
      return;
    }
    nextItems[index] = target;
    nextItems[targetIndex] = current;
    onClearFeedback();
    onBusyChange(true);
    try {
      await controller.updateItems(nextItems, []);
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleConfirmDeleteSubmission = async (): Promise<void> => {
    if (deletingItem === null) {
      return;
    }
    const target = deletingItem;
    onClearFeedback();
    onBusyChange(true);
    try {
      await controller.deleteItem(target.id);
      setDeletingItem(null);
    } catch (error: unknown) {
      setDeletingItem(null);
      onActionError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleConfirmDisqualify = async (reason: string): Promise<void> => {
    if (disqualifyItem === null) {
      return;
    }
    const target = disqualifyItem;
    onClearFeedback();
    setDisqualifyError(null);
    onBusyChange(true);
    try {
      await controller.setItemDisqualification(target.id, true, reason);
      setDisqualifyItem(null);
    } catch (error: unknown) {
      setDisqualifyError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleConfirmRestore = async (): Promise<void> => {
    if (restoreItem === null) {
      return;
    }
    const target = restoreItem;
    onClearFeedback();
    onBusyChange(true);
    try {
      await controller.setItemDisqualification(target.id, false);
      setRestoreItem(null);
    } catch (error: unknown) {
      setRestoreItem(null);
      onActionError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleSubmissionSortToggle = (key: SubmissionSortKey): void => {
    const next = toggleTableSort(
      submissionSortKey,
      submissionSortDir,
      key,
      "index",
    );
    setSubmissionSortKey(next.key);
    setSubmissionSortDir(next.direction);
  };

  const handleImportFile = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) {
      return;
    }
    onClearFeedback();
    setImportError(null);
    setImportNotice(null);
    try {
      const loaded = await loadTabularFileForImport(file);
      setImportSource(loaded);
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    }
  };

  const handleApplyImport = async (
    result: SubmissionImportResult,
  ): Promise<void> => {
    onClearFeedback();
    setImportError(null);
    setImportNotice(null);
    const seenIds = new Set(
      snapshot.items.map((item) => item.id.trim().toLowerCase()),
    );
    const newItems: SubmissionItem[] = [];
    const mediaEntries: MediaUploadEntry[] = [];
    let skippedCount = 0;

    for (const candidate of result.items) {
      const normalizedId = candidate.id.trim().toLowerCase();
      if (normalizedId.length === 0 || seenIds.has(normalizedId)) {
        skippedCount += 1;
        continue;
      }
      seenIds.add(normalizedId);
      const matchedFile = result.matchedFilesByItemId.get(candidate.id) ?? null;
      if (matchedFile !== null) {
        const fileName = matchedFile.name;
        const mimeType = resolveMimeType(fileName, matchedFile.type);
        newItems.push({
          ...candidate,
          fileReference: fileName,
          media: {
            fileName,
            mimeType,
            byteLength: matchedFile.size,
            kind: detectMediaKind(fileName, mimeType, candidate.externalUrl),
          },
        });
        mediaEntries.push({
          itemId: candidate.id,
          file: matchedFile,
          mimeType,
          fileName,
        });
      } else {
        newItems.push(candidate);
      }
    }

    if (newItems.length === 0) {
      setImportSource(null);
      setImportNotice(
        `No new submissions to import (${String(skippedCount)} existing skipped).`,
      );
      return;
    }

    onBusyChange(true);
    try {
      await controller.updateItems(
        [...snapshot.items, ...newItems],
        mediaEntries,
      );
      setImportSource(null);
      const skippedSuffix =
        skippedCount > 0 ? `, ${String(skippedCount)} existing skipped` : "";
      const fileSuffix =
        mediaEntries.length > 0
          ? `, ${String(mediaEntries.length)} files attached`
          : "";
      setImportNotice(
        `Imported ${String(newItems.length)} new submissions${fileSuffix}${skippedSuffix}.`,
      );
    } catch (error: unknown) {
      setImportError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleExport = async (format: TabularExportFormat): Promise<void> => {
    onClearFeedback();
    setIsExporting(true);
    try {
      await exportSubmissionsTabular(
        snapshot.items,
        format,
        `${snapshot.config.roomId}-submissions`,
      );
      setExportOpen(false);
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    } finally {
      setIsExporting(false);
    }
  };

  const normalizedSubmissionQuery = submissionSearch.trim().toLowerCase();
  const isSearchActive = normalizedSubmissionQuery.length > 0;
  const isCustomSort = !(
    submissionSortKey === "index" && submissionSortDir === "asc"
  );
  const reorderBlockedReason =
    isSearchActive || isCustomSort
      ? "Clear search and sort to reorder submissions."
      : undefined;

  const sortedSubmissionRows = snapshot.items
    .map((item, index) => ({ item, index, originalIndex: index + 1 }))
    .filter(
      ({ item }) =>
        !isSearchActive ||
        item.id.toLowerCase().includes(normalizedSubmissionQuery) ||
        item.name.toLowerCase().includes(normalizedSubmissionQuery) ||
        item.tag.toLowerCase().includes(normalizedSubmissionQuery),
    );
  if (isCustomSort) {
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

  const editingItemLocked =
    editingItem !== null &&
    snapshot.locks.some((lock) => lock.itemId === editingItem.id);

  const deletingReviewCount =
    deletingItem !== null
      ? snapshot.grades.filter((grade) => grade.itemId === deletingItem.id)
          .length
      : 0;

  return (
    <div className="space-y-4">
      <input
        ref={importInputRef}
        type="file"
        accept=".xlsx,.csv"
        className="hidden"
        onChange={(event) => {
          void handleImportFile(event);
        }}
      />

      {importNotice !== null && (
        <div role="status" className="alert alert-info text-xs py-2">
          <span>{importNotice}</span>
        </div>
      )}

      <TableToolbar
        rightExtra={
          <>
            <TooltipWrapper
              text={!isGradingLocked ? IMPORT_LOCKED_TOOLTIP : undefined}
              focusable={!isGradingLocked}
            >
              <button
                type="button"
                className="btn btn-xs btn-outline"
                disabled={isBusy || !isGradingLocked}
                title={!isGradingLocked ? IMPORT_LOCKED_TOOLTIP : undefined}
                onClick={() => {
                  onClearFeedback();
                  importInputRef.current?.click();
                }}
              >
                Import
              </button>
            </TooltipWrapper>
            <TooltipWrapper
              text={
                snapshot.items.length === 0
                  ? "Add at least one submission first."
                  : undefined
              }
              focusable={snapshot.items.length === 0}
            >
              <button
                type="button"
                className="btn btn-xs btn-outline"
                disabled={isBusy || snapshot.items.length === 0}
                onClick={() => {
                  onClearFeedback();
                  setExportOpen(true);
                }}
              >
                Export
              </button>
            </TooltipWrapper>
          </>
        }
        addButton={{
          onClick: () => {
            onClearFeedback();
            setAddError(null);
            setAddDialogOpen(true);
          },
          disabled: isBusy || !isGradingLocked,
          title: !isGradingLocked ? ADD_LOCKED_TOOLTIP : undefined,
        }}
        search={{
          value: submissionSearch,
          onChange: setSubmissionSearch,
          ariaLabel: "Search managed submissions",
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
              <SortableHeader
                label="#"
                columnKey="index"
                activeKey={submissionSortKey}
                direction={submissionSortDir}
                onToggle={handleSubmissionSortToggle}
                className="w-12"
              />
              <SortableHeader
                label="ID"
                columnKey="id"
                activeKey={submissionSortKey}
                direction={submissionSortDir}
                onToggle={handleSubmissionSortToggle}
              />
              <SortableHeader
                label="Name"
                columnKey="name"
                activeKey={submissionSortKey}
                direction={submissionSortDir}
                onToggle={handleSubmissionSortToggle}
              />
              <SortableHeader
                label="Tag"
                columnKey="tag"
                activeKey={submissionSortKey}
                direction={submissionSortDir}
                onToggle={handleSubmissionSortToggle}
              />
              <th scope="col">Media</th>
              <th scope="col" className="text-center">
                Lock
              </th>
              <th scope="col" className="text-right">
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {sortedSubmissionRows.length === 0 && (
              <tr>
                <td colSpan={7} className="text-center text-xs opacity-60 py-6">
                  No submissions match the current search.
                </td>
              </tr>
            )}
            {sortedSubmissionRows.map(({ item, index, originalIndex }) => {
              const activeLock = snapshot.locks.find(
                (lock) => lock.itemId === item.id,
              );
              const isDisqualified = item.disqualified === true;
              const deleteBlocked =
                !isGradingLocked ||
                (!isConcurrentMode && activeLock !== undefined);
              const deleteTitle = !isGradingLocked
                ? "Lock grading before deleting a submission."
                : !isConcurrentMode && activeLock !== undefined
                  ? "Unlock this submission before deleting it."
                  : undefined;
              return (
                <tr
                  key={item.id}
                  className={
                    isDisqualified
                      ? "bg-error/10 hover:bg-error/15"
                      : "hover:bg-base-200/60"
                  }
                >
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
                  <td className="text-center text-xs">
                    {activeLock !== undefined ? activeLock.judgeName : "-"}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <DisqualifyToggleButton
                        isDisqualified={isDisqualified}
                        disabled={isBusy}
                        onClick={() => {
                          onClearFeedback();
                          if (isDisqualified) {
                            setRestoreItem(item);
                            return;
                          }
                          setDisqualifyError(null);
                          setDisqualifyItem(item);
                        }}
                      />
                      <ReorderButtons
                        itemLabel={item.name}
                        isFirst={index === 0}
                        isLast={index === snapshot.items.length - 1}
                        disabled={isBusy}
                        blockedReason={reorderBlockedReason}
                        onMoveUp={() => {
                          void handleMoveSubmission(index, -1);
                        }}
                        onMoveDown={() => {
                          void handleMoveSubmission(index, 1);
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-xs btn-outline"
                        disabled={isBusy}
                        onClick={() => {
                          onClearFeedback();
                          setEditError(null);
                          setEditingItem(item);
                        }}
                      >
                        Edit
                      </button>
                      <TooltipWrapper
                        text={deleteTitle}
                        focusable={isBusy || deleteBlocked}
                      >
                        <button
                          type="button"
                          className="btn btn-xs btn-outline btn-error"
                          disabled={isBusy || deleteBlocked}
                          title={deleteTitle}
                          onClick={() => {
                            onClearFeedback();
                            setDeletingItem(item);
                          }}
                        >
                          Delete
                        </button>
                      </TooltipWrapper>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <SubmissionFormModal
        open={addDialogOpen}
        mode="add"
        title="Add Submission"
        idPrefix="add-item"
        initialValues={{
          id: "",
          name: "",
          email: "",
          tag: "",
          externalUrl: "",
        }}
        isBusy={isBusy}
        externalError={addError}
        onClose={() => {
          setAddDialogOpen(false);
          setAddError(null);
        }}
        onSubmit={handleAddSubmission}
      />

      <SubmissionFormModal
        open={editingItem !== null}
        mode="edit"
        title={editingItem !== null ? `Edit ${editingItem.id}` : "Edit Item"}
        idPrefix="edit-item"
        showIdField={false}
        initialValues={
          editingItem !== null
            ? {
                id: editingItem.id,
                name: editingItem.name,
                email: editingItem.email,
                tag: editingItem.tag,
                externalUrl: editingItem.externalUrl,
                existingFileName: editingItem.media?.fileName,
              }
            : {
                id: "",
                name: "",
                email: "",
                tag: "",
                externalUrl: "",
              }
        }
        lockedWarning={
          editingItemLocked
            ? "This submission is currently locked by a judge. Saving changes will update its metadata and media immediately."
            : undefined
        }
        isBusy={isBusy}
        externalError={editError}
        onClose={() => {
          setEditingItem(null);
          setEditError(null);
        }}
        onSubmit={handleSaveEditedSubmission}
      />

      <ConfirmDialog
        open={deletingItem !== null}
        title="Delete Submission"
        message={
          deletingItem !== null
            ? `Delete submission "${deletingItem.name}" (${deletingItem.id})? ${
                deletingReviewCount > 0
                  ? `${String(deletingReviewCount)} existing ${deletingReviewCount === 1 ? "review" : "reviews"} will also be permanently deleted.`
                  : "This action cannot be undone."
              }`
            : ""
        }
        confirmLabel="Delete"
        destructive
        busy={isBusy}
        onConfirm={() => {
          void handleConfirmDeleteSubmission();
        }}
        onCancel={() => {
          setDeletingItem(null);
        }}
      />

      <DisqualifyItemDialog
        item={disqualifyItem}
        busy={isBusy}
        errorMessage={disqualifyError}
        onConfirm={(reason) => {
          void handleConfirmDisqualify(reason);
        }}
        onClose={() => {
          setDisqualifyItem(null);
          setDisqualifyError(null);
        }}
      />

      <ConfirmDialog
        open={restoreItem !== null}
        title="Restore Submission"
        message={
          restoreItem !== null
            ? `Restore "${restoreItem.name}" (${restoreItem.id}) to active grading? Existing reviews will be preserved.`
            : ""
        }
        confirmLabel="Restore"
        busy={isBusy}
        onConfirm={() => {
          void handleConfirmRestore();
        }}
        onCancel={() => {
          setRestoreItem(null);
        }}
      />

      <SubmissionImportModal
        source={importSource}
        idPrefix="manage-submission"
        noticeMessage="Only submissions with new IDs will be appended. Existing submissions, reviews, and disqualification states will remain unchanged."
        existingItemIds={existingItemIdSet}
        externalError={importError}
        isBusy={isBusy}
        onApply={handleApplyImport}
        onClose={() => {
          setImportSource(null);
          setImportError(null);
        }}
      />

      <TabularExportModal
        open={exportOpen}
        title="Export Submissions"
        isExporting={isExporting}
        onExport={(format) => {
          void handleExport(format);
        }}
        onClose={() => {
          setExportOpen(false);
        }}
      />
    </div>
  );
}
