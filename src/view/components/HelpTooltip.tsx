import type { ReactElement } from "react";
import { HelpCircleIcon } from "./Icons";

interface HelpTooltipProps {
  text: string;
}

/**
 * Renders a compact help icon that reveals an explanation tooltip on hover or focus.
 *
 * @param props tooltip text describing the adjacent field
 * @returns accessible tooltip trigger element
 */
export function HelpTooltip({ text }: HelpTooltipProps): ReactElement {
  return (
    <span
      className="tooltip tooltip-top inline-flex items-center"
      data-tip={text}
    >
      <button
        type="button"
        className="inline-flex text-base-content/50 hover:text-base-content cursor-help"
        aria-label={text}
        title={text}
      >
        <HelpCircleIcon className="w-3.5 h-3.5" />
      </button>
    </span>
  );
}
