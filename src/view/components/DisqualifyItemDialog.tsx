import { useState, type ReactElement, type SyntheticEvent } from "react";
import { MAX_DISQUALIFY_REASON_LENGTH } from "../../config/AppLimits";
import type { SubmissionItem } from "../../model/DomainTypes";
import { FormFieldHeader } from "./FormFieldHeader";
import { ModalDialog } from "./ModalDialog";
import { TooltipWrapper } from "./TooltipWrapper";

interface DisqualifyItemDialogProps {
  readonly item: SubmissionItem | null;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  readonly onConfirm: (reason: string) => void;
  readonly onClose: () => void;
}

/**
 * Renders a host modal for disqualifying a submission with a required short reason.
 *
 * @param props target item, busy state, error message, and action callbacks
 * @returns disqualification modal dialog
 */
export function DisqualifyItemDialog({
  item,
  busy,
  errorMessage,
  onConfirm,
  onClose,
}: DisqualifyItemDialogProps): ReactElement {
  const [reason, setReason] = useState<string>("");
  const [trackedItemId, setTrackedItemId] = useState<string | null>(null);

  const currentItemId = item?.id ?? null;
  if (currentItemId !== trackedItemId) {
    setTrackedItemId(currentItemId);
    setReason("");
  }

  const trimmedReason = reason.trim();
  const overLimit = reason.length > MAX_DISQUALIFY_REASON_LENGTH;
  const canSubmit = !busy && trimmedReason.length > 0 && !overLimit;
  const disabledReason = busy
    ? "Saving disqualification..."
    : trimmedReason.length === 0
      ? "Enter a reason before disqualifying."
      : overLimit
        ? `Reason cannot exceed ${String(MAX_DISQUALIFY_REASON_LENGTH)} characters.`
        : undefined;

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    onConfirm(trimmedReason);
  };

  return (
    <ModalDialog
      open={item !== null}
      title={item !== null ? `Disqualify ${item.id}` : "Disqualify Submission"}
      subtitle={item?.name}
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        {errorMessage !== null && (
          <div role="alert" className="alert alert-error text-xs">
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="form-control">
          <FormFieldHeader
            htmlFor="disqualify-reason-input"
            label="Reason"
            required
            count={{
              current: reason.length,
              max: MAX_DISQUALIFY_REASON_LENGTH,
            }}
          />
          <textarea
            id="disqualify-reason-input"
            rows={2}
            className={`textarea textarea-bordered w-full text-xs resize-y ${
              overLimit ? "textarea-error" : ""
            }`}
            placeholder="Enter a short reason..."
            value={reason}
            disabled={busy}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            className="btn btn-sm btn-outline"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <TooltipWrapper text={disabledReason} focusable={!canSubmit}>
            <button
              type="submit"
              className="btn btn-sm btn-error"
              disabled={!canSubmit}
            >
              {busy ? "Saving..." : "Disqualify"}
            </button>
          </TooltipWrapper>
        </div>
      </form>
    </ModalDialog>
  );
}
