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
import { HelpTooltip } from "../components/HelpTooltip";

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
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <h3 className="col-span-full border-b border-base-300 pb-1 text-xs font-semibold uppercase text-base-content/70">
          Grading and scoring
        </h3>
        <div className="form-control">
          <label className="label py-1" htmlFor="manage-rule-judges">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Target Reviews
              <HelpTooltip text={RULE_HELP_TEXT.judgesPerItem} />
            </span>
          </label>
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
          <label className="label py-1" htmlFor="manage-rule-aggregation">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Aggregation
              <HelpTooltip text={RULE_HELP_TEXT.aggregation} />
            </span>
          </label>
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
        </div>
        <div className="form-control">
          <label className="label py-1" htmlFor="manage-rule-visibility">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Visibility
              <HelpTooltip text={RULE_HELP_TEXT.visibility} />
            </span>
          </label>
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
          <label className="label py-1" htmlFor="manage-rule-assignment">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Assignment
              <HelpTooltip text={RULE_HELP_TEXT.assignmentMode} />
            </span>
          </label>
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
          <label className="label py-1" htmlFor="manage-rule-cutoff">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Cutoff
              <HelpTooltip text={RULE_HELP_TEXT.passCutoff} />
            </span>
          </label>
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

        <h3 className="col-span-full border-b border-base-300 pb-1 pt-2 text-xs font-semibold uppercase text-base-content/70">
          Disagreement warnings
        </h3>
        <div className="form-control">
          <label className="label py-1" htmlFor="manage-rule-total-diff">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Total score spread
              <HelpTooltip text={RULE_HELP_TEXT.totalDiffThreshold} />
            </span>
          </label>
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
          <label className="label py-1" htmlFor="manage-rule-criterion-diff">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Criterion spread
              <HelpTooltip text={RULE_HELP_TEXT.criterionDiffThreshold} />
            </span>
          </label>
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
          <label
            className="label py-1"
            htmlFor="manage-rule-diff-row-highlight"
          >
            <span className="label-text text-xs inline-flex items-center gap-1">
              Diff Row Highlight
              <HelpTooltip text={RULE_HELP_TEXT.diffRowHighlight} />
            </span>
          </label>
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
          <label
            className="label py-1"
            htmlFor="manage-rule-alert-row-highlight"
          >
            <span className="label-text text-xs inline-flex items-center gap-1">
              Alert Row Highlight
              <HelpTooltip text={RULE_HELP_TEXT.alertRowHighlight} />
            </span>
          </label>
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

        <h3 className="col-span-full border-b border-base-300 pb-1 pt-2 text-xs font-semibold uppercase text-base-content/70">
          Room behavior
        </h3>
        <div className="form-control">
          <label className="label py-1" htmlFor="manage-rule-lock">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Lock timeout (seconds)
              <HelpTooltip
                text={`${RULE_HELP_TEXT.lockTimeoutSeconds}${LOCKED_RULE_SUFFIX}`}
              />
            </span>
          </label>
          <input
            id="manage-rule-lock"
            type="number"
            className="input input-bordered input-sm w-full"
            value={snapshot.config.rules.lockTimeoutSeconds}
            disabled
          />
        </div>
        <div className="form-control">
          <label className="label py-1" htmlFor="manage-rule-heartbeat">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Heartbeat interval (seconds)
              <HelpTooltip
                text={`${RULE_HELP_TEXT.heartbeatIntervalSeconds}${LOCKED_RULE_SUFFIX}`}
              />
            </span>
          </label>
          <input
            id="manage-rule-heartbeat"
            type="number"
            className="input input-bordered input-sm w-full"
            value={snapshot.config.rules.heartbeatIntervalSeconds}
            disabled
          />
        </div>
        <div className="form-control">
          <label className="label py-1" htmlFor="manage-rule-regrading">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Regrading
              <HelpTooltip text={RULE_HELP_TEXT.allowRegrading} />
            </span>
          </label>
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
          <label className="label py-1" htmlFor="manage-rule-negative">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Negative scores
              <HelpTooltip text={RULE_HELP_TEXT.allowNegativeScores} />
            </span>
          </label>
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
          <label className="label py-1" htmlFor="manage-rule-blank-scores">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Blank Scores
              <HelpTooltip text={RULE_HELP_TEXT.allowBlankScores} />
            </span>
          </label>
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
          <label className="label py-1" htmlFor="manage-rule-item-lock">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Item lock
              <HelpTooltip text={RULE_HELP_TEXT.itemLockMode} />
            </span>
          </label>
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
          <label className="label py-1" htmlFor="manage-rule-require-comment">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Comment requirement
              <HelpTooltip text={RULE_HELP_TEXT.requireComment} />
            </span>
          </label>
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

        <h3 className="col-span-full border-b border-base-300 pb-1 pt-2 text-xs font-semibold uppercase text-base-content/70">
          P2P connection
        </h3>
        <div className="form-control">
          <label className="label py-1" htmlFor="manage-rule-relays">
            <span className="label-text text-xs inline-flex items-center gap-1">
              Relays
              <HelpTooltip
                text={`${RULE_HELP_TEXT.p2pRelays}${LOCKED_RULE_SUFFIX}`}
              />
            </span>
          </label>
          <textarea
            id="manage-rule-relays"
            rows={2}
            className="textarea textarea-bordered font-mono text-xs w-full resize-y"
            value={snapshot.config.rules.p2pRelays.join(", ")}
            disabled
          />
        </div>
        <div className="form-control">
          <label className="label py-1" htmlFor="manage-rule-ice">
            <span className="label-text text-xs inline-flex items-center gap-1">
              ICE Servers
              <HelpTooltip
                text={`${RULE_HELP_TEXT.iceServers}${LOCKED_RULE_SUFFIX}`}
              />
            </span>
          </label>
          <textarea
            id="manage-rule-ice"
            rows={2}
            className="textarea textarea-bordered font-mono text-xs w-full resize-y"
            value={JSON.stringify(snapshot.config.rules.iceServers, null, 2)}
            disabled
          />
        </div>
      </div>

      <div className="flex justify-end pt-2 border-t border-base-300">
        <button
          type="submit"
          className="btn btn-sm btn-primary"
          disabled={isBusy}
        >
          {isBusy ? "Saving..." : "Save"}
        </button>
      </div>
    </form>
  );
}
