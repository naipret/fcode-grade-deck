import type { ReactElement } from "react";
import { TooltipWrapper } from "./TooltipWrapper";

interface ReorderButtonsProps {
  readonly itemLabel: string;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly disabled?: boolean;
  readonly blockedReason?: string;
  readonly onMoveUp: () => void;
  readonly onMoveDown: () => void;
}

/**
 * Renders paired up and down row reorder buttons with boundary and filter tooltips.
 *
 * @param props item label, boundary flags, disabled state, optional block reason, and move callbacks
 * @returns inline reorder button pair
 */
export function ReorderButtons({
  itemLabel,
  isFirst,
  isLast,
  disabled = false,
  blockedReason,
  onMoveUp,
  onMoveDown,
}: ReorderButtonsProps): ReactElement {
  const upDisabled = disabled || blockedReason !== undefined || isFirst;
  const downDisabled = disabled || blockedReason !== undefined || isLast;
  const upTitle =
    blockedReason ?? (isFirst ? "Already at the top." : undefined);
  const downTitle =
    blockedReason ?? (isLast ? "Already at the bottom." : undefined);

  return (
    <>
      <TooltipWrapper text={upTitle} focusable={upDisabled}>
        <button
          type="button"
          className="btn btn-xs btn-outline"
          aria-label={`Move ${itemLabel} up`}
          disabled={upDisabled}
          title={upTitle}
          onClick={onMoveUp}
        >
          ↑
        </button>
      </TooltipWrapper>
      <TooltipWrapper text={downTitle} focusable={downDisabled}>
        <button
          type="button"
          className="btn btn-xs btn-outline"
          aria-label={`Move ${itemLabel} down`}
          disabled={downDisabled}
          title={downTitle}
          onClick={onMoveDown}
        >
          ↓
        </button>
      </TooltipWrapper>
    </>
  );
}
