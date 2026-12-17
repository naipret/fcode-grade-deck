import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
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

interface TooltipState {
  readonly left: number;
  readonly top: number;
  readonly placement: "top" | "bottom";
  readonly portalTarget: Element;
  readonly measured: boolean;
}

const VIEWPORT_PADDING_PX = 12;
const TOOLTIP_OFFSET_PX = 8;
const TOP_FLIP_THRESHOLD_PX = 48;

function clampHorizontalPosition(
  centerX: number,
  tooltipWidth: number,
): number {
  const maxLeft = Math.max(
    VIEWPORT_PADDING_PX,
    window.innerWidth - VIEWPORT_PADDING_PX - tooltipWidth,
  );
  const idealLeft = centerX - tooltipWidth / 2;
  return Math.min(Math.max(idealLeft, VIEWPORT_PADDING_PX), maxLeft);
}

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
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const [tooltipState, setTooltipState] = useState<TooltipState | null>(null);

  const trimmedText = text?.trim() ?? "";
  const isOpen = tooltipState !== null && trimmedText.length > 0;

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const handleDismiss = (): void => {
      setTooltipState(null);
    };
    window.addEventListener("scroll", handleDismiss, true);
    window.addEventListener("resize", handleDismiss);
    return (): void => {
      window.removeEventListener("scroll", handleDismiss, true);
      window.removeEventListener("resize", handleDismiss);
    };
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }
    const trigger = triggerRef.current;
    const tooltip = tooltipRef.current;
    if (trigger === null || tooltip === null) {
      return;
    }
    const triggerRect = trigger.getBoundingClientRect();
    const tooltipRect = tooltip.getBoundingClientRect();
    const centerX = triggerRect.left + triggerRect.width / 2;
    const nextLeft = clampHorizontalPosition(centerX, tooltipRect.width);
    const fitsAbove =
      triggerRect.top >=
      tooltipRect.height + TOOLTIP_OFFSET_PX + VIEWPORT_PADDING_PX;
    const nextPlacement: "top" | "bottom" = fitsAbove ? "top" : "bottom";
    const nextTop =
      nextPlacement === "top"
        ? triggerRect.top - TOOLTIP_OFFSET_PX
        : triggerRect.bottom + TOOLTIP_OFFSET_PX;

    setTooltipState((prev) => {
      if (
        prev !== null &&
        prev.measured &&
        prev.left === nextLeft &&
        prev.top === nextTop &&
        prev.placement === nextPlacement
      ) {
        return prev;
      }
      if (prev === null) {
        return null;
      }
      return {
        ...prev,
        left: nextLeft,
        top: nextTop,
        placement: nextPlacement,
        measured: true,
      };
    });
  }, [isOpen, trimmedText]);

  if (trimmedText.length === 0) {
    if (tooltipState !== null) {
      setTooltipState(null);
    }
    return <>{children}</>;
  }

  const openTooltip = (): void => {
    const trigger = triggerRef.current;
    if (trigger === null) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const placement: "top" | "bottom" =
      rect.top < TOP_FLIP_THRESHOLD_PX ? "bottom" : "top";
    const top =
      placement === "top"
        ? rect.top - TOOLTIP_OFFSET_PX
        : rect.bottom + TOOLTIP_OFFSET_PX;
    const portalTarget = trigger.closest("dialog") ?? document.body;
    setTooltipState({
      left: VIEWPORT_PADDING_PX,
      top,
      placement,
      portalTarget,
      measured: false,
    });
  };

  const closeTooltip = (): void => {
    setTooltipState(null);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLSpanElement>): void => {
    if (event.key === "Escape") {
      setTooltipState(null);
    }
  };

  return (
    <>
      <span
        ref={triggerRef}
        className={`inline-flex ${className}`.trim()}
        tabIndex={focusable ? 0 : undefined}
        aria-describedby={isOpen ? tooltipId : undefined}
        onMouseEnter={openTooltip}
        onMouseLeave={closeTooltip}
        onFocus={openTooltip}
        onBlur={closeTooltip}
        onKeyDown={handleKeyDown}
      >
        {children}
      </span>
      {tooltipState !== null &&
        createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            style={{
              position: "fixed",
              left: `${String(tooltipState.left)}px`,
              top: `${String(tooltipState.top)}px`,
              transform:
                tooltipState.placement === "top"
                  ? "translateY(-100%)"
                  : "translateY(0)",
              visibility: tooltipState.measured ? "visible" : "hidden",
            }}
            className="pointer-events-none z-50 w-max max-w-[min(16rem,calc(100vw-1.5rem))] rounded-md bg-neutral px-2.5 py-1.5 text-center text-xs font-normal normal-case tracking-normal text-neutral-content shadow-md"
          >
            {trimmedText}
          </div>,
          tooltipState.portalTarget,
        )}
    </>
  );
}
