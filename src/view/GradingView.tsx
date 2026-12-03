import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChangeEvent, ReactElement, SyntheticEvent } from "react";
import type { RoomController } from "../controller/RoomController";
import {
  clampCriterionScore,
  computeGradeTotal,
  computeRubricMaxTotal,
} from "../controller/ScoringEngine";
import type {
  Criterion,
  RoomSnapshot,
  SubmissionItem,
} from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { MediaViewerPane } from "./MediaViewerPane";

interface GradingViewProps {
  controller: RoomController;
  snapshot: RoomSnapshot;
  item: SubmissionItem;
  judgeName: string;
  onFinished: (nextItem: SubmissionItem | null) => void;
  onCancel: () => void;
}

function buildInitialScores(
  controller: RoomController,
  snapshot: RoomSnapshot,
  itemId: string,
  judgeName: string,
): { scores: Record<string, number>; comment: string; restoredDraft: boolean } {
  const roomId = snapshot.config.roomId;
  const draft = controller.loadLocalDraft(roomId, itemId, judgeName);
  if (draft !== null) {
    return {
      scores: { ...draft.scores },
      comment: draft.comment,
      restoredDraft: true,
    };
  }
  const normalizedJudge = judgeName.trim().toLowerCase();
  const existingGrade = snapshot.grades.find(
    (grade) =>
      grade.itemId === itemId &&
      grade.judgeName.trim().toLowerCase() === normalizedJudge,
  );
  if (existingGrade !== undefined) {
    return {
      scores: { ...existingGrade.scores },
      comment: existingGrade.comment,
      restoredDraft: false,
    };
  }
  const defaults: Record<string, number> = {};
  for (const criterion of snapshot.config.rubric.criteria) {
    defaults[criterion.id] = 0;
  }
  return { scores: defaults, comment: "", restoredDraft: false };
}

function groupCriteriaByCategory(
  criteria: readonly Criterion[],
): [string, Criterion[]][] {
  const groups = new Map<string, Criterion[]>();
  for (const criterion of criteria) {
    const categoryName =
      criterion.category.trim().length > 0 ? criterion.category : "General";
    const list = groups.get(categoryName);
    if (list !== undefined) {
      list.push(criterion);
    } else {
      groups.set(categoryName, [criterion]);
    }
  }
  return Array.from(groups.entries());
}

/**
 * Renders the split-screen grading workspace with media preview, rubric inputs, soft-lock heartbeat, and draft auto-save.
 *
 * @param props controller, active room snapshot, item, judge identity, and navigation callbacks
 * @returns split-screen grading component
 */
export function GradingView({
  controller,
  snapshot,
  item,
  judgeName,
  onFinished,
  onCancel,
}: GradingViewProps): ReactElement {
  const initial = useMemo(
    () => buildInitialScores(controller, snapshot, item.id, judgeName),
    [controller, item.id, judgeName, snapshot],
  );

  const [scores, setScores] = useState<Record<string, number>>(initial.scores);
  const [comment, setComment] = useState<string>(initial.comment);
  const restoredDraft = initial.restoredDraft;
  const [lockState, setLockState] = useState<{
    status: "acquiring" | "held" | "conflict";
    holder?: string;
    message?: string;
  }>({ status: "acquiring" });
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  useEffect(() => {
    let active = true;

    void controller
      .acquireLock(item.id, judgeName)
      .then((result) => {
        if (!active) {
          return;
        }
        if (result.acquired) {
          setLockState({ status: "held" });
        } else {
          setLockState({
            status: "conflict",
            holder: result.holder,
            message: `This item is currently locked by ${result.holder ?? "another judge"}.`,
          });
        }
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setLockState({
          status: "conflict",
          message: toErrorMessage(error),
        });
      });

    const intervalMs = Math.max(
      5000,
      snapshot.config.rules.heartbeatIntervalSeconds * 1000,
    );
    const heartbeatTimer = setInterval(() => {
      void controller.heartbeatLock(item.id, judgeName);
    }, intervalMs);

    const handleUnload = (): void => {
      controller.releaseLockBeacon(item.id, judgeName);
    };
    window.addEventListener("beforeunload", handleUnload);
    window.addEventListener("pagehide", handleUnload);

    return (): void => {
      active = false;
      clearInterval(heartbeatTimer);
      window.removeEventListener("beforeunload", handleUnload);
      window.removeEventListener("pagehide", handleUnload);
    };
  }, [
    controller,
    item.id,
    judgeName,
    snapshot.config.rules.heartbeatIntervalSeconds,
  ]);

  const persistDraft = useCallback(
    (nextScores: Record<string, number>, nextComment: string): void => {
      controller.saveLocalDraft({
        roomId: snapshot.config.roomId,
        itemId: item.id,
        judgeName,
        scores: nextScores,
        comment: nextComment,
        updatedAt: Date.now(),
      });
    },
    [controller, item.id, judgeName, snapshot.config.roomId],
  );

  const handleCriterionScoreChange = (
    criterion: Criterion,
    rawValue: number,
  ): void => {
    const clamped = clampCriterionScore(rawValue, criterion);
    const nextScores = { ...scores, [criterion.id]: clamped };
    setScores(nextScores);
    persistDraft(nextScores, comment);
  };

  const handleCommentChange = (
    event: ChangeEvent<HTMLTextAreaElement>,
  ): void => {
    const nextComment = event.target.value;
    setComment(nextComment);
    persistDraft(scores, nextComment);
  };

  const submitEvaluation = async (advanceToNext: boolean): Promise<void> => {
    setIsSaving(true);
    setSaveError(null);
    try {
      const updatedSnapshot = await controller.submitGradeWithDraftCleanup(
        snapshot.config.roomId,
        {
          itemId: item.id,
          judgeName,
          scores,
          comment,
        },
      );
      if (advanceToNext) {
        const nextItem = controller.pickRandomItem(updatedSnapshot, judgeName);
        onFinished(nextItem);
      } else {
        onFinished(null);
      }
    } catch (error: unknown) {
      persistDraft(scores, comment);
      setSaveError(toErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  const handleFormSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submitEvaluation(true);
  };

  const handleCancelAndRelease = async (): Promise<void> => {
    try {
      await controller.releaseLock(item.id, judgeName, false);
    } finally {
      onCancel();
    }
  };

  const groupedCriteria = useMemo(
    () => groupCriteriaByCategory(snapshot.config.rubric.criteria),
    [snapshot.config.rubric.criteria],
  );
  const liveTotal = computeGradeTotal(
    scores,
    snapshot.config.rubric,
    snapshot.config.rules.allowNegativeScores,
  );
  const maxPossibleTotal = computeRubricMaxTotal(snapshot.config.rubric);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-base-100 p-3 rounded-box border border-base-300 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-sm">Grading Item: {item.id}</span>
          {lockState.status === "held" && (
            <span className="badge badge-success badge-sm">
              Lock Active ({judgeName})
            </span>
          )}
          {restoredDraft && (
            <span className="badge badge-info badge-sm">
              Restored Unsaved Draft
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => {
            void handleCancelAndRelease();
          }}
        >
          Cancel and Release
        </button>
      </div>

      {lockState.status === "conflict" && (
        <div role="alert" className="alert alert-warning">
          <span>
            {lockState.message ??
              "Another judge currently holds the lock for this item."}
          </span>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={onCancel}
          >
            Back to Dashboard
          </button>
        </div>
      )}

      {saveError !== null && (
        <div role="alert" className="alert alert-error">
          <div>
            <p className="font-semibold">Failed to save evaluation</p>
            <p className="text-sm">
              Your local draft is safely preserved. Error: {saveError}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-neutral"
            disabled={isSaving}
            onClick={() => {
              void submitEvaluation(false);
            }}
          >
            Retry
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-6 lg:sticky lg:top-4">
          <MediaViewerPane controller={controller} item={item} />
        </div>

        <form
          onSubmit={handleFormSubmit}
          className="lg:col-span-6 space-y-4 bg-base-100 p-4 rounded-box border border-base-300 shadow-sm"
        >
          <div className="flex items-center justify-between border-b border-base-300 pb-3">
            <div>
              <h2 className="text-lg font-bold">
                {snapshot.config.rubric.name}
              </h2>
              <p className="text-xs opacity-75">
                {snapshot.config.rubric.description}
              </p>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold tabular-nums">{liveTotal}</div>
              <div className="text-xs opacity-70">
                Max Positive: {maxPossibleTotal}
              </div>
            </div>
          </div>

          {groupedCriteria.map(([categoryName, criteria]) => (
            <fieldset
              key={categoryName}
              className="border border-base-300 rounded-box p-3 space-y-3"
            >
              <legend className="px-2 text-sm font-semibold">
                {categoryName}
              </legend>
              {criteria.map((criterion) => {
                const inputId = `score-${criterion.id}`;
                const notesId = `notes-${criterion.id}`;
                const currentScore = scores[criterion.id] ?? 0;
                const minLabel =
                  criterion.minScore === null
                    ? "?"
                    : String(criterion.minScore);
                return (
                  <div
                    key={criterion.id}
                    className="p-3 rounded-box bg-base-200 space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex-1 min-w-48">
                        <label
                          htmlFor={inputId}
                          className="font-semibold text-sm block"
                        >
                          {criterion.name}{" "}
                          <span className="font-normal opacity-75">
                            (Range {minLabel} to {criterion.maxScore})
                          </span>
                        </label>
                        {criterion.description.length > 0 && (
                          <p className="text-xs opacity-85 mt-0.5">
                            {criterion.description}
                          </p>
                        )}
                        {criterion.notes.length > 0 && (
                          <p
                            id={notesId}
                            className="text-xs text-warning-content bg-warning/20 px-2 py-1 rounded mt-1"
                          >
                            {criterion.notes}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-1.5">
                        <input
                          id={inputId}
                          type="number"
                          step="any"
                          max={criterion.maxScore}
                          min={criterion.minScore ?? undefined}
                          aria-describedby={
                            criterion.notes.length > 0 ? notesId : undefined
                          }
                          className="input input-bordered input-sm w-24 text-right font-mono tabular-nums"
                          value={currentScore}
                          onChange={(event) => {
                            const parsed = Number(event.target.value);
                            if (Number.isFinite(parsed)) {
                              handleCriterionScoreChange(criterion, parsed);
                            }
                          }}
                        />
                        <div className="flex flex-wrap gap-1 justify-end">
                          {criterion.quickScores.map((presetScore) => (
                            <button
                              key={presetScore}
                              type="button"
                              className={`btn btn-xs ${
                                currentScore === presetScore
                                  ? "btn-primary"
                                  : "btn-outline"
                              }`}
                              onClick={() => {
                                handleCriterionScoreChange(
                                  criterion,
                                  presetScore,
                                );
                              }}
                            >
                              {presetScore}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </fieldset>
          ))}

          <div className="form-control">
            <label htmlFor="grading-comment" className="label">
              <span className="label-text font-semibold">
                Judge Comment (Optional)
              </span>
            </label>
            <textarea
              id="grading-comment"
              className="textarea textarea-bordered w-full min-h-24"
              placeholder="Summarize key strengths, issues, or penalty justifications..."
              value={comment}
              onChange={handleCommentChange}
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-base-300">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={isSaving}
              onClick={() => {
                void handleCancelAndRelease();
              }}
            >
              Cancel and Release
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={isSaving || lockState.status === "conflict"}
              onClick={() => {
                void submitEvaluation(false);
              }}
            >
              Save and Back
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={isSaving || lockState.status === "conflict"}
            >
              Save and Next
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
