import { useState, type ReactElement, type SyntheticEvent } from "react";
import {
  MAX_CRITERION_CATEGORY_LENGTH,
  MAX_CRITERION_NAME_LENGTH,
  MAX_CRITERION_TEXT_LENGTH,
} from "../../config/AppLimits";
import type { RubricRescaleMode } from "../../model/DomainTypes";
import { FormFieldHeader } from "./FormFieldHeader";
import { ModalDialog } from "./ModalDialog";
import { TooltipWrapper } from "./TooltipWrapper";

/**
 * Editable text values for a criterion form modal.
 */
export interface CriterionFormValues {
  readonly category: string;
  readonly name: string;
  readonly minText: string;
  readonly maxText: string;
  readonly description: string;
  readonly notes: string;
}

/**
 * Validated payload emitted when submitting a criterion form modal.
 */
export interface CriterionFormSubmitPayload {
  readonly category: string;
  readonly name: string;
  readonly minScore: number | null;
  readonly maxScore: number;
  readonly description: string;
  readonly notes: string;
  readonly rescaleMode: RubricRescaleMode;
}

interface CriterionFormModalProps {
  readonly open: boolean;
  readonly mode: "add" | "edit";
  readonly idPrefix: string;
  readonly initialValues: CriterionFormValues;
  readonly boundsLocked?: boolean;
  readonly boundsLockedTooltip?: string;
  readonly hasExistingScores?: boolean;
  readonly originalMinScore?: number | null;
  readonly originalMaxScore?: number;
  readonly isBusy?: boolean;
  readonly externalError?: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (
    payload: CriterionFormSubmitPayload,
  ) => void | Promise<void>;
}

/**
 * Renders a shared Add or Edit Criterion modal with optional inline score rescaling options.
 *
 * @param props modal visibility, mode, field defaults, lock guards, and submit callback
 * @returns criterion modal dialog component
 */
export function CriterionFormModal({
  open,
  mode,
  idPrefix,
  initialValues,
  boundsLocked = false,
  boundsLockedTooltip,
  hasExistingScores = false,
  originalMinScore,
  originalMaxScore,
  isBusy = false,
  externalError = null,
  onClose,
  onSubmit,
}: CriterionFormModalProps): ReactElement {
  const [values, setValues] = useState<CriterionFormValues>(initialValues);
  const [rescaleMode, setRescaleMode] = useState<RubricRescaleMode>("scale");
  const [localError, setLocalError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState<boolean>(open);

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setValues(initialValues);
      setRescaleMode("scale");
      setLocalError(null);
    }
  }

  const parsedMin = parseMinInput(values.minText);
  const parsedMax = parseNumericInput(values.maxText);
  const boundsInverted =
    parsedMin.kind === "valid" &&
    parsedMin.value !== null &&
    parsedMax !== null &&
    parsedMin.value > parsedMax;

  const boundsChanged =
    mode === "edit" &&
    parsedMin.kind === "valid" &&
    parsedMax !== null &&
    (parsedMin.value !== originalMinScore || parsedMax !== originalMaxScore);

  const showRescaleSelector =
    mode === "edit" && !boundsLocked && hasExistingScores && boundsChanged;

  const hasErrors =
    values.name.length > MAX_CRITERION_NAME_LENGTH ||
    values.category.length > MAX_CRITERION_CATEGORY_LENGTH ||
    values.description.length > MAX_CRITERION_TEXT_LENGTH ||
    values.notes.length > MAX_CRITERION_TEXT_LENGTH ||
    parsedMin.kind === "invalid" ||
    parsedMax === null ||
    boundsInverted;

  const displayError = externalError ?? localError;

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setLocalError(null);

    const trimmedName = values.name.trim();
    if (trimmedName.length === 0) {
      setLocalError("Criterion name is required.");
      return;
    }
    if (parsedMin.kind === "invalid") {
      setLocalError("Minimum score must be a valid number or ?.");
      return;
    }
    if (parsedMax === null) {
      setLocalError("Maximum score must be a valid number.");
      return;
    }
    if (parsedMin.value !== null && parsedMin.value > parsedMax) {
      setLocalError("Minimum score cannot exceed maximum score.");
      return;
    }

    void onSubmit({
      category: values.category.trim(),
      name: trimmedName,
      minScore: parsedMin.value,
      maxScore: parsedMax,
      description: values.description.trim(),
      notes: values.notes.trim(),
      rescaleMode,
    });
  };

  return (
    <ModalDialog
      open={open}
      title={mode === "edit" ? "Edit Criterion" : "Add Criterion"}
      onClose={() => {
        if (!isBusy) {
          onClose();
        }
      }}
    >
      {open && (
        <form onSubmit={handleSubmit} className="space-y-3">
          {displayError !== null && (
            <div role="alert" className="alert alert-error text-xs">
              <span>{displayError}</span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="form-control">
              <FormFieldHeader
                htmlFor={`${idPrefix}-category`}
                label="Category"
                count={{
                  current: values.category.length,
                  max: MAX_CRITERION_CATEGORY_LENGTH,
                }}
              />
              <input
                id={`${idPrefix}-category`}
                type="text"
                className={`input input-bordered input-sm w-full ${
                  values.category.length > MAX_CRITERION_CATEGORY_LENGTH
                    ? "input-error"
                    : ""
                }`}
                value={values.category}
                onChange={(event) => {
                  setValues((prev) => ({
                    ...prev,
                    category: event.target.value,
                  }));
                }}
              />
            </div>
            <div className="form-control">
              <FormFieldHeader
                htmlFor={`${idPrefix}-name`}
                label="Name"
                required
                count={{
                  current: values.name.length,
                  max: MAX_CRITERION_NAME_LENGTH,
                }}
              />
              <input
                id={`${idPrefix}-name`}
                type="text"
                className={`input input-bordered input-sm w-full ${
                  values.name.length > MAX_CRITERION_NAME_LENGTH
                    ? "input-error"
                    : ""
                }`}
                value={values.name}
                onChange={(event) => {
                  setValues((prev) => ({ ...prev, name: event.target.value }));
                }}
                required
              />
            </div>
            <div className="form-control">
              <FormFieldHeader
                htmlFor={`${idPrefix}-min`}
                label="Min"
                required
              />
              <TooltipWrapper
                text={boundsLocked ? boundsLockedTooltip : undefined}
                className="w-full"
                focusable={boundsLocked}
              >
                <input
                  id={`${idPrefix}-min`}
                  type="text"
                  inputMode="decimal"
                  disabled={boundsLocked}
                  title={boundsLocked ? boundsLockedTooltip : undefined}
                  className={`input input-bordered input-sm font-mono text-right w-full ${
                    parsedMin.kind === "invalid" || boundsInverted
                      ? "input-error"
                      : ""
                  }`}
                  value={values.minText}
                  onChange={(event) => {
                    const raw = event.target.value.trim();
                    if (
                      raw !== "" &&
                      raw !== "?" &&
                      raw !== "-" &&
                      raw !== "." &&
                      raw !== "-." &&
                      !/^-?\d*\.?\d*$/.test(raw)
                    ) {
                      return;
                    }
                    setValues((prev) => ({ ...prev, minText: raw }));
                  }}
                />
              </TooltipWrapper>
            </div>
            <div className="form-control">
              <FormFieldHeader
                htmlFor={`${idPrefix}-max`}
                label="Max"
                required
              />
              <TooltipWrapper
                text={boundsLocked ? boundsLockedTooltip : undefined}
                className="w-full"
                focusable={boundsLocked}
              >
                <input
                  id={`${idPrefix}-max`}
                  type="text"
                  inputMode="decimal"
                  disabled={boundsLocked}
                  title={boundsLocked ? boundsLockedTooltip : undefined}
                  className={`input input-bordered input-sm font-mono text-right w-full ${
                    parsedMax === null || boundsInverted ? "input-error" : ""
                  }`}
                  value={values.maxText}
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
                    setValues((prev) => ({ ...prev, maxText: raw }));
                  }}
                />
              </TooltipWrapper>
            </div>
          </div>

          {showRescaleSelector && (
            <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 space-y-2">
              <div className="text-xs font-semibold">
                Existing scores found for this criterion
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex items-start gap-2 p-2 rounded-md border border-base-300 bg-base-100 cursor-pointer hover:bg-base-200/50">
                  <input
                    type="radio"
                    name={`${idPrefix}-rescale-mode`}
                    className="radio radio-primary radio-xs mt-0.5"
                    checked={rescaleMode === "scale"}
                    onChange={() => {
                      setRescaleMode("scale");
                    }}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">
                      Scale proportionally
                    </div>
                    <div className="text-[11px] opacity-75">
                      Map existing scores proportionally into the updated
                      bounds.
                    </div>
                  </div>
                </label>
                <label className="flex items-start gap-2 p-2 rounded-md border border-base-300 bg-base-100 cursor-pointer hover:bg-base-200/50">
                  <input
                    type="radio"
                    name={`${idPrefix}-rescale-mode`}
                    className="radio radio-primary radio-xs mt-0.5"
                    checked={rescaleMode === "clamp"}
                    onChange={() => {
                      setRescaleMode("clamp");
                    }}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">
                      Clamp to new bounds
                    </div>
                    <div className="text-[11px] opacity-75">
                      Keep scores unchanged unless they fall outside the new
                      bounds.
                    </div>
                  </div>
                </label>
              </div>
            </div>
          )}

          <div className="form-control">
            <FormFieldHeader
              htmlFor={`${idPrefix}-description`}
              label="Description"
              count={{
                current: values.description.length,
                max: MAX_CRITERION_TEXT_LENGTH,
              }}
            />
            <textarea
              id={`${idPrefix}-description`}
              rows={2}
              className={`textarea textarea-bordered text-xs w-full resize-y ${
                values.description.length > MAX_CRITERION_TEXT_LENGTH
                  ? "textarea-error"
                  : ""
              }`}
              value={values.description}
              onChange={(event) => {
                setValues((prev) => ({
                  ...prev,
                  description: event.target.value,
                }));
              }}
            />
          </div>
          <div className="form-control">
            <FormFieldHeader
              htmlFor={`${idPrefix}-notes`}
              label="Notes"
              count={{
                current: values.notes.length,
                max: MAX_CRITERION_TEXT_LENGTH,
              }}
            />
            <textarea
              id={`${idPrefix}-notes`}
              rows={2}
              className={`textarea textarea-bordered text-xs w-full resize-y ${
                values.notes.length > MAX_CRITERION_TEXT_LENGTH
                  ? "textarea-error"
                  : ""
              }`}
              value={values.notes}
              onChange={(event) => {
                setValues((prev) => ({ ...prev, notes: event.target.value }));
              }}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn btn-sm btn-outline"
              disabled={isBusy}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={isBusy || hasErrors}
            >
              {isBusy ? "Saving..." : mode === "edit" ? "Update" : "Add"}
            </button>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}

function parseMinInput(
  raw: string,
): { kind: "valid"; value: number | null } | { kind: "invalid" } {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "?") {
    return { kind: "valid", value: null };
  }
  const parsed = parseNumericInput(trimmed);
  if (parsed === null) {
    return { kind: "invalid" };
  }
  return { kind: "valid", value: parsed };
}

function parseNumericInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (
    trimmed === "" ||
    trimmed === "-" ||
    trimmed === "." ||
    trimmed === "-."
  ) {
    return null;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}
