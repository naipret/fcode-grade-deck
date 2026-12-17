import type { ReactElement } from "react";
import { TooltipWrapper } from "./TooltipWrapper";

interface ItemGradeActionButtonProps {
  readonly hasExistingGrade: boolean;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly onClick: () => void;
}

/**
 * Renders a fixed-width Grade or Edit primary action button for submission rows.
 *
 * @param props existing grade indicator, disabled state, tooltip text, and click handler
 * @returns grade action button element
 */
export function ItemGradeActionButton({
  hasExistingGrade,
  disabled = false,
  title,
  onClick,
}: ItemGradeActionButtonProps): ReactElement {
  return (
    <TooltipWrapper text={title} focusable={disabled}>
      <button
        type="button"
        className={`btn btn-xs w-14 ${
          hasExistingGrade ? "btn-outline btn-primary" : "btn-primary"
        }`}
        disabled={disabled}
        title={title}
        onClick={onClick}
      >
        {hasExistingGrade ? "Edit" : "Grade"}
      </button>
    </TooltipWrapper>
  );
}
