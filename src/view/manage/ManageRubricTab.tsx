import { useState, type JSX, type SyntheticEvent } from "react";
import {
  MAX_CRITERION_CATEGORY_LENGTH,
  MAX_CRITERION_NAME_LENGTH,
  MAX_CRITERION_TEXT_LENGTH,
} from "../../config/AppLimits";
import type { RoomController } from "../../controller/RoomController";
import { detectCriterionBoundsChanges } from "../../controller/ScoringEngine";
import type {
  Criterion,
  RoomSnapshot,
  Rubric,
  RubricRescaleMode,
} from "../../model/DomainTypes";
import { toErrorMessage } from "../../util/GuardHelper";
import { CharacterCount } from "../components/CharacterCount";
import { ModalDialog } from "../components/ModalDialog";
import { TablePaginationFooter } from "../components/TablePaginationFooter";

interface CriterionDraft {
  readonly id: string;
  readonly category: string;
  readonly name: string;
  readonly description: string;
  readonly notes: string;
  readonly maxScore: number;
  readonly minScore: number | null;
}

interface CriterionModalState {
  readonly mode: "add" | "edit";
  readonly id: string;
  readonly category: string;
  readonly name: string;
  readonly description: string;
  readonly notes: string;
  readonly minText: string;
  readonly maxText: string;
}

/**
 * Props for the Rubric management tab.
 */
export interface ManageRubricTabProps {
  readonly controller: RoomController;
  readonly snapshot: RoomSnapshot;
  readonly isBusy: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onStatusMessage: (message: string) => void;
  readonly onActionError: (message: string) => void;
  readonly onClearFeedback: () => void;
}

const LOCKED_TOOLTIP = "Lock grading to edit the rubric.";

/**
 * Renders full rubric CRUD controls in a table and modal layout gated by Lock Grading.
 *
 * @param props controller, synchronized snapshot, busy state, and feedback callbacks
 * @returns rubric management tab component
 */
export function ManageRubricTab({
  controller,
  snapshot,
  isBusy,
  onBusyChange,
  onStatusMessage,
  onActionError,
  onClearFeedback,
}: ManageRubricTabProps): JSX.Element {
  const [criteriaDrafts, setCriteriaDrafts] = useState<CriterionDraft[]>(() =>
    toCriterionDrafts(snapshot.config.rubric.criteria),
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [pageSize, setPageSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [isDirty, setIsDirty] = useState(false);
  const [syncedRubric, setSyncedRubric] = useState(snapshot.config.rubric);
  const [modalState, setModalState] = useState<CriterionModalState | null>(
    null,
  );
  const [modalError, setModalError] = useState<string | null>(null);
  const [pendingRubricSave, setPendingRubricSave] = useState<Rubric | null>(
    null,
  );
  const [changedCriteriaNames, setChangedCriteriaNames] = useState<string[]>(
    [],
  );
  const [rescaleMode, setRescaleMode] = useState<RubricRescaleMode>("scale");

  const isGradingLocked = snapshot.config.rules.gradingLocked === true;
  const controlsDisabled = isBusy || !isGradingLocked;
  const lockTitle = !isGradingLocked ? LOCKED_TOOLTIP : undefined;

  if (snapshot.config.rubric !== syncedRubric) {
    setSyncedRubric(snapshot.config.rubric);
    if (!isDirty) {
      setCriteriaDrafts(toCriterionDrafts(snapshot.config.rubric.criteria));
    }
  }

  const openAddModal = (): void => {
    onClearFeedback();
    setModalError(null);
    setModalState({
      mode: "add",
      id: `criterion-${String(Date.now())}-${String(criteriaDrafts.length + 1)}`,
      category: "General",
      name: "",
      description: "",
      notes: "",
      minText: "0",
      maxText: "10",
    });
  };

  const openEditModal = (criterion: CriterionDraft): void => {
    onClearFeedback();
    setModalError(null);
    setModalState({
      mode: "edit",
      id: criterion.id,
      category: criterion.category,
      name: criterion.name,
      description: criterion.description,
      notes: criterion.notes,
      minText: criterion.minScore === null ? "?" : String(criterion.minScore),
      maxText: String(criterion.maxScore),
    });
  };

  const handleModalSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (modalState === null) {
      return;
    }
    setModalError(null);

    const trimmedName = modalState.name.trim();
    if (trimmedName.length === 0) {
      setModalError("Criterion name is required.");
      return;
    }

    const parsedMin = parseMinInput(modalState.minText);
    if (parsedMin.kind === "invalid") {
      setModalError("Minimum score must be a valid number or ?.");
      return;
    }

    const parsedMax = parseNumericInput(modalState.maxText);
    if (parsedMax === null) {
      setModalError("Maximum score must be a valid number.");
      return;
    }

    if (parsedMin.value !== null && parsedMin.value > parsedMax) {
      setModalError("Minimum score cannot exceed maximum score.");
      return;
    }

    const nextDraft: CriterionDraft = {
      id: modalState.id,
      category: modalState.category.trim(),
      name: trimmedName,
      description: modalState.description.trim(),
      notes: modalState.notes.trim(),
      minScore: parsedMin.value,
      maxScore: parsedMax,
    };

    if (modalState.mode === "add") {
      setCriteriaDrafts((prev) => [...prev, nextDraft]);
    } else {
      setCriteriaDrafts((prev) =>
        prev.map((entry) => (entry.id === nextDraft.id ? nextDraft : entry)),
      );
    }
    setIsDirty(true);
    setModalState(null);
  };

  const handleRemoveCriterion = (criterionId: string): void => {
    if (criteriaDrafts.length <= 1) {
      return;
    }
    setIsDirty(true);
    setCriteriaDrafts((prev) =>
      prev.filter((entry) => entry.id !== criterionId),
    );
  };

  const handleMoveCriterion = (index: number, direction: -1 | 1): void => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= criteriaDrafts.length) {
      return;
    }
    setIsDirty(true);
    setCriteriaDrafts((prev) => {
      const next = [...prev];
      const current = next[index];
      const target = next[targetIndex];
      if (current === undefined || target === undefined) {
        return prev;
      }
      next[index] = target;
      next[targetIndex] = current;
      return next;
    });
  };

  const handleDiscard = (): void => {
    onClearFeedback();
    setCriteriaDrafts(toCriterionDrafts(snapshot.config.rubric.criteria));
    setIsDirty(false);
  };

  const commitRubricUpdate = async (
    nextRubric: Rubric,
    mode?: RubricRescaleMode,
  ): Promise<void> => {
    onBusyChange(true);
    try {
      await controller.updateRubric(nextRubric, mode);
      setIsDirty(false);
      setPendingRubricSave(null);
      setChangedCriteriaNames([]);
      onStatusMessage("Rubric updated.");
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleSaveRubric = async (): Promise<void> => {
    if (!isGradingLocked || criteriaDrafts.length === 0) {
      return;
    }
    onClearFeedback();

    const nextRubric: Rubric = {
      id: snapshot.config.rubric.id,
      criteria: criteriaDrafts.map((entry) => ({
        id: entry.id,
        category: entry.category.trim(),
        name: entry.name.trim(),
        description: entry.description.trim(),
        notes: entry.notes.trim(),
        maxScore: entry.maxScore,
        minScore: entry.minScore,
      })),
    };

    const changedBounds = detectCriterionBoundsChanges(
      snapshot.config.rubric,
      nextRubric,
      snapshot.grades,
    );
    if (changedBounds.length > 0) {
      setRescaleMode("scale");
      setChangedCriteriaNames(changedBounds.map((entry) => entry.name));
      setPendingRubricSave(nextRubric);
      return;
    }

    await commitRubricUpdate(nextRubric);
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSearchActive = normalizedQuery.length > 0;
  const filteredRows = criteriaDrafts
    .map((criterion, index) => ({ criterion, index, originalIndex: index + 1 }))
    .filter(
      ({ criterion }) =>
        !isSearchActive ||
        criterion.name.toLowerCase().includes(normalizedQuery) ||
        criterion.category.toLowerCase().includes(normalizedQuery) ||
        criterion.description.toLowerCase().includes(normalizedQuery) ||
        criterion.notes.toLowerCase().includes(normalizedQuery),
    );

  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, pageCount);
  const visibleRows = filteredRows.slice(
    (safeCurrentPage - 1) * pageSize,
    safeCurrentPage * pageSize,
  );

  const modalParsedMin =
    modalState !== null
      ? parseMinInput(modalState.minText)
      : { kind: "valid" as const, value: 0 };
  const modalParsedMax =
    modalState !== null ? parseNumericInput(modalState.maxText) : 10;
  const modalBoundsInverted =
    modalParsedMin.kind === "valid" &&
    modalParsedMin.value !== null &&
    modalParsedMax !== null &&
    modalParsedMin.value > modalParsedMax;
  const modalHasErrors =
    modalState !== null &&
    (modalState.name.length > MAX_CRITERION_NAME_LENGTH ||
      modalState.category.length > MAX_CRITERION_CATEGORY_LENGTH ||
      modalState.description.length > MAX_CRITERION_TEXT_LENGTH ||
      modalState.notes.length > MAX_CRITERION_TEXT_LENGTH ||
      modalParsedMin.kind === "invalid" ||
      modalParsedMax === null ||
      modalBoundsInverted);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <input
          type="search"
          placeholder="Search..."
          aria-label="Search criteria"
          className="input input-bordered input-xs w-56"
          value={searchQuery}
          onChange={(event) => {
            setSearchQuery(event.target.value);
            setCurrentPage(1);
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-block" title={lockTitle}>
            <button
              type="button"
              className="btn btn-xs btn-outline"
              disabled={controlsDisabled || !isDirty}
              title={lockTitle}
              onClick={handleDiscard}
            >
              Discard
            </button>
          </span>
          <span className="inline-block" title={lockTitle}>
            <button
              type="button"
              className={`btn btn-xs ${isDirty ? "btn-primary" : "btn-outline"}`}
              disabled={controlsDisabled || !isDirty}
              title={lockTitle}
              onClick={() => {
                void handleSaveRubric();
              }}
            >
              {isBusy ? "Saving..." : "Save"}
            </button>
          </span>
          <span className="inline-block" title={lockTitle}>
            <button
              type="button"
              className="btn btn-xs btn-primary"
              disabled={controlsDisabled}
              title={lockTitle}
              onClick={openAddModal}
            >
              Add
            </button>
          </span>
        </div>
      </div>

      <div className="overflow-x-auto bg-base-100 rounded-xl border border-base-300">
        <table className="table table-sm w-full">
          <thead className="bg-base-200 text-xs uppercase tracking-wider">
            <tr>
              <th scope="col" className="w-12">
                #
              </th>
              <th scope="col">Category</th>
              <th scope="col">Name</th>
              <th scope="col">Range</th>
              <th scope="col">Details</th>
              <th scope="col" className="text-right">
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center text-xs opacity-60 py-6">
                  No criteria match the current search.
                </td>
              </tr>
            )}
            {visibleRows.map(({ criterion, index, originalIndex }) => {
              const detailsPreview = formatCriterionDetails(criterion);
              const rangeLabel = `${criterion.minScore === null ? "?" : String(criterion.minScore)} to ${String(criterion.maxScore)}`;
              return (
                <tr key={criterion.id} className="hover:bg-base-200/60">
                  <td className="font-mono text-xs opacity-70 tabular-nums">
                    {originalIndex}
                  </td>
                  <td className="text-xs">{criterion.category || "-"}</td>
                  <td className="font-medium">{criterion.name}</td>
                  <td className="font-mono text-xs tabular-nums whitespace-nowrap">
                    {rangeLabel}
                  </td>
                  <td
                    className="text-xs opacity-75 max-w-xs truncate"
                    title={detailsPreview ?? undefined}
                  >
                    {detailsPreview ?? "-"}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block"
                        title={
                          lockTitle ??
                          (isSearchActive
                            ? "Clear search to reorder criteria."
                            : undefined)
                        }
                      >
                        <button
                          type="button"
                          className="btn btn-xs btn-outline"
                          aria-label={`Move ${criterion.name} up`}
                          disabled={
                            controlsDisabled || isSearchActive || index === 0
                          }
                          title={
                            lockTitle ??
                            (isSearchActive
                              ? "Clear search to reorder criteria."
                              : undefined)
                          }
                          onClick={() => {
                            handleMoveCriterion(index, -1);
                          }}
                        >
                          ↑
                        </button>
                      </span>
                      <span
                        className="inline-block"
                        title={
                          lockTitle ??
                          (isSearchActive
                            ? "Clear search to reorder criteria."
                            : undefined)
                        }
                      >
                        <button
                          type="button"
                          className="btn btn-xs btn-outline"
                          aria-label={`Move ${criterion.name} down`}
                          disabled={
                            controlsDisabled ||
                            isSearchActive ||
                            index === criteriaDrafts.length - 1
                          }
                          title={
                            lockTitle ??
                            (isSearchActive
                              ? "Clear search to reorder criteria."
                              : undefined)
                          }
                          onClick={() => {
                            handleMoveCriterion(index, 1);
                          }}
                        >
                          ↓
                        </button>
                      </span>
                      <span className="inline-block" title={lockTitle}>
                        <button
                          type="button"
                          className="btn btn-xs btn-outline"
                          disabled={controlsDisabled}
                          title={lockTitle}
                          onClick={() => {
                            openEditModal(criterion);
                          }}
                        >
                          Edit
                        </button>
                      </span>
                      <span
                        className="inline-block"
                        title={
                          !isGradingLocked
                            ? LOCKED_TOOLTIP
                            : criteriaDrafts.length <= 1
                              ? "A rubric must keep at least one criterion."
                              : undefined
                        }
                      >
                        <button
                          type="button"
                          className="btn btn-xs btn-outline btn-error"
                          disabled={
                            controlsDisabled || criteriaDrafts.length <= 1
                          }
                          title={
                            !isGradingLocked
                              ? LOCKED_TOOLTIP
                              : criteriaDrafts.length <= 1
                                ? "A rubric must keep at least one criterion."
                                : undefined
                          }
                          onClick={() => {
                            handleRemoveCriterion(criterion.id);
                          }}
                        >
                          Remove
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
        totalCount={filteredRows.length}
        currentPage={safeCurrentPage}
        pageSize={pageSize}
        itemLabel="criteria"
        selectId="manage-rubric-page-size"
        onPageChange={setCurrentPage}
        onPageSizeChange={(nextSize) => {
          setPageSize(nextSize);
          setCurrentPage(1);
        }}
      />

      <ModalDialog
        open={modalState !== null}
        title={modalState?.mode === "edit" ? "Edit Criterion" : "Add Criterion"}
        onClose={() => {
          setModalState(null);
          setModalError(null);
        }}
      >
        {modalState !== null && (
          <form onSubmit={handleModalSubmit} className="space-y-3">
            {modalError !== null && (
              <div role="alert" className="alert alert-error text-xs">
                <span>{modalError}</span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="form-control">
                <label className="label py-1" htmlFor="criterion-modal-name">
                  <span className="label-text text-xs">
                    Name{" "}
                    <span className="text-error" aria-hidden="true">
                      *
                    </span>
                  </span>
                  <CharacterCount
                    current={modalState.name.length}
                    max={MAX_CRITERION_NAME_LENGTH}
                  />
                </label>
                <input
                  id="criterion-modal-name"
                  type="text"
                  className={`input input-bordered input-sm w-full ${
                    modalState.name.length > MAX_CRITERION_NAME_LENGTH
                      ? "input-error"
                      : ""
                  }`}
                  value={modalState.name}
                  onChange={(event) => {
                    setModalState((prev) =>
                      prev !== null
                        ? { ...prev, name: event.target.value }
                        : null,
                    );
                  }}
                  required
                />
              </div>
              <div className="form-control">
                <label
                  className="label py-1"
                  htmlFor="criterion-modal-category"
                >
                  <span className="label-text text-xs">Category</span>
                  <CharacterCount
                    current={modalState.category.length}
                    max={MAX_CRITERION_CATEGORY_LENGTH}
                  />
                </label>
                <input
                  id="criterion-modal-category"
                  type="text"
                  className={`input input-bordered input-sm w-full ${
                    modalState.category.length > MAX_CRITERION_CATEGORY_LENGTH
                      ? "input-error"
                      : ""
                  }`}
                  value={modalState.category}
                  onChange={(event) => {
                    setModalState((prev) =>
                      prev !== null
                        ? { ...prev, category: event.target.value }
                        : null,
                    );
                  }}
                />
              </div>
              <div className="form-control">
                <label className="label py-1" htmlFor="criterion-modal-min">
                  <span className="label-text text-xs">Min</span>
                </label>
                <input
                  id="criterion-modal-min"
                  type="text"
                  inputMode="decimal"
                  className={`input input-bordered input-sm font-mono text-right w-full ${
                    modalParsedMin.kind === "invalid" || modalBoundsInverted
                      ? "input-error"
                      : ""
                  }`}
                  value={modalState.minText}
                  onChange={(event) => {
                    const raw = event.target.value.trim();
                    if (
                      raw !== "" &&
                      raw !== "?" &&
                      raw !== "-" &&
                      raw !== "." &&
                      raw !== "-." &&
                      !/^-?\d*\.?\d*$/.test(raw)
                    ) {
                      return;
                    }
                    setModalState((prev) =>
                      prev !== null ? { ...prev, minText: raw } : null,
                    );
                  }}
                />
              </div>
              <div className="form-control">
                <label className="label py-1" htmlFor="criterion-modal-max">
                  <span className="label-text text-xs">Max</span>
                </label>
                <input
                  id="criterion-modal-max"
                  type="text"
                  inputMode="decimal"
                  className={`input input-bordered input-sm font-mono text-right w-full ${
                    modalParsedMax === null || modalBoundsInverted
                      ? "input-error"
                      : ""
                  }`}
                  value={modalState.maxText}
                  onChange={(event) => {
                    const raw = event.target.value.trim();
                    if (
                      raw !== "" &&
                      raw !== "-" &&
                      raw !== "." &&
                      raw !== "-." &&
                      !/^-?\d*\.?\d*$/.test(raw)
                    ) {
                      return;
                    }
                    setModalState((prev) =>
                      prev !== null ? { ...prev, maxText: raw } : null,
                    );
                  }}
                />
              </div>
            </div>
            <div className="form-control">
              <label
                className="label py-1"
                htmlFor="criterion-modal-description"
              >
                <span className="label-text text-xs">Description</span>
                <CharacterCount
                  current={modalState.description.length}
                  max={MAX_CRITERION_TEXT_LENGTH}
                />
              </label>
              <textarea
                id="criterion-modal-description"
                rows={2}
                className={`textarea textarea-bordered text-xs w-full resize-y ${
                  modalState.description.length > MAX_CRITERION_TEXT_LENGTH
                    ? "textarea-error"
                    : ""
                }`}
                value={modalState.description}
                onChange={(event) => {
                  setModalState((prev) =>
                    prev !== null
                      ? { ...prev, description: event.target.value }
                      : null,
                  );
                }}
              />
            </div>
            <div className="form-control">
              <label className="label py-1" htmlFor="criterion-modal-notes">
                <span className="label-text text-xs">Notes</span>
                <CharacterCount
                  current={modalState.notes.length}
                  max={MAX_CRITERION_TEXT_LENGTH}
                />
              </label>
              <textarea
                id="criterion-modal-notes"
                rows={2}
                className={`textarea textarea-bordered text-xs w-full resize-y ${
                  modalState.notes.length > MAX_CRITERION_TEXT_LENGTH
                    ? "textarea-error"
                    : ""
                }`}
                value={modalState.notes}
                onChange={(event) => {
                  setModalState((prev) =>
                    prev !== null
                      ? { ...prev, notes: event.target.value }
                      : null,
                  );
                }}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  setModalState(null);
                  setModalError(null);
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-sm btn-primary"
                disabled={modalHasErrors}
              >
                {modalState.mode === "edit" ? "Update" : "Add"}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      <ModalDialog
        open={pendingRubricSave !== null}
        title="Adjust Existing Scores"
        subtitle={`Score bounds changed for: ${changedCriteriaNames.join(", ")}`}
        onClose={() => {
          if (!isBusy) {
            setPendingRubricSave(null);
          }
        }}
      >
        <div className="space-y-3">
          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-base-300 cursor-pointer hover:bg-base-200/50">
            <input
              type="radio"
              name="rubric-rescale-mode"
              className="radio radio-primary radio-sm mt-0.5"
              checked={rescaleMode === "scale"}
              onChange={() => {
                setRescaleMode("scale");
              }}
            />
            <div>
              <div className="text-sm font-semibold">Scale proportionally</div>
              <div className="text-xs opacity-75">
                Map existing scores proportionally into the updated minimum and
                maximum bounds.
              </div>
            </div>
          </label>
          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-base-300 cursor-pointer hover:bg-base-200/50">
            <input
              type="radio"
              name="rubric-rescale-mode"
              className="radio radio-primary radio-sm mt-0.5"
              checked={rescaleMode === "clamp"}
              onChange={() => {
                setRescaleMode("clamp");
              }}
            />
            <div>
              <div className="text-sm font-semibold">Clamp to new bounds</div>
              <div className="text-xs opacity-75">
                Keep existing scores unchanged unless they fall outside the
                updated bounds.
              </div>
            </div>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={isBusy}
              onClick={() => {
                setPendingRubricSave(null);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={isBusy}
              onClick={() => {
                if (pendingRubricSave !== null) {
                  void commitRubricUpdate(pendingRubricSave, rescaleMode);
                }
              }}
            >
              {isBusy ? "Saving..." : "Apply"}
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}

function toCriterionDrafts(criteria: readonly Criterion[]): CriterionDraft[] {
  return criteria.map((criterion) => ({
    id: criterion.id,
    category: criterion.category,
    name: criterion.name,
    description: criterion.description,
    notes: criterion.notes,
    maxScore: criterion.maxScore,
    minScore: criterion.minScore,
  }));
}

function parseMinInput(
  raw: string,
): { kind: "valid"; value: number | null } | { kind: "invalid" } {
  const trimmed = raw.trim();
  if (trimmed === "?") {
    return { kind: "valid", value: null };
  }
  const parsed = parseNumericInput(trimmed);
  if (parsed === null) {
    return { kind: "invalid" };
  }
  return { kind: "valid", value: parsed };
}

function parseNumericInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (
    trimmed === "" ||
    trimmed === "-" ||
    trimmed === "." ||
    trimmed === "-."
  ) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatCriterionDetails(criterion: CriterionDraft): string | null {
  const parts = [criterion.description.trim(), criterion.notes.trim()].filter(
    (entry) => entry.length > 0,
  );
  return parts.length > 0 ? parts.join(" · ") : null;
}
