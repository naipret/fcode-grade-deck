import { useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { computeGlobalDiff, computeItemDiff } from "../controller/DiffEngine";
import type { RoomController } from "../controller/RoomController";
import { filterVisibleGrades } from "../controller/ScoringEngine";
import type {
  GradeRecord,
  RoomSnapshot,
  SubmissionItem,
} from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { MediaViewerPane } from "./MediaViewerPane";

interface DiffViewProps {
  controller: RoomController;
  snapshot: RoomSnapshot;
  selectedItem: SubmissionItem | null;
  judgeName: string;
  isHost: boolean;
  onSelectItem: (item: SubmissionItem) => void;
  onRegradeItem: (item: SubmissionItem) => void;
  onBackToDashboard: () => void;
}

/**
 * Renders either the Global Diff summary table or a Per-Item criterion comparison view.
 *
 * @param props controller, room snapshot, optional selected item, and navigation handlers
 * @returns diff view component
 */
export function DiffView({
  controller,
  snapshot,
  selectedItem,
  judgeName,
  isHost,
  onSelectItem,
  onRegradeItem,
  onBackToDashboard,
}: DiffViewProps): ReactElement {
  const [showMediaPreview, setShowMediaPreview] = useState<boolean>(false);
  const [deleteTarget, setDeleteTarget] = useState<GradeRecord | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const confirmDialogRef = useRef<HTMLDialogElement | null>(null);

  const globalDiffs = useMemo(
    () =>
      computeGlobalDiff(
        snapshot.items,
        snapshot.grades.filter((grade) => {
          const itemGrades = snapshot.grades.filter(
            (candidate) => candidate.itemId === grade.itemId,
          );
          return filterVisibleGrades(
            itemGrades,
            snapshot.config.rules,
            judgeName,
            isHost,
          ).some((visible) => visible.id === grade.id);
        }),
        snapshot.config.rubric,
        snapshot.config.rules,
      ),
    [isHost, judgeName, snapshot],
  );

  const openDeleteDialog = (grade: GradeRecord): void => {
    setDeleteTarget(grade);
    confirmDialogRef.current?.showModal();
  };

  const closeDeleteDialog = (): void => {
    confirmDialogRef.current?.close();
    setDeleteTarget(null);
  };

  const confirmDeleteGrade = async (): Promise<void> => {
    if (deleteTarget === null) {
      return;
    }
    setActionError(null);
    try {
      await controller.deleteGrade(deleteTarget.itemId, deleteTarget.id);
      closeDeleteDialog();
    } catch (error: unknown) {
      setActionError(toErrorMessage(error));
    }
  };

  if (selectedItem === null) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold">Global Score Disagreement</h2>
            <p className="text-sm opacity-75">
              Items with at least two visible reviews sorted by descending total
              score spread.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={onBackToDashboard}
          >
            Back to Dashboard
          </button>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="global-diff-caption"
          className="overflow-x-auto bg-base-100 rounded-box border border-base-300 shadow-sm"
        >
          <table className="table table-zebra">
            <caption
              id="global-diff-caption"
              className="text-left px-4 py-2 font-semibold text-sm"
            >
              Multi-Review Items Sorted by Total Score Spread
            </caption>
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Name</th>
                <th scope="col">Reviews</th>
                <th scope="col">Total Diff</th>
                <th scope="col">Max Criterion Diff</th>
                <th scope="col">Warning</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {globalDiffs.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-center py-6 opacity-70">
                    No items currently have two or more visible reviews.
                  </td>
                </tr>
              )}
              {globalDiffs.map((summary) => (
                <tr key={summary.item.id}>
                  <td className="font-mono text-xs">{summary.item.id}</td>
                  <td>{summary.item.name}</td>
                  <td>{summary.grades.length}</td>
                  <td className="font-mono tabular-nums">
                    {summary.totalDiff}
                  </td>
                  <td className="font-mono tabular-nums">
                    {summary.maxCriterionDiff}
                  </td>
                  <td>
                    {summary.hasTotalDiffWarning ||
                    summary.hasCriterionDiffWarning ? (
                      <span className="badge badge-warning badge-sm">
                        Exceeds Threshold
                      </span>
                    ) : (
                      <span className="badge badge-ghost badge-sm">Normal</span>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-xs btn-primary"
                      onClick={() => {
                        onSelectItem(summary.item);
                      }}
                    >
                      Inspect Diff
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  const itemGrades = filterVisibleGrades(
    snapshot.grades.filter((grade) => grade.itemId === selectedItem.id),
    snapshot.config.rules,
    judgeName,
    isHost,
  );
  const itemDiff = computeItemDiff(
    selectedItem,
    itemGrades,
    snapshot.config.rubric,
    snapshot.config.rules,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-base-100 p-4 rounded-box border border-base-300 shadow-sm">
        <div>
          <h2 className="text-xl font-bold">
            Item Diff: {selectedItem.id} - {selectedItem.name}
          </h2>
          <p className="text-sm opacity-75">
            Total Diff: {itemDiff.totalDiff} | Max Criterion Diff:{" "}
            {itemDiff.maxCriterionDiff}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => {
              setShowMediaPreview((prev) => !prev);
            }}
          >
            {showMediaPreview ? "Hide Media Preview" : "Show Media Preview"}
          </button>
          {snapshot.config.rules.allowRegrading && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                onRegradeItem(selectedItem);
              }}
            >
              Regrade Item
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onBackToDashboard}
          >
            Back to Dashboard
          </button>
        </div>
      </div>

      {actionError !== null && (
        <div role="alert" className="alert alert-error">
          <span>{actionError}</span>
        </div>
      )}

      {showMediaPreview && (
        <div className="bg-base-100 p-4 rounded-box border border-base-300">
          <MediaViewerPane controller={controller} item={selectedItem} />
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {itemGrades.map((grade) => (
          <div
            key={grade.id}
            className="card bg-base-100 border border-base-300 shadow-sm"
          >
            <div className="card-body p-4 gap-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-sm">{grade.judgeName}</h3>
                <span className="badge badge-primary font-mono">
                  {grade.totalScore}
                </span>
              </div>
              <p className="text-xs opacity-70">
                Submitted {new Date(grade.updatedAt).toLocaleString()}
              </p>
              <p className="text-sm bg-base-200 p-2 rounded min-h-12">
                {grade.comment.trim().length > 0
                  ? grade.comment
                  : "No comment provided."}
              </p>
              {isHost && (
                <div className="card-actions justify-end">
                  <button
                    type="button"
                    className="btn btn-xs btn-error btn-outline"
                    onClick={() => {
                      openDeleteDialog(grade);
                    }}
                  >
                    Delete Review
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      <div
        tabIndex={0}
        role="region"
        aria-labelledby="item-diff-caption"
        className="overflow-x-auto bg-base-100 rounded-box border border-base-300 shadow-sm"
      >
        <table className="table table-sm">
          <caption
            id="item-diff-caption"
            className="text-left px-4 py-2 font-semibold text-sm"
          >
            Per-Criterion Score Comparison
          </caption>
          <thead>
            <tr>
              <th scope="col">Criterion</th>
              <th scope="col">Max</th>
              {itemGrades.map((grade) => (
                <th scope="col" key={grade.id}>
                  {grade.judgeName}
                </th>
              ))}
              <th scope="col">Diff</th>
            </tr>
          </thead>
          <tbody>
            {itemDiff.criterionEntries.map((entry) => (
              <tr
                key={entry.criterion.id}
                className={entry.exceedsThreshold ? "bg-warning/20" : undefined}
              >
                <td className="font-medium">{entry.criterion.name}</td>
                <td className="font-mono text-xs">
                  {entry.criterion.maxScore}
                </td>
                {itemGrades.map((grade) => (
                  <td key={grade.id} className="font-mono tabular-nums">
                    {entry.scoresByJudge[grade.judgeName] ?? "-"}
                  </td>
                ))}
                <td className="font-mono font-semibold tabular-nums">
                  {entry.diff}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dialog
        ref={confirmDialogRef}
        aria-labelledby="delete-review-dialog-title"
        className="modal"
      >
        <div className="modal-box">
          <h1 id="delete-review-dialog-title" className="font-bold text-lg">
            Delete Judge Review
          </h1>
          <p className="py-3 text-sm">
            Remove the review submitted by{" "}
            <span className="font-semibold">
              {deleteTarget?.judgeName ?? "this judge"}
            </span>{" "}
            for item {selectedItem.id}? This action cannot be undone.
          </p>
          <div className="modal-action">
            <button
              type="button"
              className="btn btn-ghost"
              autoFocus
              onClick={closeDeleteDialog}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-error"
              onClick={() => {
                void confirmDeleteGrade();
              }}
            >
              Delete Review
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
