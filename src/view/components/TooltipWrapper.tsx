import { useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement, ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Props for the portal-backed floating tooltip wrapper.
 */
export interface TooltipWrapperProps {
  readonly text: string | undefined;
  readonly children: ReactNode;
  readonly className?: string;
  readonly focusable?: boolean;
}

interface TooltipPosition {
  readonly left: number;
  readonly top: number;
  readonly placement: "top" | "bottom";
  readonly portalTarget: Element;
}

const VIEWPORT_PADDING_PX = 12;
const TOOLTIP_OFFSET_PX = 8;
const TOP_FLIP_THRESHOLD_PX = 48;

/**
 * Renders an accessible floating tooltip via portal so overflow containers never clip hover or focus hints.
 *
 * @param props tooltip message, trigger children, optional wrapper class, and keyboard focusability flag
 * @returns wrapped trigger element with floating tooltip portal when active
 */
export function TooltipWrapper({
  text,
  children,
  className = "",
  focusable = false,
}: TooltipWrapperProps): ReactElement {
  const tooltipId = useId();
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const [position, setPosition] = useState<TooltipPosition | null>(null);

  const trimmedText = text?.trim() ?? "";
  if (trimmedText.length === 0) {
    return <>{children}</>;
  }

  const openTooltip = (): void => {
    const trigger = triggerRef.current;
    if (trigger === null) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const clampedLeft = Math.min(
      Math.max(centerX, VIEWPORT_PADDING_PX),
      window.innerWidth - VIEWPORT_PADDING_PX,
    );
    const placement: "top" | "bottom" =
      rect.top < TOP_FLIP_THRESHOLD_PX ? "bottom" : "top";
    const top =
      placement === "top"
        ? rect.top - TOOLTIP_OFFSET_PX
        : rect.bottom + TOOLTIP_OFFSET_PX;
    const portalTarget = trigger.closest("dialog") ?? document.body;
    setPosition({
      left: clampedLeft,
      top,
      placement,
      portalTarget,
    });
  };

  const closeTooltip = (): void => {
    setPosition(null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>): void => {
    if (event.key === "Escape") {
      setPosition(null);
    }
  };

  return (
    <>
      <span
        ref={triggerRef}
        className={`inline-flex ${className}`.trim()}
        tabIndex={focusable ? 0 : undefined}
        aria-describedby={position !== null ? tooltipId : undefined}
        onMouseEnter={openTooltip}
        onMouseLeave={closeTooltip}
        onFocus={openTooltip}
        onBlur={closeTooltip}
        onKeyDown={handleKeyDown}
      >
        {children}
      </span>
      {position !== null &&
        createPortal(
          <div
            id={tooltipId}
            role="tooltip"
            style={{
              position: "fixed",
              left: `${String(position.left)}px`,
              top: `${String(position.top)}px`,
              transform:
                position.placement === "top"
                  ? "translate(-50%, -100%)"
                  : "translate(-50%, 0)",
            }}
            className="pointer-events-none z-50 max-w-64 rounded-md bg-neutral px-2.5 py-1.5 text-center text-xs font-normal normal-case tracking-normal text-neutral-content shadow-md"
          >
            {trimmedText}
          </div>,
          position.portalTarget,
        )}
    </>
  );
}
