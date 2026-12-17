import { useState, type JSX, type SyntheticEvent } from "react";
import {
  MAX_JUDGES_PER_ITEM,
  MIN_JUDGES_PER_ITEM,
} from "../../config/AppLimits";
import type { RoomController } from "../../controller/RoomController";
import { computeRubricMaxTotal } from "../../controller/ScoringEngine";
import type { RoomRules, RoomSnapshot } from "../../model/DomainTypes";
import { toErrorMessage } from "../../util/GuardHelper";
import {
  RoomRulesFormFields,
  type RoomRulesFieldValues,
} from "../components/RoomRulesFormFields";
import { TooltipWrapper } from "../components/TooltipWrapper";

/**
 * Props for the Settings management tab.
 */
export interface ManageSettingsTabProps {
  readonly controller: RoomController;
  readonly snapshot: RoomSnapshot;
  readonly isBusy: boolean;
  readonly onBusyChange: (busy: boolean) => void;
  readonly onActionError: (message: string) => void;
  readonly onClearFeedback: () => void;
}

function toFieldValues(rules: RoomRules): RoomRulesFieldValues {
  return {
    judgesPerItem: String(rules.judgesPerItem),
    aggregation: rules.aggregation,
    visibility: rules.visibility,
    assignmentMode: rules.assignmentMode ?? "random",
    passCutoff: String(rules.passCutoff),
    totalDiffThreshold: String(rules.totalDiffThreshold),
    criterionDiffThreshold: String(rules.criterionDiffThreshold),
    diffRowHighlight: rules.diffRowHighlight,
    alertRowHighlight: rules.alertRowHighlight,
    lockTimeoutSeconds: String(rules.lockTimeoutSeconds),
    heartbeatIntervalSeconds: String(rules.heartbeatIntervalSeconds),
    allowRegrading: rules.allowRegrading,
    allowNegativeScores: rules.allowNegativeScores,
    allowBlankScores: rules.allowBlankScores ?? false,
    itemLockMode: rules.itemLockMode ?? "single",
    requireComment: rules.requireComment ?? false,
    p2pRelaysText: rules.p2pRelays.join(", "),
    iceServersText: JSON.stringify(rules.iceServers, null, 2),
  };
}

/**
 * Renders the editable room rules and configuration form using the shared rules grid.
 *
 * @param props controller, synchronized snapshot, busy flag, and error callbacks
 * @returns room settings tab component
 */
export function ManageSettingsTab({
  controller,
  snapshot,
  isBusy,
  onBusyChange,
  onActionError,
  onClearFeedback,
}: ManageSettingsTabProps): JSX.Element {
  const [values, setValues] = useState<RoomRulesFieldValues>(() =>
    toFieldValues(snapshot.config.rules),
  );
  const [isSettingsDirty, setIsSettingsDirty] = useState(false);
  const [syncedRules, setSyncedRules] = useState(snapshot.config.rules);

  if (snapshot.config.rules !== syncedRules) {
    setSyncedRules(snapshot.config.rules);
    if (!isSettingsDirty) {
      setValues(toFieldValues(snapshot.config.rules));
    }
  }

  const maxPossibleScore = computeRubricMaxTotal(snapshot.config.rubric);

  const handleSaveSettings = async (
    event: SyntheticEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    onClearFeedback();
    const parsedJudgesPerItem = Number(values.judgesPerItem);
    const parsedCutoff = Number(values.passCutoff);
    const parsedTotalDiff = Number(values.totalDiffThreshold);
    const parsedCriterionDiff = Number(values.criterionDiffThreshold);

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
        assignmentMode: values.assignmentMode,
        itemLockMode: values.itemLockMode,
        requireComment: values.requireComment,
        passCutoff: parsedCutoff,
        visibility: values.visibility,
        aggregation: values.allowBlankScores ? "average" : values.aggregation,
        totalDiffThreshold: parsedTotalDiff,
        criterionDiffThreshold: parsedCriterionDiff,
        diffRowHighlight: values.diffRowHighlight,
        alertRowHighlight: values.alertRowHighlight,
        allowRegrading: values.allowRegrading,
        allowNegativeScores: values.allowNegativeScores,
        allowBlankScores: values.allowBlankScores,
      };
      await controller.updateRules(nextRules);
      setIsSettingsDirty(false);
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
      <RoomRulesFormFields
        idPrefix="manage-rule"
        values={values}
        maxPossibleScore={maxPossibleScore}
        lockCreationOnlyFields
        onChange={(patch) => {
          setValues((prev) => ({ ...prev, ...patch }));
          setIsSettingsDirty(true);
        }}
      />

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
