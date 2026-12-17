import {
  DEFAULT_ICE_SERVERS,
  DEFAULT_P2P_RELAYS,
} from "../config/DefaultRules";
import { IceServerConfigSchema } from "../model/DomainSchemas";
import type { IceServerConfig, RoomRules } from "../model/DomainTypes";
import { z } from "zod";

const P2PNetworkConfigSchema = z.object({
  p2pRelays: z.array(z.string().min(1)),
  iceServers: z.array(IceServerConfigSchema),
});

export interface P2PNetworkConfig {
  p2pRelays: string[];
  iceServers: IceServerConfig[];
}

/**
 * Active section within a room workspace hash route.
 */
export type RoomRouteSection = "dashboard" | "diff" | "manage" | "grade";

/**
 * Parsed hash route variants supported by the application.
 */
export type AppRoute =
  | { name: "home" }
  | { name: "create" }
  | {
      name: "room";
      roomId: string;
      section: RoomRouteSection;
      itemId?: string;
      rawQuery?: string;
      networkConfig?: P2PNetworkConfig;
    };

/**
 * Parses window.location.hash into a strongly typed AppRoute.
 *
 * @param hash raw location hash string
 * @returns matched AppRoute object
 */
export function parseAppHash(hash: string): AppRoute {
  const normalized = hash.replace(/^#/, "");
  if (normalized === "/create" || normalized === "/host") {
    return { name: "create" };
  }
  const roomMatch =
    /^\/room\/([^/?#]+)(?:\/(diff|manage|grade)(?:\/([^/?#]+))?)?(?:\?([^#]*))?/.exec(
      normalized,
    );
  if (roomMatch?.[1] !== undefined) {
    const rawQuery = roomMatch[4] ?? "";
    const configValue = new URLSearchParams(rawQuery).get("cfg");
    const networkConfig =
      configValue === null ? null : decodeP2PNetworkConfig(configValue);
    const rawSection = roomMatch[2];
    const rawItemId = roomMatch[3];
    const section: RoomRouteSection =
      rawSection === "diff"
        ? "diff"
        : rawSection === "manage"
          ? "manage"
          : rawSection === "grade" && rawItemId !== undefined
            ? "grade"
            : "dashboard";
    const itemId =
      (section === "diff" || section === "grade") && rawItemId !== undefined
        ? decodeURIComponent(rawItemId)
        : undefined;
    return {
      name: "room",
      roomId: decodeURIComponent(roomMatch[1]),
      section,
      ...(itemId !== undefined ? { itemId } : {}),
      ...(rawQuery.length > 0 ? { rawQuery } : {}),
      ...(networkConfig !== null ? { networkConfig } : {}),
    };
  }
  return { name: "home" };
}

/**
 * Builds a room workspace hash path while preserving optional item targets and query parameters.
 *
 * @param roomId room identifier
 * @param section target workspace section
 * @param itemId optional item identifier for diff or grade routes
 * @param rawQuery optional raw query string without leading question mark
 * @returns route path beginning with slash
 */
export function buildRoomHash(
  roomId: string,
  section: RoomRouteSection,
  itemId?: string,
  rawQuery?: string,
): string {
  const base = `/room/${encodeURIComponent(roomId)}`;
  const path =
    section === "dashboard"
      ? base
      : itemId !== undefined
        ? `${base}/${section}/${encodeURIComponent(itemId)}`
        : `${base}/${section}`;
  if (rawQuery !== undefined && rawQuery.length > 0) {
    return `${path}?${rawQuery}`;
  }
  return path;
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
export function buildShareableRoomUrl(
  roomId: string,
  rules?: RoomRules,
): string {
  const cleanOrigin = `${window.location.origin}${window.location.pathname}`;
  const baseUrl = `${cleanOrigin}#/room/${encodeURIComponent(roomId)}`;
  if (rules === undefined || isDefaultNetworkConfig(rules)) {
    return baseUrl;
  }
  const config = encodeP2PNetworkConfig(rules);
  return `${baseUrl}?cfg=${encodeURIComponent(config)}`;
}

/**
 * Encodes relay and ICE settings as compact Base64URL JSON.
 *
 * @param config relay and ICE configuration
 * @returns unpadded Base64URL string
 */
export function encodeP2PNetworkConfig(config: P2PNetworkConfig): string {
  const bytes = new TextEncoder().encode(JSON.stringify(config));
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join(
    "",
  );
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/**
 * Decodes and validates a Base64URL relay and ICE configuration.
 *
 * @param encoded encoded configuration
 * @returns validated network config or null when invalid
 */
export function decodeP2PNetworkConfig(
  encoded: string,
): P2PNetworkConfig | null {
  try {
    const base64 = encoded.replaceAll("-", "+").replaceAll("_", "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const bytes = Uint8Array.from(atob(padded), (character) =>
      character.charCodeAt(0),
    );
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const result = P2PNetworkConfigSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/**
 * Reads network settings from a shared URL, cfg token, or JSON object.
 *
 * @param input pasted link, encoded config, or JSON text
 * @returns validated network config or null when no valid config is present
 */
export function parseP2PNetworkConfigInput(
  input: string,
): P2PNetworkConfig | null {
  const value = input.trim();
  if (value.length === 0) {
    return null;
  }
  const cfgMatch = /(?:[?&]|^)cfg=([^&#\s]+)/.exec(value);
  if (cfgMatch?.[1] !== undefined) {
    try {
      return decodeP2PNetworkConfig(decodeURIComponent(cfgMatch[1]));
    } catch {
      return null;
    }
  }
  if (/#\/room\/[^/?#]+(?:$|[?&#])/.test(value)) {
    return {
      p2pRelays: [...DEFAULT_P2P_RELAYS],
      iceServers: DEFAULT_ICE_SERVERS.map((entry) => ({
        urls: Array.isArray(entry.urls) ? [...entry.urls] : entry.urls,
        ...(entry.username !== undefined ? { username: entry.username } : {}),
        ...(entry.credential !== undefined
          ? { credential: entry.credential }
          : {}),
      })),
    };
  }
  try {
    const parsed: unknown = JSON.parse(value);
    const result = P2PNetworkConfigSchema.safeParse(parsed);
    if (result.success) {
      return result.data;
    }
  } catch {
    return decodeP2PNetworkConfig(value.replace(/^cfg=/, ""));
  }
  return null;
}

function isDefaultNetworkConfig(rules: RoomRules): boolean {
  return (
    (rules.p2pRelays.length === 0 ||
      JSON.stringify(rules.p2pRelays) === JSON.stringify(DEFAULT_P2P_RELAYS)) &&
    JSON.stringify(rules.iceServers) === JSON.stringify(DEFAULT_ICE_SERVERS)
  );
}
