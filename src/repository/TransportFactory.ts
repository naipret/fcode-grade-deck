import type { TransportMode } from "../model/DomainTypes";
import type { IRoomTransport } from "./IRoomTransport";

const DEFAULT_HEALTH_TIMEOUT_MS = 5000;

/**
 * Checks whether the current HTML document carries the LocalServer transport meta tag.
 *
 * @returns true when the document declares the HTTP server transport hint
 */
export function hasServerTransportMeta(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  const meta = document.querySelector('meta[name="grade-deck-transport"]');
  return meta?.getAttribute("content")?.trim().toLowerCase() === "http";
}

/**
 * Probes GET /api/health to detect whether a localhost Node.js server is serving the app.
 *
 * @param baseUrl optional origin prefix
 * @param timeoutMs abort timeout in milliseconds
 * @returns true when the HTTP server health endpoint responds ok
 */
export async function probeLocalServerHealth(
  baseUrl = "",
  timeoutMs = DEFAULT_HEALTH_TIMEOUT_MS,
): Promise<boolean> {
  if (typeof fetch !== "function") {
    return false;
  }
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(`${normalizedBase}/api/health`, {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    });
    if (!response.ok) {
      return false;
    }
    const payload = (await response.json()) as { ok?: unknown };
    return payload.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Selects and instantiates the appropriate IRoomTransport backend.
 *
 * @param preferredMode optional explicit mode override; auto-detects when omitted
 * @param baseUrl optional HTTP base URL when using HttpRoomTransport
 * @returns initialized TransportMode and IRoomTransport instance
 */
export async function createTransport(
  preferredMode?: TransportMode,
  baseUrl = "",
): Promise<{
  mode: TransportMode;
  transport: IRoomTransport;
  serverAvailable: boolean;
}> {
  const serverHinted = baseUrl.length === 0 && hasServerTransportMeta();
  const serverAvailable = serverHinted
    ? true
    : await probeLocalServerHealth(baseUrl);
  const mode = preferredMode ?? (serverAvailable ? "http" : "p2p");
  if (mode === "http") {
    const { HttpRoomTransport } = await import("./HttpRoomTransport");
    return {
      mode: "http",
      transport: new HttpRoomTransport({ baseUrl }),
      serverAvailable,
    };
  }
  const [{ P2PRoomTransport }, { IndexedDBStore }] = await Promise.all([
    import("./P2PRoomTransport"),
    import("./IndexedDBStore"),
  ]);
  return {
    mode: "p2p",
    transport: new P2PRoomTransport({ store: new IndexedDBStore() }),
    serverAvailable,
  };
}
