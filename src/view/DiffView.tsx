import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import { computeGlobalDiff, computeItemDiff } from "../controller/DiffEngine";
import type { RoomController } from "../controller/RoomController";
import {
  buildDisambiguatedJudgeLabels,
  filterVisibleGrades,
} from "../controller/ScoringEngine";
import type {
  GradeRecord,
  RoomSnapshot,
  SubmissionItem,
} from "../model/DomainTypes";
import { toErrorMessage } from "../util/GuardHelper";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { MediaViewerPane } from "./MediaViewerPane";

interface DiffViewProps {
  controller: RoomController;
  snapshot: RoomSnapshot;
  selectedItem: SubmissionItem | null;
  judgeName: string;
  judgeId: string;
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
  judgeId,
  isHost,
  onSelectItem,
  onRegradeItem,
  onBackToDashboard,
}: DiffViewProps): ReactElement {
  const [showMediaPreview, setShowMediaPreview] = useState<boolean>(false);
  const [deleteTarget, setDeleteTarget] = useState<GradeRecord | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const gradesByItemId = useMemo(() => {
    const grouped = new Map<string, GradeRecord[]>();
    for (const grade of snapshot.grades) {
      const itemGrades = grouped.get(grade.itemId) ?? [];
      itemGrades.push(grade);
      grouped.set(grade.itemId, itemGrades);
    }
    return grouped;
  }, [snapshot.grades]);

  const visibleGrades = useMemo(() => {
    const visible: GradeRecord[] = [];
    for (const item of snapshot.items) {
      visible.push(
        ...filterVisibleGrades(
          gradesByItemId.get(item.id) ?? [],
          snapshot.config.rules,
          judgeName,
          isHost,
          judgeId,
        ),
      );
    }
    return visible;
  }, [
    gradesByItemId,
    isHost,
    judgeId,
    judgeName,
    snapshot.config.rules,
    snapshot.items,
  ]);

  const globalDiffs = useMemo(
    () =>
      computeGlobalDiff(
        snapshot.items,
        visibleGrades,
        snapshot.config.rubric,
        snapshot.config.rules,
      ),
    [snapshot, visibleGrades],
  );

  const openDeleteDialog = (grade: GradeRecord): void => {
    setDeleteTarget(grade);
  };

  const closeDeleteDialog = (): void => {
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
            <h2 className="text-xl font-bold">Diff</h2>
            <p className="text-xs opacity-70 mt-0.5">
              Items with two or more visible reviews sorted by score spread.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={onBackToDashboard}
          >
            Back
          </button>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="global-diff-caption"
          className="overflow-x-auto bg-base-100 rounded-xl border border-base-300"
        >
          <table className="table table-sm">
            <caption id="global-diff-caption" className="sr-only">
              Multi-review items sorted by total score spread
            </caption>
            <thead className="bg-base-200 text-xs uppercase tracking-wider">
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Name</th>
                <th scope="col">Reviews</th>
                <th scope="col">Total</th>
                <th scope="col">Criterion</th>
                <th scope="col">Status</th>
                <th scope="col" className="text-right">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {globalDiffs.length === 0 && (
                <tr>
                  <td
                    colSpan={7}
                    className="text-center py-8 opacity-70 text-xs"
                  >
                    No items currently have two or more visible reviews.
                  </td>
                </tr>
              )}
              {globalDiffs.map((summary) => (
                <tr key={summary.item.id} className="hover:bg-base-200/60">
                  <td className="font-mono text-xs">{summary.item.id}</td>
                  <td className="max-w-xs truncate" title={summary.item.name}>
                    {summary.item.name}
                  </td>
                  <td className="font-mono">{summary.grades.length}</td>
                  <td className="font-mono tabular-nums">
                    {summary.totalDiff}
                  </td>
                  <td className="font-mono tabular-nums">
                    {summary.maxCriterionDiff}
                  </td>
                  <td>
                    {summary.hasTotalDiffWarning ||
                    summary.hasCriterionDiffWarning ? (
                      <span className="badge badge-secondary badge-xs">
                        Flagged
                      </span>
                    ) : (
                      <span className="badge badge-ghost badge-xs">Normal</span>
                    )}
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      className="btn btn-xs btn-primary"
                      onClick={() => {
                        onSelectItem(summary.item);
                      }}
                    >
                      Compare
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
    judgeId,
  );
  const judgeLabels = buildDisambiguatedJudgeLabels(snapshot.grades);
  const itemDiff = computeItemDiff(
    selectedItem,
    itemGrades,
    snapshot.config.rubric,
    snapshot.config.rules,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-base-100 p-4 rounded-xl border border-base-300">
        <div className="min-w-0">
          <h2
            className="text-lg font-bold truncate"
            title={`${selectedItem.id} · ${selectedItem.name}`}
          >
            {selectedItem.id} · {selectedItem.name}
          </h2>
          <div className="flex flex-wrap items-center gap-2 mt-1">
            <span
              className={`badge badge-xs font-mono ${
                itemDiff.hasTotalDiffWarning ? "badge-secondary" : "badge-ghost"
              }`}
            >
              Total Diff: {itemDiff.totalDiff}
            </span>
            <span className="badge badge-ghost badge-xs font-mono">
              Max Criterion: {itemDiff.maxCriterionDiff}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={() => {
              setShowMediaPreview((prev) => !prev);
            }}
          >
            {showMediaPreview ? "Hide" : "Preview"}
          </button>
          {snapshot.config.rules.allowRegrading && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                onRegradeItem(selectedItem);
              }}
            >
              Regrade
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={onBackToDashboard}
          >
            Back
          </button>
        </div>
      </div>

      {actionError !== null && (
        <div role="alert" className="alert alert-error text-xs">
          <span>{actionError}</span>
        </div>
      )}

      {showMediaPreview && (
        <div className="bg-base-100 p-4 rounded-xl border border-base-300">
          <MediaViewerPane controller={controller} item={selectedItem} />
        </div>
      )}

      <div
        tabIndex={0}
        role="region"
        aria-labelledby="item-diff-caption"
        className="overflow-x-auto bg-base-100 rounded-xl border border-base-300"
      >
        <table className="table table-sm">
          <caption id="item-diff-caption" className="sr-only">
            Criterion score comparison across judges
          </caption>
          <thead className="bg-base-200 text-xs uppercase tracking-wider">
            <tr>
              <th scope="col">Criterion</th>
              {itemGrades.map((grade) => (
                <th key={grade.id} scope="col">
                  {judgeLabels.get(grade.id) ?? grade.judgeName}
                </th>
              ))}
              <th scope="col" className="text-right">
                Spread
              </th>
            </tr>
          </thead>
          <tbody>
            {itemDiff.criterionEntries.map((entry) => (
              <tr
                key={entry.criterion.id}
                className={entry.exceedsThreshold ? "bg-secondary/15" : ""}
              >
                <td className="font-medium">{entry.criterion.name}</td>
                {itemGrades.map((grade) => (
                  <td key={grade.id} className="font-mono tabular-nums">
                    {grade.scores[entry.criterion.id] ?? 0}
                  </td>
                ))}
                <td className="text-right font-mono font-semibold tabular-nums">
                  {entry.diff}
                </td>
              </tr>
            ))}
            <tr className="font-bold border-t-2 border-base-300">
              <td>Total</td>
              {itemGrades.map((grade) => (
                <td key={grade.id} className="font-mono tabular-nums">
                  {grade.totalScore}
                </td>
              ))}
              <td className="text-right font-mono tabular-nums">
                {itemDiff.totalDiff}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {itemGrades.map((grade) => (
          <div
            key={grade.id}
            className="card bg-base-100 border border-base-300"
          >
            <div className="card-body p-4 gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sm truncate">
                  {judgeLabels.get(grade.id) ?? grade.judgeName} (
                  {grade.totalScore})
                </span>
                {isHost && (
                  <button
                    type="button"
                    className="btn btn-xs btn-error btn-outline shrink-0"
                    onClick={() => {
                      openDeleteDialog(grade);
                    }}
                  >
                    Delete
                  </button>
                )}
              </div>
              <p className="text-xs opacity-80 whitespace-pre-wrap">
                {grade.comment.trim().length > 0
                  ? grade.comment
                  : "No comment."}
              </p>
            </div>
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete Review"
        message={`Remove the review submitted by ${deleteTarget?.judgeName ?? ""}?`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          void confirmDeleteGrade();
        }}
        onCancel={closeDeleteDialog}
      />
    </div>
  );
}
