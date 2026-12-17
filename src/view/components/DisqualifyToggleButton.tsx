import type { ReactElement } from "react";
import { TooltipWrapper } from "./TooltipWrapper";

interface DisqualifyToggleButtonProps {
  readonly isDisqualified: boolean;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly onClick: () => void;
}

/**
 * Renders a fixed-width Disq or Undo action button for disqualifying or restoring a submission.
 *
 * @param props disqualification state, disabled flag, tooltip text, and click handler
 * @returns disqualify toggle button element
 */
export function DisqualifyToggleButton({
  isDisqualified,
  disabled = false,
  title,
  onClick,
}: DisqualifyToggleButtonProps): ReactElement {
  return (
    <TooltipWrapper text={title} focusable={disabled}>
      <button
        type="button"
        className={`btn btn-xs btn-outline w-14 ${
          isDisqualified ? "" : "btn-error"
        }`}
        disabled={disabled}
        title={title}
        onClick={onClick}
      >
        {isDisqualified ? "Undo" : "Disq"}
      </button>
    </TooltipWrapper>
  );
}
