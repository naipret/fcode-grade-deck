import { useState, type JSX, type SyntheticEvent } from "react";
import {
  MAX_CRITERION_CATEGORY_LENGTH,
  MAX_CRITERION_NAME_LENGTH,
  MAX_CRITERION_TEXT_LENGTH,
  MAX_ROOM_TITLE_LENGTH,
} from "../../config/AppLimits";
import type { RoomController } from "../../controller/RoomController";
import type { Criterion, RoomSnapshot, Rubric } from "../../model/DomainTypes";
import { toErrorMessage } from "../../util/GuardHelper";
import { CharacterCount } from "../components/CharacterCount";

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
 * Props for the Rubric text-only management tab.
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

/**
 * Renders text-only rubric and criterion editors while keeping criterion IDs, order, and score bounds immutable.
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
  const [isDirty, setIsDirty] = useState(false);
  const [syncedRubric, setSyncedRubric] = useState(snapshot.config.rubric);

  if (snapshot.config.rubric !== syncedRubric) {
    setSyncedRubric(snapshot.config.rubric);
    if (!isDirty) {
      setRubricName(snapshot.config.rubric.name);
      setRubricDescription(snapshot.config.rubric.description);
      setCriteriaDrafts(toCriterionDrafts(snapshot.config.rubric.criteria));
    }
  }

  const updateCriterionField = (
    criterionId: string,
    field: "category" | "name" | "description" | "notes",
    value: string,
  ): void => {
    setIsDirty(true);
    setCriteriaDrafts((prev) =>
      prev.map((entry) =>
        entry.id === criterionId ? { ...entry, [field]: value } : entry,
      ),
    );
  };

  const hasLengthError =
    rubricName.length > MAX_ROOM_TITLE_LENGTH ||
    rubricDescription.length > MAX_CRITERION_TEXT_LENGTH ||
    criteriaDrafts.some(
      (entry) =>
        entry.name.length > MAX_CRITERION_NAME_LENGTH ||
        entry.category.length > MAX_CRITERION_CATEGORY_LENGTH ||
        entry.description.length > MAX_CRITERION_TEXT_LENGTH ||
        entry.notes.length > MAX_CRITERION_TEXT_LENGTH,
    );

  const handleSaveRubric = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (hasLengthError) {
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

    onBusyChange(true);
    try {
      await controller.updateRubric(nextRubric);
      setIsDirty(false);
      onStatusMessage("Rubric text updated.");
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  return (
    <form
      onSubmit={(event) => void handleSaveRubric(event)}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="form-control">
          <label className="label py-1" htmlFor="manage-rubric-name">
            <span className="label-text text-xs font-medium">Rubric Name</span>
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
            onChange={(event) => {
              setRubricDescription(event.target.value);
              setIsDirty(true);
            }}
          />
        </div>
      </div>

      <div className="space-y-3">
        {criteriaDrafts.map((criterion, index) => (
          <div
            key={criterion.id}
            className="rounded-lg border border-base-300 bg-base-200/30 p-3 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-base-300 pb-1.5">
              <span className="text-xs font-mono font-semibold">
                {index + 1}. {criterion.id}
              </span>
              <span className="badge badge-outline badge-xs font-mono">
                Score range: {criterion.minScore ?? 0} to {criterion.maxScore}
              </span>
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
                  onChange={(event) => {
                    updateCriterionField(
                      criterion.id,
                      "name",
                      event.target.value,
                    );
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
                    criterion.category.length > MAX_CRITERION_CATEGORY_LENGTH
                      ? "input-error"
                      : ""
                  }`}
                  value={criterion.category}
                  onChange={(event) => {
                    updateCriterionField(
                      criterion.id,
                      "category",
                      event.target.value,
                    );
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
                  onChange={(event) => {
                    updateCriterionField(
                      criterion.id,
                      "description",
                      event.target.value,
                    );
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
                  onChange={(event) => {
                    updateCriterionField(
                      criterion.id,
                      "notes",
                      event.target.value,
                    );
                  }}
                />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="flex justify-end pt-2 border-t border-base-300">
        <button
          type="submit"
          className="btn btn-sm btn-primary"
          disabled={isBusy || hasLengthError}
        >
          {isBusy ? "Saving..." : "Save Rubric"}
        </button>
      </div>
    </form>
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
