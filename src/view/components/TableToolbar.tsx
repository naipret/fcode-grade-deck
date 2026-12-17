import type { ReactElement, ReactNode } from "react";
import { TooltipWrapper } from "./TooltipWrapper";

/**
 * Configuration for the primary Add button inside a table toolbar.
 */
export interface TableToolbarAddConfig {
  readonly label?: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly title?: string;
}

/**
 * Configuration for the search input inside a table toolbar.
 */
export interface TableToolbarSearchConfig {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly ariaLabel: string;
  readonly placeholder?: string;
}

/**
 * Configuration for the refresh button inside a table toolbar.
 */
export interface TableToolbarRefreshConfig {
  readonly onClick: () => void;
  readonly isRefreshing?: boolean;
  readonly disabled?: boolean;
}

interface TableToolbarProps {
  readonly left?: ReactNode;
  readonly rightExtra?: ReactNode;
  readonly addButton?: TableToolbarAddConfig;
  readonly search?: TableToolbarSearchConfig;
  readonly refresh?: TableToolbarRefreshConfig;
}

/**
 * Renders a unified table toolbar with optional left filters and right-aligned Add, Search, and Refresh controls.
 *
 * @param props optional left content, extra right content, add button, search input, and refresh action
 * @returns responsive table toolbar element
 */
export function TableToolbar({
  left,
  rightExtra,
  addButton,
  search,
  refresh,
}: TableToolbarProps): ReactElement {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      {left !== undefined && (
        <div className="flex flex-wrap items-center gap-1.5">{left}</div>
      )}
      <div className="flex flex-wrap items-center gap-2 ml-auto">
        {rightExtra}
        {addButton !== undefined && (
          <TooltipWrapper
            text={addButton.title}
            focusable={addButton.disabled === true}
          >
            <button
              type="button"
              className="btn btn-xs btn-primary"
              disabled={addButton.disabled}
              title={addButton.title}
              onClick={addButton.onClick}
            >
              {addButton.label ?? "Add"}
            </button>
          </TooltipWrapper>
        )}
        {search !== undefined && (
          <input
            type="search"
            placeholder={search.placeholder ?? "Search..."}
            aria-label={search.ariaLabel}
            className="input input-bordered input-xs w-48 sm:w-56"
            value={search.value}
            onChange={(event) => {
              search.onChange(event.target.value);
            }}
          />
        )}
        {refresh !== undefined && (
          <button
            type="button"
            className="btn btn-xs btn-outline"
            disabled={
              refresh.disabled === true || refresh.isRefreshing === true
            }
            onClick={refresh.onClick}
          >
            {refresh.isRefreshing === true ? "Refreshing..." : "Refresh"}
          </button>
        )}
      </div>
    </div>
  );
}
