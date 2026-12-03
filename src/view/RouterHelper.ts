/**
 * Parsed hash route variants supported by the application.
 */
export type AppRoute =
  { name: "home" } | { name: "host" } | { name: "room"; roomId: string };

/**
 * Parses window.location.hash into a strongly typed AppRoute.
 *
 * @param hash raw location hash string
 * @returns matched AppRoute object
 */
export function parseAppHash(hash: string): AppRoute {
  const normalized = hash.replace(/^#/, "");
  if (normalized === "/host") {
    return { name: "host" };
  }
  const roomMatch = /^\/room\/([^/?#]+)/.exec(normalized);
  if (roomMatch?.[1] !== undefined) {
    return { name: "room", roomId: decodeURIComponent(roomMatch[1]) };
  }
  return { name: "home" };
}

/**
 * Navigates to a hash route using window.location.hash.
 *
 * @param path route path beginning with slash
 */
export function navigateToHash(path: string): void {
  window.location.hash = `#${path}`;
}

/**
 * Builds the shareable absolute room URL for judges.
 *
 * @param roomId room identifier
 * @returns full shareable URL including hash route
 */
export function buildShareableRoomUrl(roomId: string): string {
  const cleanOrigin = `${window.location.origin}${window.location.pathname}`;
  return `${cleanOrigin}#/room/${encodeURIComponent(roomId)}`;
}
