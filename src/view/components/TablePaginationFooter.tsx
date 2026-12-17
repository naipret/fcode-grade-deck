import type { ReactElement } from "react";

/**
 * Props for the shared table pagination footer component.
 */
export interface TablePaginationFooterProps {
  readonly totalCount: number;
  readonly currentPage: number;
  readonly pageSize: number;
  readonly itemLabel: string;
  readonly selectId: string;
  readonly onPageChange: (page: number) => void;
  readonly onPageSizeChange: (pageSize: number) => void;
  readonly pageSizeOptions?: readonly number[];
}

const DEFAULT_PAGE_SIZE_OPTIONS: readonly number[] = [25, 50, 100];

/**
 * Renders a consistent pagination summary, row limit selector, and page navigation footer.
 *
 * @param props item counts, active pagination state, and change handlers
 * @returns table pagination footer bar
 */
export function TablePaginationFooter({
  totalCount,
  currentPage,
  pageSize,
  itemLabel,
  selectId,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
}: TablePaginationFooterProps): ReactElement {
  const pageCount = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), pageCount);
  const rangeStart = (safePage - 1) * pageSize + 1;
  const rangeEnd = Math.min(safePage * pageSize, totalCount);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
      <span className="text-base-content/70 tabular-nums">
        {totalCount === 0
          ? `0 ${itemLabel}`
          : `${String(rangeStart)} to ${String(rangeEnd)} of ${String(totalCount)} ${itemLabel}`}
      </span>
      <div className="flex flex-nowrap items-center gap-2 whitespace-nowrap">
        <label htmlFor={selectId} className="text-base-content/70">
          Rows
        </label>
        <select
          id={selectId}
          className="select select-bordered select-xs w-auto min-w-16"
          value={pageSize}
          onChange={(event) => {
            onPageSizeChange(Number(event.target.value));
          }}
        >
          {pageSizeOptions.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
        <span className="tabular-nums">
          Page {safePage} of {pageCount}
        </span>
        <button
          type="button"
          className="btn btn-xs btn-outline"
          disabled={safePage <= 1}
          onClick={() => {
            onPageChange(Math.max(1, safePage - 1));
          }}
        >
          Prev
        </button>
        <button
          type="button"
          className="btn btn-xs btn-outline"
          disabled={safePage >= pageCount}
          onClick={() => {
            onPageChange(Math.min(pageCount, safePage + 1));
          }}
        >
          Next
        </button>
      </div>
    </div>
  );
}
