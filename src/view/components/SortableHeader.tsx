import type { ReactElement } from "react";
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "./Icons";

/**
 * Sort direction for interactive table column headers.
 */
export type SortDirection = "asc" | "desc";

/**
 * Props for an accessible sortable table column header.
 */
export interface SortableHeaderProps<K extends string> {
  label: string;
  columnKey: K;
  activeKey: K;
  direction: SortDirection;
  onToggle: (key: K) => void;
  className?: string;
}

/**
 * Renders an accessible sortable table column header with aria-sort state.
 *
 * @param props column label, sort key, active sort state, and toggle callback
 * @returns table header cell with interactive sort button
 */
export function SortableHeader<K extends string>({
  label,
  columnKey,
  activeKey,
  direction,
  onToggle,
  className,
}: SortableHeaderProps<K>): ReactElement {
  const isActive = activeKey === columnKey;
  const ariaSort = isActive
    ? direction === "asc"
      ? "ascending"
      : "descending"
    : "none";

  return (
    <th scope="col" aria-sort={ariaSort} className={className}>
      <button
        type="button"
        className="inline-flex items-center gap-1 uppercase hover:text-primary"
        onClick={() => {
          onToggle(columnKey);
        }}
      >
        <span>{label}</span>
        {!isActive ? (
          <ArrowUpDownIcon className="w-3 h-3 opacity-40" />
        ) : direction === "asc" ? (
          <ArrowUpIcon className="w-3 h-3 text-primary" />
        ) : (
          <ArrowDownIcon className="w-3 h-3 text-primary" />
        )}
      </button>
    </th>
  );
}
