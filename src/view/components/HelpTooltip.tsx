import type { ReactElement } from "react";
import { HelpCircleIcon } from "./Icons";
import { TooltipWrapper } from "./TooltipWrapper";

interface HelpTooltipProps {
  readonly text: string;
}

/**
 * Renders a compact help icon that reveals a portal-backed explanation tooltip on hover or focus.
 *
 * @param props tooltip text describing the adjacent field
 * @returns accessible tooltip trigger element
 */
export function HelpTooltip({ text }: HelpTooltipProps): ReactElement {
  return (
    <TooltipWrapper text={text} className="items-center">
      <button
        type="button"
        className="inline-flex text-base-content/50 hover:text-base-content cursor-help"
        aria-label={text}
      >
        <HelpCircleIcon className="w-3.5 h-3.5" />
      </button>
    </TooltipWrapper>
  );
}
