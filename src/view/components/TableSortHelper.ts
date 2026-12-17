import type { SortDirection } from "./SortableHeader";

/**
 * Computes the next table sort key and direction following ascending, descending, and reset cycling.
 *
 * @param currentKey active sort column key
 * @param currentDirection active sort direction
 * @param clickedKey column key clicked by the user
 * @param defaultKey default column key restored after descending
 * @param defaultDirection default sort direction restored after descending
 * @returns next sort key and direction pair
 */
export function toggleTableSort<K extends string>(
  currentKey: K,
  currentDirection: SortDirection,
  clickedKey: K,
  defaultKey: K,
  defaultDirection: SortDirection = "asc",
): { key: K; direction: SortDirection } {
  if (currentKey !== clickedKey) {
    return { key: clickedKey, direction: "asc" };
  }
  if (currentDirection === "asc") {
    return { key: clickedKey, direction: "desc" };
  }
  return { key: defaultKey, direction: defaultDirection };
}
