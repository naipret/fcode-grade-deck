import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ChangeEvent,
  KeyboardEvent,
  ReactElement,
  SyntheticEvent,
} from "react";
import { MAX_COMMENT_LENGTH } from "../config/AppLimits";
import type { RoomController } from "../controller/RoomController";
import {
  clampCriterionScore,
  computeGradeTotal,
  resolveJudgeKey,
} from "../controller/ScoringEngine";
import type {
  Criterion,
  RoomSnapshot,
  SubmissionItem,
} from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { MediaViewerPane } from "./MediaViewerPane";

interface GradingViewProps {
  controller: RoomController;
  snapshot: RoomSnapshot;
  item: SubmissionItem;
  judgeName: string;
  judgeId: string;
  isHost: boolean;
  onFinished: () => void;
  onCancel: () => void;
}

function buildInitialScores(
  controller: RoomController,
  snapshot: RoomSnapshot,
  itemId: string,
  judgeName: string,
  judgeId: string,
): { scores: Record<string, number>; comment: string; restoredDraft: boolean } {
  const roomId = snapshot.config.roomId;
  const draft = controller.loadLocalDraft(roomId, itemId, judgeName, judgeId);
  if (draft !== null) {
    return {
      scores: { ...draft.scores },
      comment: draft.comment,
      restoredDraft: true,
    };
  }
  const judgeKey = resolveJudgeKey({ judgeName, judgeId });
  const existingGrade = snapshot.grades.find(
    (grade) => grade.itemId === itemId && resolveJudgeKey(grade) === judgeKey,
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
 * Renders the resizable full-width split-screen grading workspace with single numeric inputs and sticky actions.
 *
 * @param props controller, active room snapshot, item, judge identity, and navigation callbacks
 * @returns split-screen grading component
 */
export function GradingView({
  controller,
  snapshot,
  item,
  judgeName,
  judgeId,
  isHost,
  onFinished,
  onCancel,
}: GradingViewProps): ReactElement {
  const [initial] = useState(() =>
    buildInitialScores(controller, snapshot, item.id, judgeName, judgeId),
  );

  const [scores, setScores] = useState<Record<string, number>>(initial.scores);
  const [scoreDrafts, setScoreDrafts] = useState<Record<string, string>>({});
  const [comment, setComment] = useState<string>(initial.comment);
  const restoredDraft = initial.restoredDraft;
  const [lockState, setLockState] = useState<{
    status: "acquiring" | "held" | "conflict";
    holder?: string;
    message?: string;
  }>({ status: "acquiring" });
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const hasUnsavedChangesRef = useRef<boolean>(false);

  useEffect(() => {
    hasUnsavedChangesRef.current = hasUnsavedChanges;
  }, [hasUnsavedChanges]);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState<boolean>(false);
  const [leftWidthPercent, setLeftWidthPercent] = useState<number>(58);

  const isSessionLockedForJudge =
    snapshot.config.rules.gradingLocked === true && !isHost;

  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef<boolean>(false);

  useEffect(() => {
    const onMouseMove = (event: MouseEvent): void => {
      if (!isDraggingRef.current || splitContainerRef.current === null) {
        return;
      }
      const rect = splitContainerRef.current.getBoundingClientRect();
      if (rect.width <= 0) {
        return;
      }
      const rawPercent = ((event.clientX - rect.left) / rect.width) * 100;
      setLeftWidthPercent(Math.min(72, Math.max(38, rawPercent)));
    };
    const onMouseUp = (): void => {
      isDraggingRef.current = false;
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return (): void => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  useEffect(() => {
    let active = true;

    void controller
      .acquireLock(item.id, judgeName, judgeId)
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
            message: `Locked by ${result.holder ?? "another judge"}.`,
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
      void controller.heartbeatLock(item.id, judgeName, judgeId);
    }, intervalMs);

    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (hasUnsavedChangesRef.current) {
        event.preventDefault();
      }
      controller.releaseLockBeacon(item.id, judgeName, judgeId);
    };
    const handlePageHide = (): void => {
      controller.releaseLockBeacon(item.id, judgeName, judgeId);
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("pagehide", handlePageHide);

    return (): void => {
      active = false;
      clearInterval(heartbeatTimer);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [
    controller,
    item.id,
    judgeName,
    judgeId,
    snapshot.config.rules.heartbeatIntervalSeconds,
  ]);

  const persistDraft = useCallback(
    (nextScores: Record<string, number>, nextComment: string): void => {
      controller.saveLocalDraft({
        roomId: snapshot.config.roomId,
        itemId: item.id,
        judgeName,
        judgeId,
        scores: nextScores,
        comment: nextComment,
        updatedAt: Date.now(),
      });
    },
    [controller, item.id, judgeId, judgeName, snapshot.config.roomId],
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

  const submitEvaluation = async (): Promise<void> => {
    if (isSessionLockedForJudge) {
      setSaveError("Grading is locked by the host.");
      return;
    }
    setIsSaving(true);
    setSaveError(null);
    try {
      await controller.submitGradeWithDraftCleanup(snapshot.config.roomId, {
        itemId: item.id,
        judgeName,
        judgeId,
        scores,
        comment,
      });
      setHasUnsavedChanges(false);
      onFinished();
    } catch (error: unknown) {
      persistDraft(scores, comment);
      setSaveError(toErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  const handleFormSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submitEvaluation();
  };

  const handleFormKeyDown = (event: KeyboardEvent<HTMLFormElement>): void => {
    if (
      (event.ctrlKey || event.metaKey) &&
      event.key === "Enter" &&
      !isSaving &&
      lockState.status !== "conflict" &&
      !isSessionLockedForJudge
    ) {
      event.preventDefault();
      void submitEvaluation();
    }
  };

  const handleCancelAndRelease = async (): Promise<void> => {
    try {
      await controller.releaseLock(item.id, judgeName, false, judgeId);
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
  const fileLabel = item.media?.fileName ?? item.fileReference;

  return (
    <div className="flex flex-col gap-3 lg:h-[calc(100vh-5.5rem)]">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-base-100 px-4 py-2.5 rounded-xl border border-base-300 shrink-0">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span
            className="font-semibold text-sm truncate max-w-xs sm:max-w-md"
            title={`${item.id} · ${item.name}`}
          >
            {item.id} · {item.name}
          </span>
          {item.tag.length > 0 && (
            <span className="badge badge-outline badge-xs">{item.tag}</span>
          )}
          {lockState.status === "held" && (
            <span className="badge badge-primary badge-xs">Locked</span>
          )}
          {restoredDraft && (
            <span className="badge badge-info badge-xs">Draft</span>
          )}
          {fileLabel.length > 0 && (
            <span
              className="text-xs opacity-65 font-mono truncate max-w-60"
              title={fileLabel}
            >
              {fileLabel}
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn btn-xs btn-outline shrink-0"
          onClick={() => {
            if (hasUnsavedChanges) {
              setConfirmDiscardOpen(true);
              return;
            }
            void handleCancelAndRelease();
          }}
        >
          Cancel
        </button>
      </div>

      {lockState.status === "conflict" && (
        <div role="alert" className="alert alert-warning text-xs shrink-0">
          <span>{lockState.message ?? "Locked by another judge."}</span>
          <button
            type="button"
            className="btn btn-xs btn-outline"
            onClick={onCancel}
          >
            Back
          </button>
        </div>
      )}

      {saveError !== null && (
        <div role="alert" className="alert alert-error text-xs shrink-0">
          <span>Draft preserved locally. {saveError}</span>
          <button
            type="button"
            className="btn btn-xs btn-outline"
            disabled={isSaving}
            onClick={() => {
              void submitEvaluation();
            }}
          >
            Retry
          </button>
        </div>
      )}

      <div
        ref={splitContainerRef}
        className="flex-1 min-h-0 flex flex-col lg:flex-row gap-2"
      >
        <div
          style={{ flexBasis: `${String(leftWidthPercent)}%` }}
          className="min-h-0 flex flex-col lg:shrink-0"
        >
          <MediaViewerPane
            controller={controller}
            item={item}
            compactMetadata
          />
        </div>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize preview and rubric panes"
          className="hidden lg:flex w-2 cursor-col-resize items-center justify-center group shrink-0"
          onMouseDown={() => {
            isDraggingRef.current = true;
          }}
        >
          <div className="w-1 h-12 rounded-full bg-base-300 group-hover:bg-primary transition-colors" />
        </div>

        <form
          onSubmit={handleFormSubmit}
          onKeyDown={handleFormKeyDown}
          className="flex-1 min-h-0 flex flex-col bg-base-100 rounded-xl border border-base-300 overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-base-300 flex items-center justify-between shrink-0">
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">
                {snapshot.config.rubric.name}
              </h2>
              {snapshot.config.rubric.description.length > 0 && (
                <p className="text-xs opacity-65 truncate">
                  {snapshot.config.rubric.description}
                </p>
              )}
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-primary shrink-0">
              {liveTotal}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {groupedCriteria.map(([categoryName, criteria]) => (
              <fieldset
                key={categoryName}
                className="border border-base-300 rounded-xl p-3 space-y-2.5"
              >
                <legend className="px-2 text-xs font-semibold uppercase tracking-wider opacity-70">
                  {categoryName}
                </legend>
                {criteria.map((criterion) => {
                  const inputId = `score-${criterion.id}`;
                  const notesId = `notes-${criterion.id}`;
                  const currentScore = scores[criterion.id] ?? 0;
                  const draftValue = scoreDrafts[criterion.id];
                  const effectiveMin = snapshot.config.rules.allowNegativeScores
                    ? criterion.minScore
                    : Math.max(0, criterion.minScore ?? 0);
                  return (
                    <div
                      key={criterion.id}
                      className="p-3 rounded-lg bg-base-200 border border-base-300"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <label
                              htmlFor={inputId}
                              className="font-semibold text-sm"
                            >
                              {criterion.name}
                            </label>
                            <span className="badge badge-ghost badge-xs font-mono">
                              Min{" "}
                              {effectiveMin === null
                                ? "?"
                                : String(effectiveMin)}
                            </span>
                            <span className="badge badge-ghost badge-xs font-mono">
                              Max {criterion.maxScore}
                            </span>
                          </div>
                          {criterion.description.length > 0 && (
                            <p className="text-xs opacity-75 mt-0.5 leading-relaxed">
                              {criterion.description}
                            </p>
                          )}
                          {criterion.notes.length > 0 && (
                            <p
                              id={notesId}
                              className="text-xs text-secondary bg-secondary/15 px-2.5 py-1 rounded mt-1.5"
                            >
                              {criterion.notes}
                            </p>
                          )}
                        </div>

                        <input
                          id={inputId}
                          type="text"
                          inputMode="decimal"
                          aria-describedby={
                            criterion.notes.length > 0 ? notesId : undefined
                          }
                          className="input input-bordered input-sm w-20 text-right font-mono font-semibold tabular-nums shrink-0"
                          value={draftValue ?? String(currentScore)}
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
                            if (raw === "") {
                              setScoreDrafts((prev) => ({
                                ...prev,
                                [criterion.id]: "",
                              }));
                              setHasUnsavedChanges(true);
                              handleCriterionScoreChange(criterion, 0);
                              return;
                            }
                            if (raw === "-" || raw === "." || raw === "-.") {
                              setScoreDrafts((prev) => ({
                                ...prev,
                                [criterion.id]: raw,
                              }));
                              return;
                            }
                            const parsed = Number(raw);
                            if (Number.isFinite(parsed)) {
                              const clamped = clampCriterionScore(
                                parsed,
                                criterion,
                              );
                              setHasUnsavedChanges(true);
                              handleCriterionScoreChange(criterion, parsed);
                              setScoreDrafts((prev) => ({
                                ...prev,
                                [criterion.id]:
                                  clamped !== parsed ? String(clamped) : raw,
                              }));
                            }
                          }}
                          onBlur={() => {
                            setScoreDrafts((prev) =>
                              Object.fromEntries(
                                Object.entries(prev).filter(
                                  ([key]) => key !== criterion.id,
                                ),
                              ),
                            );
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </fieldset>
            ))}

            <div className="form-control">
              <label htmlFor="grading-comment" className="label py-1">
                <span className="label-text text-xs font-semibold opacity-75">
                  Comment
                </span>
              </label>
              <textarea
                id="grading-comment"
                className="textarea textarea-bordered w-full min-h-20 text-xs"
                placeholder="Optional feedback..."
                maxLength={MAX_COMMENT_LENGTH}
                value={comment}
                onChange={(event) => {
                  setHasUnsavedChanges(true);
                  handleCommentChange(event);
                }}
              />
            </div>
          </div>

          <div className="px-4 py-3 border-t border-base-300 flex flex-wrap items-center justify-between gap-2 shrink-0 bg-base-100">
            <span className="text-xs opacity-60">
              {hasUnsavedChanges ? "Unsaved" : "Saved"}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="btn btn-sm btn-primary"
                disabled={
                  isSaving ||
                  lockState.status === "conflict" ||
                  isSessionLockedForJudge
                }
              >
                {isSaving ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </form>
      </div>

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Discard Changes"
        message="Return to the dashboard without saving your latest score or comment edits?"
        confirmLabel="Discard"
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          void handleCancelAndRelease();
        }}
        onCancel={() => {
          setConfirmDiscardOpen(false);
        }}
      />
    </div>
  );
}
