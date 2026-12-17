import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ChangeEvent,
  KeyboardEvent,
  ReactElement,
  SyntheticEvent,
} from "react";
import {
  MAX_COMMENT_LENGTH,
  MAX_CRITERION_COMMENT_LENGTH,
} from "../config/AppLimits";
import type { RoomController } from "../controller/RoomController";
import {
  computeGradeTotal,
  hasRequiredComment,
  resolveJudgeKey,
} from "../controller/ScoringEngine";
import type {
  Criterion,
  RoomSnapshot,
  SubmissionItem,
} from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { CharacterCount } from "./components/CharacterCount";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { FormFieldHeader } from "./components/FormFieldHeader";
import { TooltipWrapper } from "./components/TooltipWrapper";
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

function filterByValidCriteria<T>(
  record: Record<string, T>,
  validCriterionIds: ReadonlySet<string>,
): Record<string, T> {
  const filtered: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) {
    if (validCriterionIds.has(key)) {
      filtered[key] = value;
    }
  }
  return filtered;
}

function buildInitialScores(
  controller: RoomController,
  snapshot: RoomSnapshot,
  itemId: string,
  judgeName: string,
  judgeId: string,
): {
  scores: Record<string, number>;
  comment: string;
  criterionComments: Record<string, string>;
  restoredDraft: boolean;
} {
  const validCriterionIds = new Set(
    snapshot.config.rubric.criteria.map((criterion) => criterion.id),
  );
  const roomId = snapshot.config.roomId;
  const draft = controller.loadLocalDraft(roomId, itemId, judgeName, judgeId);
  if (draft !== null) {
    return {
      scores: filterByValidCriteria(draft.scores, validCriterionIds),
      comment: draft.comment,
      criterionComments: filterByValidCriteria(
        draft.criterionComments ?? {},
        validCriterionIds,
      ),
      restoredDraft: true,
    };
  }
  const judgeKey = resolveJudgeKey({ judgeName, judgeId });
  const existingGrade = snapshot.grades.find(
    (grade) => grade.itemId === itemId && resolveJudgeKey(grade) === judgeKey,
  );
  if (existingGrade !== undefined) {
    return {
      scores: filterByValidCriteria(existingGrade.scores, validCriterionIds),
      comment: existingGrade.comment,
      criterionComments: filterByValidCriteria(
        existingGrade.criterionComments ?? {},
        validCriterionIds,
      ),
      restoredDraft: false,
    };
  }
  return {
    scores: {},
    comment: "",
    criterionComments: {},
    restoredDraft: false,
  };
}

function getCriterionScoreError(
  criterion: Criterion,
  draftValue: string | undefined,
  currentScore: number | undefined,
  allowNegativeScores: boolean,
): string | null {
  const effectiveMin = allowNegativeScores
    ? criterion.minScore
    : Math.max(0, criterion.minScore ?? 0);
  if (draftValue !== undefined) {
    if (draftValue === "-" || draftValue === "." || draftValue === "-.") {
      return "Enter a valid number.";
    }
    if (draftValue === "") {
      return null;
    }
  }
  if (currentScore === undefined && draftValue === undefined) {
    return null;
  }
  const numericValue =
    draftValue !== undefined && draftValue !== ""
      ? Number(draftValue)
      : currentScore;
  if (numericValue === undefined || !Number.isFinite(numericValue)) {
    return "Enter a valid number.";
  }
  if (effectiveMin !== null && numericValue < effectiveMin) {
    return `Must be between ${String(effectiveMin)} and ${String(criterion.maxScore)}.`;
  }
  if (numericValue > criterion.maxScore) {
    return effectiveMin !== null
      ? `Must be between ${String(effectiveMin)} and ${String(criterion.maxScore)}.`
      : `Must be at most ${String(criterion.maxScore)}.`;
  }
  return null;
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
  const [criterionComments, setCriterionComments] = useState<
    Record<string, string>
  >(initial.criterionComments);
  const [syncedRubric, setSyncedRubric] = useState(snapshot.config.rubric);
  const restoredDraft = initial.restoredDraft;

  if (snapshot.config.rubric !== syncedRubric) {
    setSyncedRubric(snapshot.config.rubric);
    const validIds = new Set(
      snapshot.config.rubric.criteria.map((criterion) => criterion.id),
    );
    setScores((prev) => filterByValidCriteria(prev, validIds));
    setScoreDrafts((prev) => filterByValidCriteria(prev, validIds));
    setCriterionComments((prev) => filterByValidCriteria(prev, validIds));
  }
  const isConcurrentMode =
    (snapshot.config.rules.itemLockMode ?? "single") === "concurrent";
  const [lockState, setLockState] = useState<{
    status: "acquiring" | "held" | "conflict";
    holder?: string;
    message?: string;
  }>({ status: isConcurrentMode ? "held" : "acquiring" });
  const [isRubricExpanded, setIsRubricExpanded] = useState<boolean>(false);
  const [metadataPopoverOpen, setMetadataPopoverOpen] =
    useState<boolean>(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const hasUnsavedChangesRef = useRef<boolean>(false);
  const lockHeldRef = useRef<boolean>(false);
  const lockReleasedRef = useRef<boolean>(false);

  useEffect(() => {
    hasUnsavedChangesRef.current = hasUnsavedChanges;
  }, [hasUnsavedChanges]);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState<boolean>(false);
  const [leftWidthPercent, setLeftWidthPercent] = useState<number>(58);

  const isSessionLockedForJudge =
    snapshot.config.rules.gradingLocked === true && !isHost;
  const isItemDisqualified = item.disqualified === true;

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

    if (!isConcurrentMode && !isItemDisqualified && !isSessionLockedForJudge) {
      lockReleasedRef.current = false;
      void controller
        .acquireLock(item.id, judgeName, judgeId)
        .then((result) => {
          if (!active) {
            if (result.acquired && !lockReleasedRef.current) {
              lockReleasedRef.current = true;
              void controller
                .releaseLock(item.id, judgeName, false, judgeId)
                .catch(() => undefined);
            }
            return;
          }
          if (result.acquired) {
            lockHeldRef.current = true;
            setLockState({ status: "held" });
          } else {
            lockHeldRef.current = false;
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
          lockHeldRef.current = false;
          setLockState({
            status: "conflict",
            message: toErrorMessage(error),
          });
        });
    }

    const intervalMs = Math.max(
      5000,
      snapshot.config.rules.heartbeatIntervalSeconds * 1000,
    );
    const heartbeatTimer =
      isConcurrentMode || isItemDisqualified || isSessionLockedForJudge
        ? null
        : setInterval(() => {
            void controller
              .heartbeatLock(item.id, judgeName, judgeId)
              .catch((error: unknown) => {
                if (!active) {
                  return;
                }
                const message = toErrorMessage(error);
                if (
                  message.includes("423") ||
                  message.toLowerCase().includes("lock") ||
                  message.toLowerCase().includes("disqualified")
                ) {
                  setLockState({
                    status: "conflict",
                    message,
                  });
                }
              });
          }, intervalMs);

    const handleBeforeUnload = (event: BeforeUnloadEvent): void => {
      if (hasUnsavedChangesRef.current) {
        event.preventDefault();
      }
      if (!isConcurrentMode) {
        controller.releaseLockBeacon(item.id, judgeName, judgeId);
      }
    };
    const handlePageHide = (): void => {
      if (!isConcurrentMode) {
        controller.releaseLockBeacon(item.id, judgeName, judgeId);
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    window.addEventListener("pagehide", handlePageHide);

    return (): void => {
      active = false;
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
      }
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("pagehide", handlePageHide);
      if (
        !isConcurrentMode &&
        lockHeldRef.current &&
        !lockReleasedRef.current
      ) {
        lockHeldRef.current = false;
        lockReleasedRef.current = true;
        void controller
          .releaseLock(item.id, judgeName, false, judgeId)
          .catch(() => undefined);
      }
    };
  }, [
    controller,
    isConcurrentMode,
    isItemDisqualified,
    isSessionLockedForJudge,
    item.id,
    judgeName,
    judgeId,
    snapshot.config.rules.heartbeatIntervalSeconds,
  ]);

  const persistDraft = useCallback(
    (
      nextScores: Record<string, number>,
      nextComment: string,
      nextCriterionComments: Record<string, string>,
    ): void => {
      controller.saveLocalDraft({
        roomId: snapshot.config.roomId,
        itemId: item.id,
        judgeName,
        judgeId,
        scores: nextScores,
        comment: nextComment,
        criterionComments: nextCriterionComments,
        updatedAt: Date.now(),
      });
    },
    [controller, item.id, judgeId, judgeName, snapshot.config.roomId],
  );

  const handleCriterionScoreChange = (
    criterion: Criterion,
    rawValue: number,
  ): void => {
    const nextScores = { ...scores, [criterion.id]: rawValue };
    setScores(nextScores);
    persistDraft(nextScores, comment, criterionComments);
  };

  const handleCriterionScoreClear = (criterion: Criterion): void => {
    const nextScores = Object.fromEntries(
      Object.entries(scores).filter(([key]) => key !== criterion.id),
    );
    setScores(nextScores);
    persistDraft(nextScores, comment, criterionComments);
  };

  const handleCommentChange = (
    event: ChangeEvent<HTMLTextAreaElement>,
  ): void => {
    const nextComment = event.target.value;
    setComment(nextComment);
    persistDraft(scores, nextComment, criterionComments);
  };

  const handleCriterionCommentChange = (
    criterionId: string,
    nextNote: string,
  ): void => {
    const nextCriterionComments = {
      ...criterionComments,
      [criterionId]: nextNote,
    };
    setCriterionComments(nextCriterionComments);
    persistDraft(scores, comment, nextCriterionComments);
  };

  const allowBlankScores = snapshot.config.rules.allowBlankScores === true;
  const scoreErrorsByCriterionId = useMemo(() => {
    const errors: Record<string, string> = {};
    for (const criterion of snapshot.config.rubric.criteria) {
      const error = getCriterionScoreError(
        criterion,
        scoreDrafts[criterion.id],
        scores[criterion.id],
        snapshot.config.rules.allowNegativeScores,
      );
      if (error !== null) {
        errors[criterion.id] = error;
      }
    }
    return errors;
  }, [
    scoreDrafts,
    scores,
    snapshot.config.rubric.criteria,
    snapshot.config.rules.allowNegativeScores,
  ]);

  const scoredCount = useMemo(
    () =>
      snapshot.config.rubric.criteria.filter((criterion) => {
        const value = scores[criterion.id];
        return value !== undefined && Number.isFinite(value);
      }).length,
    [scores, snapshot.config.rubric.criteria],
  );
  const hasNoScoredCriteria = allowBlankScores && scoredCount === 0;
  const hasMissingRequiredScores =
    !allowBlankScores && scoredCount < snapshot.config.rubric.criteria.length;
  const hasScoreErrors = Object.keys(scoreErrorsByCriterionId).length > 0;
  const hasCommentLengthError =
    comment.length > MAX_COMMENT_LENGTH ||
    snapshot.config.rubric.criteria.some(
      (criterion) =>
        (criterionComments[criterion.id] ?? "").length >
        MAX_CRITERION_COMMENT_LENGTH,
    );
  const requireComment = snapshot.config.rules.requireComment === true;
  const missingRequiredComment =
    requireComment && !hasRequiredComment(comment, criterionComments);
  const canSubmit =
    !isSaving &&
    !isItemDisqualified &&
    (isConcurrentMode || lockState.status !== "conflict") &&
    !isSessionLockedForJudge &&
    !hasScoreErrors &&
    !hasCommentLengthError &&
    !missingRequiredComment &&
    !hasNoScoredCriteria &&
    !hasMissingRequiredScores;

  const disabledSaveReason = isItemDisqualified
    ? "This submission has been disqualified."
    : isSessionLockedForJudge
      ? "Grading is locked by the host."
      : !isConcurrentMode && lockState.status === "conflict"
        ? "Locked by another judge."
        : hasScoreErrors
          ? "Fix invalid criterion scores before saving."
          : hasNoScoredCriteria
            ? "Score at least one criterion before saving."
            : hasMissingRequiredScores
              ? "Score every criterion before saving."
              : missingRequiredComment
                ? "Enter an overall comment or at least one criterion note."
                : hasCommentLengthError
                  ? "Shorten comments that exceed the character limit."
                  : undefined;

  const submitEvaluation = async (): Promise<void> => {
    if (isItemDisqualified) {
      setSaveError("This submission has been disqualified.");
      return;
    }
    if (isSessionLockedForJudge) {
      setSaveError("Grading is locked by the host.");
      return;
    }
    if (hasNoScoredCriteria) {
      setSaveError("Score at least one criterion before saving.");
      return;
    }
    if (hasMissingRequiredScores) {
      setSaveError("Score every criterion before saving.");
      return;
    }
    if (hasScoreErrors) {
      setSaveError(
        "Fix out-of-range or invalid criterion scores before saving.",
      );
      return;
    }
    if (missingRequiredComment) {
      setSaveError("Enter an overall comment or at least one criterion note.");
      return;
    }
    setIsSaving(true);
    setSaveError(null);
    const validIds = new Set(
      snapshot.config.rubric.criteria.map((criterion) => criterion.id),
    );
    const sanitizedScores = filterByValidCriteria(scores, validIds);
    const sanitizedCriterionComments = filterByValidCriteria(
      criterionComments,
      validIds,
    );
    try {
      await controller.submitGradeWithDraftCleanup(snapshot.config.roomId, {
        itemId: item.id,
        judgeName,
        judgeId,
        scores: sanitizedScores,
        comment,
        criterionComments: sanitizedCriterionComments,
      });
      lockReleasedRef.current = true;
      lockHeldRef.current = false;
      setHasUnsavedChanges(false);
      onFinished();
    } catch (error: unknown) {
      persistDraft(sanitizedScores, comment, sanitizedCriterionComments);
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
      canSubmit
    ) {
      event.preventDefault();
      void submitEvaluation();
    }
  };

  const handleCancelAndRelease = async (): Promise<void> => {
    lockReleasedRef.current = true;
    lockHeldRef.current = false;
    if (isConcurrentMode) {
      onCancel();
      return;
    }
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
  const nonEmptyMetadataEntries = useMemo(
    () =>
      Object.entries(item.metadata).filter(
        ([, value]) => value.trim().length > 0,
      ),
    [item.metadata],
  );
  const hasMetadata =
    item.tag.length > 0 ||
    item.email.length > 0 ||
    nonEmptyMetadataEntries.length > 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {isItemDisqualified && (
        <div role="alert" className="alert alert-error text-xs shrink-0">
          <span>
            This submission has been disqualified.
            {item.disqualifiedReason !== undefined &&
            item.disqualifiedReason.length > 0
              ? ` Reason: ${item.disqualifiedReason}`
              : ""}
          </span>
          <button
            type="button"
            className="btn btn-xs btn-outline"
            onClick={onCancel}
          >
            Back
          </button>
        </div>
      )}

      {!isItemDisqualified &&
        !isConcurrentMode &&
        lockState.status === "conflict" && (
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
        {!isRubricExpanded && (
          <>
            <div
              style={{ flexBasis: `${String(leftWidthPercent)}%` }}
              className="min-h-0 max-h-[45vh] lg:max-h-none flex flex-col lg:shrink-0"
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
          </>
        )}

        <form
          onSubmit={handleFormSubmit}
          onKeyDown={handleFormKeyDown}
          className="flex-1 min-h-0 flex flex-col bg-base-100 rounded-xl border border-base-300 overflow-hidden"
        >
          <div className="px-4 py-2.5 border-b border-base-300 shrink-0 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="font-semibold text-sm truncate"
                  title={`${item.id} · ${item.name}`}
                >
                  {item.id} · {item.name}
                </span>
                {!isConcurrentMode && lockState.status === "held" && (
                  <span className="badge badge-primary badge-xs shrink-0">
                    Locked
                  </span>
                )}
                {restoredDraft && (
                  <span className="badge badge-info badge-xs shrink-0">
                    Draft
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  className="btn btn-xs btn-outline"
                  onClick={() => {
                    setIsRubricExpanded((prev) => !prev);
                  }}
                >
                  {isRubricExpanded ? "Show Preview" : "Expand"}
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-outline"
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
            </div>

            <div className="flex items-center justify-between gap-2">
              <h2
                className="text-xs font-semibold opacity-75 truncate"
                title={snapshot.config.title}
              >
                {snapshot.config.title}
              </h2>
              <div className="flex items-center gap-2.5 shrink-0">
                <span className="badge badge-ghost badge-xs font-mono tabular-nums">
                  Scored {scoredCount} /{" "}
                  {snapshot.config.rubric.criteria.length}
                </span>
                <div className="text-xl font-bold font-mono tabular-nums text-primary leading-none">
                  {liveTotal}
                </div>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {hasMetadata && (
              <div className="rounded-xl border border-base-300 bg-base-200/40 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold uppercase tracking-wider opacity-60">
                    Metadata
                  </span>
                  {nonEmptyMetadataEntries.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      aria-expanded={metadataPopoverOpen}
                      onClick={() => {
                        setMetadataPopoverOpen((prev) => !prev);
                      }}
                    >
                      {metadataPopoverOpen
                        ? "Hide Metadata"
                        : `Fields (${String(nonEmptyMetadataEntries.length)})`}
                    </button>
                  )}
                </div>
                {(item.tag.length > 0 || item.email.length > 0) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {item.tag.length > 0 && (
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="opacity-65 shrink-0">Tag:</span>
                        <span className="badge badge-outline badge-xs truncate">
                          {item.tag}
                        </span>
                      </div>
                    )}
                    {item.email.length > 0 && (
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="opacity-65 shrink-0">Email:</span>
                        <span className="truncate" title={item.email}>
                          {item.email}
                        </span>
                      </div>
                    )}
                  </div>
                )}
                {metadataPopoverOpen && nonEmptyMetadataEntries.length > 0 && (
                  <div className="border-t border-base-300 pt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {nonEmptyMetadataEntries.map(([key, value]) => (
                      <div key={key} className="break-words">
                        <span className="font-semibold opacity-75">
                          {key}:{" "}
                        </span>
                        <span>{value}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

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
                  const currentScore = scores[criterion.id];
                  const draftValue = scoreDrafts[criterion.id];
                  const effectiveMin = snapshot.config.rules.allowNegativeScores
                    ? criterion.minScore
                    : Math.max(0, criterion.minScore ?? 0);
                  const scoreError = scoreErrorsByCriterionId[criterion.id];
                  const blockNegativeInput =
                    effectiveMin !== null && effectiveMin >= 0;
                  const noteValue = criterionComments[criterion.id] ?? "";
                  const noteOverLimit =
                    noteValue.length > MAX_CRITERION_COMMENT_LENGTH;
                  return (
                    <div
                      key={criterion.id}
                      className="p-3 rounded-lg bg-base-200 border border-base-300 space-y-2"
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
                            <span className="inline-flex items-center gap-1 shrink-0">
                              <span className="badge badge-ghost badge-xs font-mono tabular-nums">
                                Min{" "}
                                {effectiveMin === null
                                  ? "?"
                                  : String(effectiveMin)}
                              </span>
                              <span className="badge badge-ghost badge-xs font-mono tabular-nums">
                                Max {criterion.maxScore}
                              </span>
                            </span>
                          </div>
                          {criterion.description.length > 0 && (
                            <p className="text-xs opacity-75 mt-0.5 leading-relaxed">
                              {criterion.description}
                            </p>
                          )}
                        </div>

                        <input
                          id={inputId}
                          type="text"
                          inputMode="decimal"
                          aria-invalid={scoreError !== undefined}
                          aria-describedby={
                            criterion.notes.length > 0 ? notesId : undefined
                          }
                          className={`input input-bordered input-sm w-20 text-right font-mono font-semibold tabular-nums shrink-0 ${
                            scoreError !== undefined ? "input-error" : ""
                          }`}
                          placeholder="—"
                          value={
                            draftValue ??
                            (currentScore !== undefined
                              ? String(currentScore)
                              : "")
                          }
                          onFocus={(event) => {
                            event.currentTarget.select();
                          }}
                          onKeyDown={(event) => {
                            if (blockNegativeInput && event.key === "-") {
                              event.preventDefault();
                            }
                          }}
                          onChange={(event) => {
                            const raw = event.target.value.trim();
                            if (blockNegativeInput && raw.includes("-")) {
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
                            if (raw === "") {
                              setScoreDrafts((prev) => ({
                                ...prev,
                                [criterion.id]: "",
                              }));
                              setHasUnsavedChanges(true);
                              handleCriterionScoreClear(criterion);
                              return;
                            }
                            if (raw === "-" || raw === "." || raw === "-.") {
                              setScoreDrafts((prev) => ({
                                ...prev,
                                [criterion.id]: raw,
                              }));
                              setHasUnsavedChanges(true);
                              return;
                            }
                            const parsed = Number(raw);
                            if (Number.isFinite(parsed)) {
                              setHasUnsavedChanges(true);
                              setScoreDrafts((prev) => ({
                                ...prev,
                                [criterion.id]: raw,
                              }));
                              handleCriterionScoreChange(criterion, parsed);
                            }
                          }}
                          onBlur={() => {
                            setScoreDrafts((prev) => {
                              const currentDraft = prev[criterion.id];
                              if (
                                currentDraft !== undefined &&
                                currentDraft !== "" &&
                                (currentDraft === "-" ||
                                  currentDraft === "." ||
                                  currentDraft === "-.")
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

                      {scoreError !== undefined && (
                        <p role="alert" className="text-xs text-error">
                          {scoreError}
                        </p>
                      )}

                      {criterion.notes.length > 0 && (
                        <div
                          id={notesId}
                          className="w-full rounded-md bg-base-100 border border-base-300 px-2.5 py-1.5 text-xs text-base-content/80"
                        >
                          <span className="font-semibold opacity-70">
                            Notes:{" "}
                          </span>
                          <span>{criterion.notes}</span>
                        </div>
                      )}

                      <div className="space-y-1">
                        <textarea
                          rows={2}
                          aria-label={`Note for ${criterion.name}`}
                          className={`textarea textarea-bordered w-full text-xs resize-y ${
                            noteOverLimit ? "textarea-error" : ""
                          }`}
                          placeholder={`Optional note for ${criterion.name}...`}
                          value={noteValue}
                          onChange={(event) => {
                            setHasUnsavedChanges(true);
                            handleCriterionCommentChange(
                              criterion.id,
                              event.target.value,
                            );
                          }}
                        />
                        {noteValue.length > 0 && (
                          <div className="flex justify-end">
                            <CharacterCount
                              current={noteValue.length}
                              max={MAX_CRITERION_COMMENT_LENGTH}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </fieldset>
            ))}

            <div className="form-control">
              <FormFieldHeader
                htmlFor="grading-comment"
                label="Comment"
                required={requireComment}
                count={{
                  current: comment.length,
                  max: MAX_COMMENT_LENGTH,
                }}
              />
              {requireComment && (
                <p
                  className={`text-xs pb-1 ${
                    missingRequiredComment
                      ? "text-warning"
                      : "text-base-content/65"
                  }`}
                >
                  Enter an overall comment or at least one criterion note.
                </p>
              )}
              <textarea
                id="grading-comment"
                className={`textarea textarea-bordered w-full min-h-20 text-xs ${
                  comment.length > MAX_COMMENT_LENGTH ? "textarea-error" : ""
                }`}
                placeholder={
                  requireComment
                    ? "Enter overall feedback or a note on any criterion..."
                    : "Optional feedback..."
                }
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
              <TooltipWrapper
                text={disabledSaveReason}
                focusable={!canSubmit && !isSaving}
              >
                <button
                  type="submit"
                  className="btn btn-sm btn-primary"
                  disabled={!canSubmit}
                  title={disabledSaveReason}
                >
                  {isSaving ? "Saving..." : "Save"}
                </button>
              </TooltipWrapper>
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
