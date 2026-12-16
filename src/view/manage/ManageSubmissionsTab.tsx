import { useRef, useState, type JSX, type SyntheticEvent } from "react";
import {
  MAX_EXTERNAL_URL_LENGTH,
  MAX_ITEM_EMAIL_LENGTH,
  MAX_ITEM_ID_LENGTH,
  MAX_ITEM_NAME_LENGTH,
  MAX_ITEM_TAG_LENGTH,
} from "../../config/AppLimits";
import type { RoomController } from "../../controller/RoomController";
import type {
  MediaUploadEntry,
  RoomSnapshot,
  SubmissionItem,
} from "../../model/DomainTypes";
import { toErrorMessage } from "../../util/GuardHelper";
import { detectMediaKind, resolveMimeType } from "../../util/MediaHelper";
import { CharacterCount } from "../components/CharacterCount";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DisqualifyItemDialog } from "../components/DisqualifyItemDialog";
import { ModalDialog } from "../components/ModalDialog";
import { SortableHeader } from "../components/SortableHeader";
import { TablePaginationFooter } from "../components/TablePaginationFooter";

type SubmissionSortKey = "index" | "id" | "name" | "tag";
type SortDir = "asc" | "desc";

/**
 * Props for the Submissions management tab.
 */
export interface ManageSubmissionsTabProps {
  readonly controller: RoomController;
  readonly snapshot: RoomSnapshot;
  readonly isBusy: boolean;
  readonly isConcurrentMode: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onStatusMessage: (message: string) => void;
  readonly onActionError: (message: string) => void;
  readonly onClearFeedback: () => void;
}

/**
 * Renders the submission search, creation, editing, and deletion controls.
 */
export function ManageSubmissionsTab({
  controller,
  snapshot,
  isBusy,
  isConcurrentMode,
  onBusyChange,
  onStatusMessage,
  onActionError,
  onClearFeedback,
}: ManageSubmissionsTabProps): JSX.Element {
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [submissionSearch, setSubmissionSearch] = useState("");
  const [submissionSortKey, setSubmissionSortKey] =
    useState<SubmissionSortKey>("index");
  const [submissionSortDir, setSubmissionSortDir] = useState<SortDir>("asc");
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const addFileInputRef = useRef<HTMLInputElement | null>(null);
  const editFileInputRef = useRef<HTMLInputElement | null>(null);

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

  const [deletingItem, setDeletingItem] = useState<SubmissionItem | null>(null);
  const [disqualifyItem, setDisqualifyItem] = useState<SubmissionItem | null>(
    null,
  );
  const [disqualifyError, setDisqualifyError] = useState<string | null>(null);
  const [restoreItem, setRestoreItem] = useState<SubmissionItem | null>(null);

  const handleAddSubmission = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    onClearFeedback();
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

    onBusyChange(true);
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
      onStatusMessage(`Added submission ${trimmedId}.`);
    } catch (error: unknown) {
      setAddError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const openEditModal = (item: SubmissionItem): void => {
    onClearFeedback();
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
    onClearFeedback();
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

    onBusyChange(true);
    try {
      await controller.updateItems(updatedItems, mediaEntries);
      setEditingItem(null);
      setEditFile(null);
      onStatusMessage(`Updated submission ${editingItem.id}.`);
    } catch (error: unknown) {
      setEditError(toErrorMessage(error));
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
      onStatusMessage(`Deleted submission ${target.id}.`);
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
      onStatusMessage(`Disqualified submission ${target.id}.`);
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
      onStatusMessage(`Restored submission ${target.id}.`);
    } catch (error: unknown) {
      setRestoreItem(null);
      onActionError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleSubmissionSortToggle = (key: SubmissionSortKey): void => {
    setCurrentPage(1);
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

  const pageCount = Math.max(
    1,
    Math.ceil(sortedSubmissionRows.length / pageSize),
  );
  const safeCurrentPage = Math.min(currentPage, pageCount);
  const visibleSubmissionRows = sortedSubmissionRows.slice(
    (safeCurrentPage - 1) * pageSize,
    safeCurrentPage * pageSize,
  );

  const editingItemLocked =
    editingItem !== null &&
    snapshot.locks.some((lock) => lock.itemId === editingItem.id);

  const addHasLengthError =
    newItemId.length > MAX_ITEM_ID_LENGTH ||
    newItemName.length > MAX_ITEM_NAME_LENGTH ||
    newItemEmail.length > MAX_ITEM_EMAIL_LENGTH ||
    newItemTag.length > MAX_ITEM_TAG_LENGTH ||
    newItemUrl.length > MAX_EXTERNAL_URL_LENGTH;

  const editHasLengthError =
    editName.length > MAX_ITEM_NAME_LENGTH ||
    editEmail.length > MAX_ITEM_EMAIL_LENGTH ||
    editTag.length > MAX_ITEM_TAG_LENGTH ||
    editUrl.length > MAX_EXTERNAL_URL_LENGTH;

  const deletingReviewCount =
    deletingItem !== null
      ? snapshot.grades.filter((grade) => grade.itemId === deletingItem.id)
          .length
      : 0;

  return (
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
            setCurrentPage(1);
          }}
        />
        <button
          type="button"
          className="btn btn-xs btn-primary"
          disabled={isBusy}
          onClick={() => {
            onClearFeedback();
            setAddError(null);
            setAddDialogOpen(true);
          }}
        >
          Add
        </button>
      </div>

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
              <th scope="col">Lock</th>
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
            {visibleSubmissionRows.map(({ item, originalIndex }) => {
              const activeLock = snapshot.locks.find(
                (lock) => lock.itemId === item.id,
              );
              const isDisqualified = item.disqualified === true;
              const isGradingLocked =
                snapshot.config.rules.gradingLocked === true;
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
                  <td className="font-medium">
                    <div className="flex items-center gap-1.5">
                      <span>{item.name}</span>
                      {isDisqualified && (
                        <span
                          className="badge badge-error badge-xs"
                          title={item.disqualifiedReason}
                        >
                          Disqualified
                        </span>
                      )}
                    </div>
                  </td>
                  <td>{item.tag || "-"}</td>
                  <td className="text-xs font-mono">
                    {item.media?.fileName ??
                      (item.externalUrl.length > 0 ? "Link" : "None")}
                  </td>
                  <td className="text-xs">
                    {activeLock !== undefined ? activeLock.judgeName : "-"}
                  </td>
                  <td className="text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        className="btn btn-xs btn-outline"
                        disabled={isBusy}
                        onClick={() => {
                          openEditModal(item);
                        }}
                      >
                        Edit
                      </button>
                      {isDisqualified ? (
                        <button
                          type="button"
                          className="btn btn-xs btn-outline"
                          disabled={isBusy}
                          onClick={() => {
                            onClearFeedback();
                            setRestoreItem(item);
                          }}
                        >
                          Restore
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-xs btn-outline btn-error"
                          disabled={isBusy}
                          onClick={() => {
                            onClearFeedback();
                            setDisqualifyError(null);
                            setDisqualifyItem(item);
                          }}
                        >
                          Disqualify
                        </button>
                      )}
                      <span className="inline-block" title={deleteTitle}>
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
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <TablePaginationFooter
        totalCount={sortedSubmissionRows.length}
        currentPage={safeCurrentPage}
        pageSize={pageSize}
        itemLabel="items"
        selectId="manage-submissions-page-size"
        onPageChange={setCurrentPage}
        onPageSizeChange={(nextSize) => {
          setPageSize(nextSize);
          setCurrentPage(1);
        }}
      />

      <ModalDialog
        open={addDialogOpen}
        title="Add Submission"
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
                <CharacterCount
                  current={newItemId.length}
                  max={MAX_ITEM_ID_LENGTH}
                />
              </label>
              <input
                id="add-item-id"
                type="text"
                className={`input input-bordered input-sm w-full ${
                  newItemId.length > MAX_ITEM_ID_LENGTH ? "input-error" : ""
                }`}
                value={newItemId}
                onChange={(event) => {
                  setNewItemId(event.target.value);
                }}
                required
              />
            </div>
            <div className="form-control">
              <label className="label py-1" htmlFor="add-item-name">
                <span className="label-text text-xs">Name</span>
                <CharacterCount
                  current={newItemName.length}
                  max={MAX_ITEM_NAME_LENGTH}
                />
              </label>
              <input
                id="add-item-name"
                type="text"
                className={`input input-bordered input-sm w-full ${
                  newItemName.length > MAX_ITEM_NAME_LENGTH ? "input-error" : ""
                }`}
                value={newItemName}
                onChange={(event) => {
                  setNewItemName(event.target.value);
                }}
                required
              />
            </div>
            <div className="form-control">
              <label className="label py-1" htmlFor="add-item-email">
                <span className="label-text text-xs">Email</span>
                <CharacterCount
                  current={newItemEmail.length}
                  max={MAX_ITEM_EMAIL_LENGTH}
                />
              </label>
              <input
                id="add-item-email"
                type="email"
                className={`input input-bordered input-sm w-full ${
                  newItemEmail.length > MAX_ITEM_EMAIL_LENGTH
                    ? "input-error"
                    : ""
                }`}
                value={newItemEmail}
                onChange={(event) => {
                  setNewItemEmail(event.target.value);
                }}
              />
            </div>
            <div className="form-control">
              <label className="label py-1" htmlFor="add-item-tag">
                <span className="label-text text-xs">Tag</span>
                <CharacterCount
                  current={newItemTag.length}
                  max={MAX_ITEM_TAG_LENGTH}
                />
              </label>
              <input
                id="add-item-tag"
                type="text"
                className={`input input-bordered input-sm w-full ${
                  newItemTag.length > MAX_ITEM_TAG_LENGTH ? "input-error" : ""
                }`}
                value={newItemTag}
                onChange={(event) => {
                  setNewItemTag(event.target.value);
                }}
              />
            </div>
          </div>
          <div className="form-control">
            <label className="label py-1" htmlFor="add-item-url">
              <span className="label-text text-xs">External Link</span>
              <CharacterCount
                current={newItemUrl.length}
                max={MAX_EXTERNAL_URL_LENGTH}
              />
            </label>
            <input
              id="add-item-url"
              type="url"
              className={`input input-bordered input-sm w-full ${
                newItemUrl.length > MAX_EXTERNAL_URL_LENGTH ? "input-error" : ""
              }`}
              value={newItemUrl}
              onChange={(event) => {
                setNewItemUrl(event.target.value);
              }}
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
              className="btn btn-sm btn-outline"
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
              disabled={isBusy || addHasLengthError}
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
              <CharacterCount
                current={editName.length}
                max={MAX_ITEM_NAME_LENGTH}
              />
            </label>
            <input
              id="edit-item-name"
              type="text"
              className={`input input-bordered input-sm w-full ${
                editName.length > MAX_ITEM_NAME_LENGTH ? "input-error" : ""
              }`}
              value={editName}
              onChange={(event) => {
                setEditName(event.target.value);
              }}
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="form-control">
              <label className="label py-1" htmlFor="edit-item-email">
                <span className="label-text text-xs">Email</span>
                <CharacterCount
                  current={editEmail.length}
                  max={MAX_ITEM_EMAIL_LENGTH}
                />
              </label>
              <input
                id="edit-item-email"
                type="email"
                className={`input input-bordered input-sm w-full ${
                  editEmail.length > MAX_ITEM_EMAIL_LENGTH ? "input-error" : ""
                }`}
                value={editEmail}
                onChange={(event) => {
                  setEditEmail(event.target.value);
                }}
              />
            </div>
            <div className="form-control">
              <label className="label py-1" htmlFor="edit-item-tag">
                <span className="label-text text-xs">Tag</span>
                <CharacterCount
                  current={editTag.length}
                  max={MAX_ITEM_TAG_LENGTH}
                />
              </label>
              <input
                id="edit-item-tag"
                type="text"
                className={`input input-bordered input-sm w-full ${
                  editTag.length > MAX_ITEM_TAG_LENGTH ? "input-error" : ""
                }`}
                value={editTag}
                onChange={(event) => {
                  setEditTag(event.target.value);
                }}
              />
            </div>
          </div>
          <div className="form-control">
            <label className="label py-1" htmlFor="edit-item-url">
              <span className="label-text text-xs">External Link</span>
              <CharacterCount
                current={editUrl.length}
                max={MAX_EXTERNAL_URL_LENGTH}
              />
            </label>
            <input
              id="edit-item-url"
              type="url"
              className={`input input-bordered input-sm w-full ${
                editUrl.length > MAX_EXTERNAL_URL_LENGTH ? "input-error" : ""
              }`}
              value={editUrl}
              onChange={(event) => {
                setEditUrl(event.target.value);
              }}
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
              className="btn btn-sm btn-outline"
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
              disabled={isBusy || editHasLengthError}
            >
              {isBusy ? "Saving..." : "Save"}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        open={deletingItem !== null}
        title="Delete Submission"
        message={
          deletingItem !== null
            ? `Permanently delete submission "${deletingItem.name}" (${deletingItem.id}) and ${String(deletingReviewCount)} existing ${deletingReviewCount === 1 ? "review" : "reviews"}?`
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
    </div>
  );
}
