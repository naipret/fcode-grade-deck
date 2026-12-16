import { useState, type JSX, type SyntheticEvent } from "react";
import {
  MAX_CRITERION_CATEGORY_LENGTH,
  MAX_CRITERION_NAME_LENGTH,
  MAX_CRITERION_TEXT_LENGTH,
  MAX_ROOM_TITLE_LENGTH,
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

interface CriterionDraft {
  readonly id: string;
  readonly category: string;
  readonly name: string;
  readonly description: string;
  readonly notes: string;
  readonly maxScore: number;
  readonly minScore: number | null;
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
 * Renders full rubric CRUD controls gated by Lock Grading with proportional rescale or clamp confirmation.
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
  const [rubricName, setRubricName] = useState(snapshot.config.rubric.name);
  const [rubricDescription, setRubricDescription] = useState(
    snapshot.config.rubric.description,
  );
  const [criteriaDrafts, setCriteriaDrafts] = useState<CriterionDraft[]>(() =>
    toCriterionDrafts(snapshot.config.rubric.criteria),
  );
  const [minScoreDrafts, setMinScoreDrafts] = useState<Record<string, string>>(
    {},
  );
  const [maxScoreDrafts, setMaxScoreDrafts] = useState<Record<string, string>>(
    {},
  );
  const [isDirty, setIsDirty] = useState(false);
  const [syncedRubric, setSyncedRubric] = useState(snapshot.config.rubric);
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
      setRubricName(snapshot.config.rubric.name);
      setRubricDescription(snapshot.config.rubric.description);
      setCriteriaDrafts(toCriterionDrafts(snapshot.config.rubric.criteria));
      setMinScoreDrafts({});
      setMaxScoreDrafts({});
    }
  }

  const updateCriterion = (
    criterionId: string,
    patch: Partial<CriterionDraft>,
  ): void => {
    setIsDirty(true);
    setCriteriaDrafts((prev) =>
      prev.map((entry) =>
        entry.id === criterionId ? { ...entry, ...patch } : entry,
      ),
    );
  };

  const handleAddCriterion = (): void => {
    setIsDirty(true);
    setCriteriaDrafts((prev) => [
      ...prev,
      {
        id: `criterion-${String(Date.now())}-${String(prev.length + 1)}`,
        category: "General",
        name: `Criterion ${String(prev.length + 1)}`,
        description: "",
        notes: "",
        maxScore: 10,
        minScore: 0,
      },
    ]);
  };

  const handleRemoveCriterion = (criterionId: string): void => {
    if (criteriaDrafts.length <= 1) {
      return;
    }
    setIsDirty(true);
    setCriteriaDrafts((prev) =>
      prev.filter((entry) => entry.id !== criterionId),
    );
    setMinScoreDrafts((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(([key]) => key !== criterionId),
      ),
    );
    setMaxScoreDrafts((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(([key]) => key !== criterionId),
      ),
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
    setRubricName(snapshot.config.rubric.name);
    setRubricDescription(snapshot.config.rubric.description);
    setCriteriaDrafts(toCriterionDrafts(snapshot.config.rubric.criteria));
    setMinScoreDrafts({});
    setMaxScoreDrafts({});
    setIsDirty(false);
  };

  const hasValidationErrors =
    criteriaDrafts.length === 0 ||
    rubricName.length > MAX_ROOM_TITLE_LENGTH ||
    rubricDescription.length > MAX_CRITERION_TEXT_LENGTH ||
    criteriaDrafts.some((entry) => {
      const minDraft = minScoreDrafts[entry.id];
      const maxDraft = maxScoreDrafts[entry.id];
      const invalidDraft =
        (minDraft !== undefined &&
          (minDraft === "-" ||
            minDraft === "." ||
            minDraft === "-." ||
            minDraft === "")) ||
        (maxDraft !== undefined &&
          (maxDraft === "-" ||
            maxDraft === "." ||
            maxDraft === "-." ||
            maxDraft === ""));
      const invertedBounds =
        entry.minScore !== null && entry.minScore > entry.maxScore;
      return (
        entry.name.length > MAX_CRITERION_NAME_LENGTH ||
        entry.category.length > MAX_CRITERION_CATEGORY_LENGTH ||
        entry.description.length > MAX_CRITERION_TEXT_LENGTH ||
        entry.notes.length > MAX_CRITERION_TEXT_LENGTH ||
        invalidDraft ||
        invertedBounds
      );
    });

  const commitRubricUpdate = async (
    nextRubric: Rubric,
    mode?: RubricRescaleMode,
  ): Promise<void> => {
    onBusyChange(true);
    try {
      await controller.updateRubric(nextRubric, mode);
      setIsDirty(false);
      setMinScoreDrafts({});
      setMaxScoreDrafts({});
      setPendingRubricSave(null);
      setChangedCriteriaNames([]);
      onStatusMessage("Rubric updated.");
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  const handleSaveRubric = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (!isGradingLocked || hasValidationErrors) {
      return;
    }
    onClearFeedback();

    const trimmedRubricName = rubricName.trim();
    if (trimmedRubricName.length === 0) {
      onActionError("Rubric name is required.");
      return;
    }

    for (const criterion of criteriaDrafts) {
      if (criterion.name.trim().length === 0) {
        onActionError(`Criterion name is required for ${criterion.id}.`);
        return;
      }
    }

    const nextRubric: Rubric = {
      id: snapshot.config.rubric.id,
      name: trimmedRubricName,
      description: rubricDescription.trim(),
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

  return (
    <>
      <form
        onSubmit={(event) => void handleSaveRubric(event)}
        className="space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="form-control">
            <label className="label py-1" htmlFor="manage-rubric-name">
              <span className="label-text text-xs font-medium">
                Rubric Name
              </span>
              <CharacterCount
                current={rubricName.length}
                max={MAX_ROOM_TITLE_LENGTH}
              />
            </label>
            <input
              id="manage-rubric-name"
              type="text"
              className={`input input-bordered input-sm w-full ${
                rubricName.length > MAX_ROOM_TITLE_LENGTH ? "input-error" : ""
              }`}
              value={rubricName}
              disabled={controlsDisabled}
              title={lockTitle}
              onChange={(event) => {
                setRubricName(event.target.value);
                setIsDirty(true);
              }}
              required
            />
          </div>
          <div className="form-control">
            <label className="label py-1" htmlFor="manage-rubric-description">
              <span className="label-text text-xs font-medium">
                Rubric Description
              </span>
              <CharacterCount
                current={rubricDescription.length}
                max={MAX_CRITERION_TEXT_LENGTH}
              />
            </label>
            <input
              id="manage-rubric-description"
              type="text"
              className={`input input-bordered input-sm w-full ${
                rubricDescription.length > MAX_CRITERION_TEXT_LENGTH
                  ? "input-error"
                  : ""
              }`}
              value={rubricDescription}
              disabled={controlsDisabled}
              title={lockTitle}
              onChange={(event) => {
                setRubricDescription(event.target.value);
                setIsDirty(true);
              }}
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-base-300 pt-3">
          <span className="text-sm font-semibold">
            Criteria ({criteriaDrafts.length})
          </span>
          <button
            type="button"
            className="btn btn-xs btn-primary"
            disabled={controlsDisabled}
            title={lockTitle}
            onClick={handleAddCriterion}
          >
            Add
          </button>
        </div>

        <div className="space-y-3">
          {criteriaDrafts.map((criterion, index) => {
            const minDraft = minScoreDrafts[criterion.id];
            const minDisplay =
              minDraft ??
              (criterion.minScore === null ? "?" : String(criterion.minScore));
            const maxDraft = maxScoreDrafts[criterion.id];
            const maxDisplay = maxDraft ?? String(criterion.maxScore);
            const minInvalid =
              (minDraft !== undefined &&
                (minDraft === "-" ||
                  minDraft === "." ||
                  minDraft === "-." ||
                  minDraft === "")) ||
              (criterion.minScore !== null &&
                criterion.minScore > criterion.maxScore);
            const maxInvalid =
              (maxDraft !== undefined &&
                (maxDraft === "-" ||
                  maxDraft === "." ||
                  maxDraft === "-." ||
                  maxDraft === "")) ||
              (criterion.minScore !== null &&
                criterion.minScore > criterion.maxScore);
            return (
              <div
                key={criterion.id}
                className="rounded-lg border border-base-300 bg-base-200/30 p-3 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-base-300 pb-2">
                  <span className="text-xs font-mono font-semibold">
                    {index + 1}. {criterion.id}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="flex items-center gap-1">
                      <span className="text-xs opacity-70">Min</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Minimum score for ${criterion.id}`}
                        className={`input input-bordered input-xs w-16 font-mono text-right ${
                          minInvalid ? "input-error" : ""
                        }`}
                        value={minDisplay}
                        disabled={controlsDisabled}
                        title={lockTitle}
                        onChange={(event) => {
                          const raw = event.target.value.trim();
                          if (raw === "?") {
                            setMinScoreDrafts((prev) =>
                              Object.fromEntries(
                                Object.entries(prev).filter(
                                  ([key]) => key !== criterion.id,
                                ),
                              ),
                            );
                            updateCriterion(criterion.id, { minScore: null });
                            return;
                          }
                          if (
                            raw !== "" &&
                            raw !== "-" &&
                            raw !== "." &&
                            raw !== "-." &&
                            !/^-?\d*\.?\d*$/.test(raw)
                          ) {
                            return;
                          }
                          setIsDirty(true);
                          setMinScoreDrafts((prev) => ({
                            ...prev,
                            [criterion.id]: raw,
                          }));
                          if (
                            raw !== "" &&
                            raw !== "-" &&
                            raw !== "." &&
                            raw !== "-."
                          ) {
                            const parsed = Number(raw);
                            if (Number.isFinite(parsed)) {
                              updateCriterion(criterion.id, {
                                minScore: parsed,
                              });
                            }
                          }
                        }}
                        onBlur={() => {
                          setMinScoreDrafts((prev) => {
                            const currentDraft = prev[criterion.id];
                            if (
                              currentDraft !== undefined &&
                              (currentDraft === "-" ||
                                currentDraft === "." ||
                                currentDraft === "-." ||
                                currentDraft === "")
                            ) {
                              return prev;
                            }
                            return Object.fromEntries(
                              Object.entries(prev).filter(
                                ([key]) => key !== criterion.id,
                              ),
                            );
                          });
                        }}
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-xs opacity-70">Max</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Maximum score for ${criterion.id}`}
                        className={`input input-bordered input-xs w-16 font-mono text-right ${
                          maxInvalid ? "input-error" : ""
                        }`}
                        value={maxDisplay}
                        disabled={controlsDisabled}
                        title={lockTitle}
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
                          setIsDirty(true);
                          setMaxScoreDrafts((prev) => ({
                            ...prev,
                            [criterion.id]: raw,
                          }));
                          if (
                            raw !== "" &&
                            raw !== "-" &&
                            raw !== "." &&
                            raw !== "-."
                          ) {
                            const parsed = Number(raw);
                            if (Number.isFinite(parsed)) {
                              updateCriterion(criterion.id, {
                                maxScore: parsed,
                              });
                            }
                          }
                        }}
                        onBlur={() => {
                          setMaxScoreDrafts((prev) => {
                            const currentDraft = prev[criterion.id];
                            if (
                              currentDraft !== undefined &&
                              (currentDraft === "-" ||
                                currentDraft === "." ||
                                currentDraft === "-." ||
                                currentDraft === "")
                            ) {
                              return prev;
                            }
                            return Object.fromEntries(
                              Object.entries(prev).filter(
                                ([key]) => key !== criterion.id,
                              ),
                            );
                          });
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-xs btn-outline"
                      aria-label={`Move ${criterion.name} up`}
                      disabled={controlsDisabled || index === 0}
                      title={lockTitle}
                      onClick={() => {
                        handleMoveCriterion(index, -1);
                      }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-outline"
                      aria-label={`Move ${criterion.name} down`}
                      disabled={
                        controlsDisabled || index === criteriaDrafts.length - 1
                      }
                      title={lockTitle}
                      onClick={() => {
                        handleMoveCriterion(index, 1);
                      }}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs btn-outline btn-error"
                      disabled={controlsDisabled || criteriaDrafts.length <= 1}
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
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="form-control">
                    <label
                      className="label py-1"
                      htmlFor={`manage-criterion-name-${criterion.id}`}
                    >
                      <span className="label-text text-xs">Name</span>
                      <CharacterCount
                        current={criterion.name.length}
                        max={MAX_CRITERION_NAME_LENGTH}
                      />
                    </label>
                    <input
                      id={`manage-criterion-name-${criterion.id}`}
                      type="text"
                      className={`input input-bordered input-sm w-full ${
                        criterion.name.length > MAX_CRITERION_NAME_LENGTH
                          ? "input-error"
                          : ""
                      }`}
                      value={criterion.name}
                      disabled={controlsDisabled}
                      title={lockTitle}
                      onChange={(event) => {
                        updateCriterion(criterion.id, {
                          name: event.target.value,
                        });
                      }}
                      required
                    />
                  </div>
                  <div className="form-control">
                    <label
                      className="label py-1"
                      htmlFor={`manage-criterion-category-${criterion.id}`}
                    >
                      <span className="label-text text-xs">Category</span>
                      <CharacterCount
                        current={criterion.category.length}
                        max={MAX_CRITERION_CATEGORY_LENGTH}
                      />
                    </label>
                    <input
                      id={`manage-criterion-category-${criterion.id}`}
                      type="text"
                      className={`input input-bordered input-sm w-full ${
                        criterion.category.length >
                        MAX_CRITERION_CATEGORY_LENGTH
                          ? "input-error"
                          : ""
                      }`}
                      value={criterion.category}
                      disabled={controlsDisabled}
                      title={lockTitle}
                      onChange={(event) => {
                        updateCriterion(criterion.id, {
                          category: event.target.value,
                        });
                      }}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="form-control">
                    <label
                      className="label py-1"
                      htmlFor={`manage-criterion-desc-${criterion.id}`}
                    >
                      <span className="label-text text-xs">Description</span>
                      <CharacterCount
                        current={criterion.description.length}
                        max={MAX_CRITERION_TEXT_LENGTH}
                      />
                    </label>
                    <textarea
                      id={`manage-criterion-desc-${criterion.id}`}
                      rows={2}
                      className={`textarea textarea-bordered text-xs w-full resize-y ${
                        criterion.description.length > MAX_CRITERION_TEXT_LENGTH
                          ? "textarea-error"
                          : ""
                      }`}
                      value={criterion.description}
                      disabled={controlsDisabled}
                      title={lockTitle}
                      onChange={(event) => {
                        updateCriterion(criterion.id, {
                          description: event.target.value,
                        });
                      }}
                    />
                  </div>
                  <div className="form-control">
                    <label
                      className="label py-1"
                      htmlFor={`manage-criterion-notes-${criterion.id}`}
                    >
                      <span className="label-text text-xs">Notes</span>
                      <CharacterCount
                        current={criterion.notes.length}
                        max={MAX_CRITERION_TEXT_LENGTH}
                      />
                    </label>
                    <textarea
                      id={`manage-criterion-notes-${criterion.id}`}
                      rows={2}
                      className={`textarea textarea-bordered text-xs w-full resize-y ${
                        criterion.notes.length > MAX_CRITERION_TEXT_LENGTH
                          ? "textarea-error"
                          : ""
                      }`}
                      value={criterion.notes}
                      disabled={controlsDisabled}
                      title={lockTitle}
                      onChange={(event) => {
                        updateCriterion(criterion.id, {
                          notes: event.target.value,
                        });
                      }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-base-300">
          <button
            type="button"
            className="btn btn-sm btn-outline"
            disabled={controlsDisabled || !isDirty}
            title={lockTitle}
            onClick={handleDiscard}
          >
            Discard
          </button>
          <button
            type="submit"
            className="btn btn-sm btn-primary"
            disabled={controlsDisabled || hasValidationErrors}
            title={lockTitle}
          >
            {isBusy ? "Saving..." : "Save Rubric"}
          </button>
        </div>
      </form>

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
    </>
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
