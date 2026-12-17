import type { ReactElement } from "react";
import {
  MAX_HEARTBEAT_INTERVAL_SECONDS,
  MAX_JUDGES_PER_ITEM,
  MAX_LOCK_TIMEOUT_SECONDS,
  MIN_HEARTBEAT_INTERVAL_SECONDS,
  MIN_JUDGES_PER_ITEM,
  MIN_LOCK_TIMEOUT_SECONDS,
} from "../../config/AppLimits";
import { LOCKED_RULE_SUFFIX, RULE_HELP_TEXT } from "../../config/RuleHelpText";
import type {
  AggregationMode,
  AlertRowHighlightMode,
  AssignmentMode,
  DiffRowHighlightMode,
  ItemLockMode,
  VisibilityMode,
} from "../../model/DomainTypes";
import { FormFieldHeader } from "./FormFieldHeader";
import { TooltipWrapper } from "./TooltipWrapper";

/**
 * Form field values backing the shared room rules configuration grid.
 */
export interface RoomRulesFieldValues {
  readonly judgesPerItem: string;
  readonly aggregation: AggregationMode;
  readonly visibility: VisibilityMode;
  readonly assignmentMode: AssignmentMode;
  readonly passCutoff: string;
  readonly totalDiffThreshold: string;
  readonly criterionDiffThreshold: string;
  readonly diffRowHighlight: DiffRowHighlightMode;
  readonly alertRowHighlight: AlertRowHighlightMode;
  readonly lockTimeoutSeconds: string;
  readonly heartbeatIntervalSeconds: string;
  readonly allowRegrading: boolean;
  readonly allowNegativeScores: boolean;
  readonly allowBlankScores: boolean;
  readonly itemLockMode: ItemLockMode;
  readonly requireComment: boolean;
  readonly p2pRelaysText: string;
  readonly iceServersText: string;
}

interface RoomRulesFormFieldsProps {
  readonly idPrefix: string;
  readonly values: RoomRulesFieldValues;
  readonly maxPossibleScore: number;
  readonly lockCreationOnlyFields?: boolean;
  readonly onChange: (patch: Partial<RoomRulesFieldValues>) => void;
}

/**
 * Renders the shared room rules configuration grid consumed by Create Room and Manage Rules.
 *
 * @param props field ID prefix, current form values, rubric maximum score, lock mode, and change handler
 * @returns responsive grid of room configuration controls
 */
export function RoomRulesFormFields({
  idPrefix,
  values,
  maxPossibleScore,
  lockCreationOnlyFields = false,
  onChange,
}: RoomRulesFormFieldsProps): ReactElement {
  const lockedSuffix = lockCreationOnlyFields ? LOCKED_RULE_SUFFIX : "";

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
      <h3 className="col-span-full border-b border-base-300 pb-1.5 text-xs font-semibold uppercase tracking-wider text-base-content/70">
        Grading and Scoring
      </h3>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-judges`}
          label="Target Reviews"
          helpText={RULE_HELP_TEXT.judgesPerItem}
        />
        <input
          id={`${idPrefix}-judges`}
          type="number"
          min={MIN_JUDGES_PER_ITEM}
          max={MAX_JUDGES_PER_ITEM}
          step={1}
          className="input input-bordered input-sm w-full"
          value={values.judgesPerItem}
          onChange={(event) => {
            onChange({ judgesPerItem: event.target.value });
          }}
          required
        />
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-aggregation`}
          label="Aggregation"
          helpText={RULE_HELP_TEXT.aggregation}
        />
        <TooltipWrapper
          text={
            values.allowBlankScores
              ? "Blank scores require Average aggregation."
              : undefined
          }
          className="w-full"
          focusable={values.allowBlankScores}
        >
          <select
            id={`${idPrefix}-aggregation`}
            className="select select-bordered select-sm w-full"
            value={values.allowBlankScores ? "average" : values.aggregation}
            disabled={values.allowBlankScores}
            onChange={(event) => {
              onChange({
                aggregation: event.target.value as AggregationMode,
              });
            }}
          >
            <option value="average">Average</option>
            <option value="sum">Sum</option>
          </select>
        </TooltipWrapper>
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-visibility`}
          label="Visibility"
          helpText={RULE_HELP_TEXT.visibility}
        />
        <select
          id={`${idPrefix}-visibility`}
          className="select select-bordered select-sm w-full"
          value={values.visibility}
          onChange={(event) => {
            onChange({ visibility: event.target.value as VisibilityMode });
          }}
        >
          <option value="public">Public</option>
          <option value="blind">Blind</option>
        </select>
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-assignment`}
          label="Assignment"
          helpText={RULE_HELP_TEXT.assignmentMode}
        />
        <select
          id={`${idPrefix}-assignment`}
          className="select select-bordered select-sm w-full"
          value={values.assignmentMode}
          onChange={(event) => {
            onChange({
              assignmentMode: event.target.value as AssignmentMode,
            });
          }}
        >
          <option value="random">Random</option>
          <option value="manual">Manual</option>
        </select>
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-cutoff`}
          label="Cutoff"
          helpText={RULE_HELP_TEXT.passCutoff}
        />
        <input
          id={`${idPrefix}-cutoff`}
          type="number"
          min={0}
          max={maxPossibleScore}
          step="any"
          className="input input-bordered input-sm w-full"
          value={values.passCutoff}
          onChange={(event) => {
            onChange({ passCutoff: event.target.value });
          }}
          required
        />
      </div>

      <h3 className="col-span-full border-b border-base-300 pb-1.5 pt-2 text-xs font-semibold uppercase tracking-wider text-base-content/70">
        Disagreement Warnings
      </h3>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-total-diff`}
          label="Total Diff Threshold"
          helpText={RULE_HELP_TEXT.totalDiffThreshold}
        />
        <input
          id={`${idPrefix}-total-diff`}
          type="number"
          min={0}
          step="any"
          className="input input-bordered input-sm w-full"
          value={values.totalDiffThreshold}
          onChange={(event) => {
            onChange({ totalDiffThreshold: event.target.value });
          }}
          required
        />
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-criterion-diff`}
          label="Criterion Diff Threshold"
          helpText={RULE_HELP_TEXT.criterionDiffThreshold}
        />
        <input
          id={`${idPrefix}-criterion-diff`}
          type="number"
          min={0}
          step="any"
          className="input input-bordered input-sm w-full"
          value={values.criterionDiffThreshold}
          onChange={(event) => {
            onChange({ criterionDiffThreshold: event.target.value });
          }}
          required
        />
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-diff-row-highlight`}
          label="Diff Row Highlight"
          helpText={RULE_HELP_TEXT.diffRowHighlight}
        />
        <select
          id={`${idPrefix}-diff-row-highlight`}
          className="select select-bordered select-sm w-full"
          value={values.diffRowHighlight}
          onChange={(event) => {
            onChange({
              diffRowHighlight: event.target.value as DiffRowHighlightMode,
            });
          }}
        >
          <option value="none">None</option>
          <option value="total">Total diff</option>
          <option value="any">Total or criterion</option>
        </select>
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-alert-row-highlight`}
          label="Alert Row Highlight"
          helpText={RULE_HELP_TEXT.alertRowHighlight}
        />
        <select
          id={`${idPrefix}-alert-row-highlight`}
          className="select select-bordered select-sm w-full"
          value={values.alertRowHighlight}
          onChange={(event) => {
            onChange({
              alertRowHighlight: event.target.value as AlertRowHighlightMode,
            });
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
          htmlFor={`${idPrefix}-lock`}
          label="Lock Timeout (Seconds)"
          helpText={`${RULE_HELP_TEXT.lockTimeoutSeconds}${lockedSuffix}`}
        />
        <input
          id={`${idPrefix}-lock`}
          type="number"
          min={MIN_LOCK_TIMEOUT_SECONDS}
          max={MAX_LOCK_TIMEOUT_SECONDS}
          step={1}
          className="input input-bordered input-sm w-full"
          value={values.lockTimeoutSeconds}
          disabled={lockCreationOnlyFields}
          onChange={(event) => {
            onChange({ lockTimeoutSeconds: event.target.value });
          }}
          required
        />
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-heartbeat`}
          label="Heartbeat Interval (Seconds)"
          helpText={`${RULE_HELP_TEXT.heartbeatIntervalSeconds}${lockedSuffix}`}
        />
        <input
          id={`${idPrefix}-heartbeat`}
          type="number"
          min={MIN_HEARTBEAT_INTERVAL_SECONDS}
          max={MAX_HEARTBEAT_INTERVAL_SECONDS}
          step={1}
          className="input input-bordered input-sm w-full"
          value={values.heartbeatIntervalSeconds}
          disabled={lockCreationOnlyFields}
          onChange={(event) => {
            onChange({ heartbeatIntervalSeconds: event.target.value });
          }}
          required
        />
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-regrading`}
          label="Regrading"
          helpText={RULE_HELP_TEXT.allowRegrading}
        />
        <select
          id={`${idPrefix}-regrading`}
          className="select select-bordered select-sm w-full"
          value={values.allowRegrading ? "allowed" : "disabled"}
          onChange={(event) => {
            onChange({ allowRegrading: event.target.value === "allowed" });
          }}
        >
          <option value="allowed">Allowed</option>
          <option value="disabled">Disabled</option>
        </select>
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-negative`}
          label="Negative Scores"
          helpText={RULE_HELP_TEXT.allowNegativeScores}
        />
        <select
          id={`${idPrefix}-negative`}
          className="select select-bordered select-sm w-full"
          value={values.allowNegativeScores ? "allowed" : "disabled"}
          onChange={(event) => {
            onChange({
              allowNegativeScores: event.target.value === "allowed",
            });
          }}
        >
          <option value="allowed">Allowed</option>
          <option value="disabled">Disabled</option>
        </select>
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-blank-scores`}
          label="Blank Scores"
          helpText={RULE_HELP_TEXT.allowBlankScores}
        />
        <select
          id={`${idPrefix}-blank-scores`}
          className="select select-bordered select-sm w-full"
          value={values.allowBlankScores ? "allowed" : "disabled"}
          onChange={(event) => {
            const allowed = event.target.value === "allowed";
            onChange({
              allowBlankScores: allowed,
              ...(allowed ? { aggregation: "average" } : {}),
            });
          }}
        >
          <option value="disabled">Disallowed</option>
          <option value="allowed">Allowed</option>
        </select>
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-item-lock`}
          label="Item Lock"
          helpText={RULE_HELP_TEXT.itemLockMode}
        />
        <select
          id={`${idPrefix}-item-lock`}
          className="select select-bordered select-sm w-full"
          value={values.itemLockMode}
          onChange={(event) => {
            onChange({ itemLockMode: event.target.value as ItemLockMode });
          }}
        >
          <option value="single">Single Judge</option>
          <option value="concurrent">Concurrent</option>
        </select>
      </div>
      <div className="form-control">
        <FormFieldHeader
          htmlFor={`${idPrefix}-require-comment`}
          label="Comment Requirement"
          helpText={RULE_HELP_TEXT.requireComment}
        />
        <select
          id={`${idPrefix}-require-comment`}
          className="select select-bordered select-sm w-full"
          value={values.requireComment ? "required" : "optional"}
          onChange={(event) => {
            onChange({ requireComment: event.target.value === "required" });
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
            htmlFor={`${idPrefix}-relays`}
            label="Relays"
            helpText={`${RULE_HELP_TEXT.p2pRelays}${lockedSuffix}`}
          />
          <textarea
            id={`${idPrefix}-relays`}
            rows={2}
            className="textarea textarea-bordered font-mono text-xs w-full resize-y"
            value={values.p2pRelaysText}
            disabled={lockCreationOnlyFields}
            onChange={(event) => {
              onChange({ p2pRelaysText: event.target.value });
            }}
          />
        </div>
        <div className="form-control">
          <FormFieldHeader
            htmlFor={`${idPrefix}-ice`}
            label="ICE Servers"
            helpText={`${RULE_HELP_TEXT.iceServers}${lockedSuffix}`}
          />
          <textarea
            id={`${idPrefix}-ice`}
            rows={2}
            className="textarea textarea-bordered font-mono text-xs w-full resize-y"
            value={values.iceServersText}
            disabled={lockCreationOnlyFields}
            onChange={(event) => {
              onChange({ iceServersText: event.target.value });
            }}
          />
        </div>
      </div>
    </div>
  );
}
