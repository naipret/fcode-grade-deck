import { useState, type JSX, type SyntheticEvent } from "react";
import {
  MAX_JUDGES_PER_ITEM,
  MIN_JUDGES_PER_ITEM,
} from "../../config/AppLimits";
import { LOCKED_RULE_SUFFIX, RULE_HELP_TEXT } from "../../config/RuleHelpText";
import type { RoomController } from "../../controller/RoomController";
import { computeRubricMaxTotal } from "../../controller/ScoringEngine";
import type {
  AggregationMode,
  AlertRowHighlightMode,
  AssignmentMode,
  DiffRowHighlightMode,
  ItemLockMode,
  RoomRules,
  RoomSnapshot,
  VisibilityMode,
} from "../../model/DomainTypes";
import { toErrorMessage } from "../../util/GuardHelper";
import { FormFieldHeader } from "../components/FormFieldHeader";
import { TooltipWrapper } from "../components/TooltipWrapper";

/**
 * Props for the Settings management tab.
 */
export interface ManageSettingsTabProps {
  readonly controller: RoomController;
  readonly snapshot: RoomSnapshot;
  readonly isBusy: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onStatusMessage: (message: string) => void;
  readonly onActionError: (message: string) => void;
  readonly onClearFeedback: () => void;
}

/**
 * Renders the editable room rules and configuration form.
 */
export function ManageSettingsTab({
  controller,
  snapshot,
  isBusy,
  onBusyChange,
  onStatusMessage,
  onActionError,
  onClearFeedback,
}: ManageSettingsTabProps): JSX.Element {
  const [judgesPerItem, setJudgesPerItem] = useState(
    String(snapshot.config.rules.judgesPerItem),
  );
  const [assignmentMode, setAssignmentMode] = useState<AssignmentMode>(
    snapshot.config.rules.assignmentMode ?? "random",
  );
  const [itemLockMode, setItemLockMode] = useState<ItemLockMode>(
    snapshot.config.rules.itemLockMode ?? "single",
  );
  const [requireComment, setRequireComment] = useState(
    snapshot.config.rules.requireComment ?? false,
  );
  const [passCutoff, setPassCutoff] = useState(
    String(snapshot.config.rules.passCutoff),
  );
  const [visibility, setVisibility] = useState<VisibilityMode>(
    snapshot.config.rules.visibility,
  );
  const [aggregation, setAggregation] = useState<AggregationMode>(
    snapshot.config.rules.aggregation,
  );
  const [totalDiffThreshold, setTotalDiffThreshold] = useState(
    String(snapshot.config.rules.totalDiffThreshold),
  );
  const [criterionDiffThreshold, setCriterionDiffThreshold] = useState(
    String(snapshot.config.rules.criterionDiffThreshold),
  );
  const [diffRowHighlight, setDiffRowHighlight] =
    useState<DiffRowHighlightMode>(snapshot.config.rules.diffRowHighlight);
  const [alertRowHighlight, setAlertRowHighlight] =
    useState<AlertRowHighlightMode>(snapshot.config.rules.alertRowHighlight);
  const [allowRegrading, setAllowRegrading] = useState(
    snapshot.config.rules.allowRegrading,
  );
  const [allowNegativeScores, setAllowNegativeScores] = useState(
    snapshot.config.rules.allowNegativeScores,
  );
  const [allowBlankScores, setAllowBlankScores] = useState(
    snapshot.config.rules.allowBlankScores ?? false,
  );
  const [isSettingsDirty, setIsSettingsDirty] = useState(false);
  const [syncedRules, setSyncedRules] = useState(snapshot.config.rules);

  if (snapshot.config.rules !== syncedRules) {
    setSyncedRules(snapshot.config.rules);
    if (!isSettingsDirty) {
      const rules = snapshot.config.rules;
      setJudgesPerItem(String(rules.judgesPerItem));
      setAssignmentMode(rules.assignmentMode ?? "random");
      setItemLockMode(rules.itemLockMode ?? "single");
      setRequireComment(rules.requireComment ?? false);
      setPassCutoff(String(rules.passCutoff));
      setVisibility(rules.visibility);
      setAggregation(rules.aggregation);
      setTotalDiffThreshold(String(rules.totalDiffThreshold));
      setCriterionDiffThreshold(String(rules.criterionDiffThreshold));
      setDiffRowHighlight(rules.diffRowHighlight);
      setAlertRowHighlight(rules.alertRowHighlight);
      setAllowRegrading(rules.allowRegrading);
      setAllowNegativeScores(rules.allowNegativeScores);
      setAllowBlankScores(rules.allowBlankScores ?? false);
    }
  }

  const maxPossibleScore = computeRubricMaxTotal(snapshot.config.rubric);

  const handleSaveSettings = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    onClearFeedback();
    const parsedJudgesPerItem = Number(judgesPerItem);
    const parsedCutoff = Number(passCutoff);
    const parsedTotalDiff = Number(totalDiffThreshold);
    const parsedCriterionDiff = Number(criterionDiffThreshold);

    if (
      !Number.isInteger(parsedJudgesPerItem) ||
      parsedJudgesPerItem < MIN_JUDGES_PER_ITEM ||
      parsedJudgesPerItem > MAX_JUDGES_PER_ITEM
    ) {
      onActionError(
        `Target Reviews must be a whole number between ${String(MIN_JUDGES_PER_ITEM)} and ${String(MAX_JUDGES_PER_ITEM)}.`,
      );
      return;
    }
    if (
      Number.isNaN(parsedCutoff) ||
      parsedCutoff < 0 ||
      parsedCutoff > maxPossibleScore
    ) {
      onActionError(
        `Cutoff must be between 0 and ${String(maxPossibleScore)}.`,
      );
      return;
    }
    if (Number.isNaN(parsedTotalDiff) || parsedTotalDiff < 0) {
      onActionError("Total Diff threshold must be 0 or greater.");
      return;
    }
    if (Number.isNaN(parsedCriterionDiff) || parsedCriterionDiff < 0) {
      onActionError("Criterion Diff threshold must be 0 or greater.");
      return;
    }

    onBusyChange(true);
    try {
      const nextRules: RoomRules = {
        ...snapshot.config.rules,
        judgesPerItem: parsedJudgesPerItem,
        assignmentMode,
        itemLockMode,
        requireComment,
        passCutoff: parsedCutoff,
        visibility,
        aggregation: allowBlankScores ? "average" : aggregation,
        totalDiffThreshold: parsedTotalDiff,
        criterionDiffThreshold: parsedCriterionDiff,
        diffRowHighlight,
        alertRowHighlight,
        allowRegrading,
        allowNegativeScores,
        allowBlankScores,
      };
      await controller.updateRules(nextRules);
      setIsSettingsDirty(false);
      onStatusMessage("Room settings saved.");
    } catch (error: unknown) {
      onActionError(toErrorMessage(error));
    } finally {
      onBusyChange(false);
    }
  };

  return (
    <form
      onSubmit={(event) => void handleSaveSettings(event)}
      className="space-y-4"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <h3 className="col-span-full border-b border-base-300 pb-1.5 text-xs font-semibold uppercase tracking-wider text-base-content/70">
          Grading and Scoring
        </h3>
        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-judges"
            label="Target Reviews"
            helpText={RULE_HELP_TEXT.judgesPerItem}
          />
          <input
            id="manage-rule-judges"
            type="number"
            min={MIN_JUDGES_PER_ITEM}
            max={MAX_JUDGES_PER_ITEM}
            step={1}
            className="input input-bordered input-sm w-full"
            value={judgesPerItem}
            onChange={(event) => {
              setJudgesPerItem(event.target.value);
              setIsSettingsDirty(true);
            }}
            required
          />
        </div>
        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-aggregation"
            label="Aggregation"
            helpText={RULE_HELP_TEXT.aggregation}
          />
          <TooltipWrapper
            text={
              allowBlankScores
                ? "Blank scores require Average aggregation."
                : undefined
            }
            className="w-full"
            focusable={allowBlankScores}
          >
            <select
              id="manage-rule-aggregation"
              className="select select-bordered select-sm w-full"
              value={allowBlankScores ? "average" : aggregation}
              disabled={allowBlankScores}
              onChange={(event) => {
                setAggregation(event.target.value as AggregationMode);
                setIsSettingsDirty(true);
              }}
            >
              <option value="average">Average</option>
              <option value="sum">Sum</option>
            </select>
          </TooltipWrapper>
        </div>
        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-visibility"
            label="Visibility"
            helpText={RULE_HELP_TEXT.visibility}
          />
          <select
            id="manage-rule-visibility"
            className="select select-bordered select-sm w-full"
            value={visibility}
            onChange={(event) => {
              setVisibility(event.target.value as VisibilityMode);
              setIsSettingsDirty(true);
            }}
          >
            <option value="public">Public</option>
            <option value="blind">Blind</option>
          </select>
        </div>
        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-assignment"
            label="Assignment"
            helpText={RULE_HELP_TEXT.assignmentMode}
          />
          <select
            id="manage-rule-assignment"
            className="select select-bordered select-sm w-full"
            value={assignmentMode}
            onChange={(event) => {
              setAssignmentMode(event.target.value as AssignmentMode);
              setIsSettingsDirty(true);
            }}
          >
            <option value="random">Random</option>
            <option value="manual">Manual</option>
          </select>
        </div>
        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-cutoff"
            label="Cutoff"
            helpText={RULE_HELP_TEXT.passCutoff}
          />
          <input
            id="manage-rule-cutoff"
            type="number"
            min={0}
            max={maxPossibleScore}
            step="any"
            className="input input-bordered input-sm w-full"
            value={passCutoff}
            onChange={(event) => {
              setPassCutoff(event.target.value);
              setIsSettingsDirty(true);
            }}
            required
          />
        </div>

        <h3 className="col-span-full border-b border-base-300 pb-1.5 pt-2 text-xs font-semibold uppercase tracking-wider text-base-content/70">
          Disagreement Warnings
        </h3>
        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-total-diff"
            label="Total Score Spread"
            helpText={RULE_HELP_TEXT.totalDiffThreshold}
          />
          <input
            id="manage-rule-total-diff"
            type="number"
            min={0}
            step="any"
            className="input input-bordered input-sm w-full"
            value={totalDiffThreshold}
            onChange={(event) => {
              setTotalDiffThreshold(event.target.value);
              setIsSettingsDirty(true);
            }}
            required
          />
        </div>

        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-criterion-diff"
            label="Criterion Spread"
            helpText={RULE_HELP_TEXT.criterionDiffThreshold}
          />
          <input
            id="manage-rule-criterion-diff"
            type="number"
            min={0}
            step="any"
            className="input input-bordered input-sm w-full"
            value={criterionDiffThreshold}
            onChange={(event) => {
              setCriterionDiffThreshold(event.target.value);
              setIsSettingsDirty(true);
            }}
            required
          />
        </div>

        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-diff-row-highlight"
            label="Diff Row Highlight"
            helpText={RULE_HELP_TEXT.diffRowHighlight}
          />
          <select
            id="manage-rule-diff-row-highlight"
            className="select select-bordered select-sm w-full"
            value={diffRowHighlight}
            onChange={(event) => {
              setDiffRowHighlight(event.target.value as DiffRowHighlightMode);
              setIsSettingsDirty(true);
            }}
          >
            <option value="none">None</option>
            <option value="total">Total spread</option>
            <option value="any">Total or criterion</option>
          </select>
        </div>

        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-alert-row-highlight"
            label="Alert Row Highlight"
            helpText={RULE_HELP_TEXT.alertRowHighlight}
          />
          <select
            id="manage-rule-alert-row-highlight"
            className="select select-bordered select-sm w-full"
            value={alertRowHighlight}
            onChange={(event) => {
              setAlertRowHighlight(event.target.value as AlertRowHighlightMode);
              setIsSettingsDirty(true);
            }}
          >
            <option value="none">None</option>
            <option value="disqualified">Disqualified only</option>
            <option value="fail_and_disqualified">Fail and Disqualified</option>
          </select>
        </div>

        <h3 className="col-span-full border-b border-base-300 pb-1.5 pt-2 text-xs font-semibold uppercase tracking-wider text-base-content/70">
          Room Behavior
        </h3>
        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-lock"
            label="Lock Timeout (Seconds)"
            helpText={`${RULE_HELP_TEXT.lockTimeoutSeconds}${LOCKED_RULE_SUFFIX}`}
          />
          <input
            id="manage-rule-lock"
            type="number"
            className="input input-bordered input-sm w-full"
            value={snapshot.config.rules.lockTimeoutSeconds}
            disabled
          />
        </div>
        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-heartbeat"
            label="Heartbeat Interval (Seconds)"
            helpText={`${RULE_HELP_TEXT.heartbeatIntervalSeconds}${LOCKED_RULE_SUFFIX}`}
          />
          <input
            id="manage-rule-heartbeat"
            type="number"
            className="input input-bordered input-sm w-full"
            value={snapshot.config.rules.heartbeatIntervalSeconds}
            disabled
          />
        </div>
        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-regrading"
            label="Regrading"
            helpText={RULE_HELP_TEXT.allowRegrading}
          />
          <select
            id="manage-rule-regrading"
            className="select select-bordered select-sm w-full"
            value={allowRegrading ? "allowed" : "disabled"}
            onChange={(event) => {
              setAllowRegrading(event.target.value === "allowed");
              setIsSettingsDirty(true);
            }}
          >
            <option value="allowed">Allowed</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>

        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-negative"
            label="Negative Scores"
            helpText={RULE_HELP_TEXT.allowNegativeScores}
          />
          <select
            id="manage-rule-negative"
            className="select select-bordered select-sm w-full"
            value={allowNegativeScores ? "allowed" : "disabled"}
            onChange={(event) => {
              setAllowNegativeScores(event.target.value === "allowed");
              setIsSettingsDirty(true);
            }}
          >
            <option value="allowed">Allowed</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>

        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-blank-scores"
            label="Blank Scores"
            helpText={RULE_HELP_TEXT.allowBlankScores}
          />
          <select
            id="manage-rule-blank-scores"
            className="select select-bordered select-sm w-full"
            value={allowBlankScores ? "allowed" : "disabled"}
            onChange={(event) => {
              const allowed = event.target.value === "allowed";
              setAllowBlankScores(allowed);
              if (allowed) {
                setAggregation("average");
              }
              setIsSettingsDirty(true);
            }}
          >
            <option value="disabled">Disallowed</option>
            <option value="allowed">Allowed</option>
          </select>
        </div>

        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-item-lock"
            label="Item Lock"
            helpText={RULE_HELP_TEXT.itemLockMode}
          />
          <select
            id="manage-rule-item-lock"
            className="select select-bordered select-sm w-full"
            value={itemLockMode}
            onChange={(event) => {
              setItemLockMode(event.target.value as ItemLockMode);
              setIsSettingsDirty(true);
            }}
          >
            <option value="single">Single Judge</option>
            <option value="concurrent">Concurrent</option>
          </select>
        </div>

        <div className="form-control">
          <FormFieldHeader
            htmlFor="manage-rule-require-comment"
            label="Comment Requirement"
            helpText={RULE_HELP_TEXT.requireComment}
          />
          <select
            id="manage-rule-require-comment"
            className="select select-bordered select-sm w-full"
            value={requireComment ? "required" : "optional"}
            onChange={(event) => {
              setRequireComment(event.target.value === "required");
              setIsSettingsDirty(true);
            }}
          >
            <option value="optional">Optional</option>
            <option value="required">Required</option>
          </select>
        </div>

        <h3 className="col-span-full border-b border-base-300 pb-1.5 pt-2 text-xs font-semibold uppercase tracking-wider text-base-content/70">
          P2P Connection
        </h3>
        <div className="col-span-full grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div className="form-control">
            <FormFieldHeader
              htmlFor="manage-rule-relays"
              label="Relays"
              helpText={`${RULE_HELP_TEXT.p2pRelays}${LOCKED_RULE_SUFFIX}`}
            />
            <textarea
              id="manage-rule-relays"
              rows={2}
              className="textarea textarea-bordered font-mono text-xs w-full resize-y"
              value={snapshot.config.rules.p2pRelays.join(", ")}
              disabled
            />
          </div>
          <div className="form-control">
            <FormFieldHeader
              htmlFor="manage-rule-ice"
              label="ICE Servers"
              helpText={`${RULE_HELP_TEXT.iceServers}${LOCKED_RULE_SUFFIX}`}
            />
            <textarea
              id="manage-rule-ice"
              rows={2}
              className="textarea textarea-bordered font-mono text-xs w-full resize-y"
              value={JSON.stringify(snapshot.config.rules.iceServers, null, 2)}
              disabled
            />
          </div>
        </div>
      </div>

      <div className="flex justify-end pt-2 border-t border-base-300">
        <TooltipWrapper
          text={!isSettingsDirty && !isBusy ? "No unsaved changes." : undefined}
          focusable={!isSettingsDirty && !isBusy}
        >
          <button
            type="submit"
            className="btn btn-sm btn-primary"
            disabled={isBusy || !isSettingsDirty}
          >
            {isBusy ? "Saving..." : "Save"}
          </button>
        </TooltipWrapper>
      </div>
    </form>
  );
}
