import { RoomRulesSchema } from "../model/DomainSchemas";
import type { IceServerConfig, RoomRules } from "../model/DomainTypes";

/**
 * Default public Nostr relays used by Trystero WebRTC signaling. A wide set keeps peers able to meet when some relays reject or block connections.
 */
export const DEFAULT_P2P_RELAYS: readonly string[] = [
  "wss://nos.lol",
  "wss://relay.damus.io",
  "wss://bucket.coracle.social",
  "wss://no.str.cr",
  "wss://fanfares.nostr1.com",
  "wss://relay.primal.net",
  "wss://nostr.azzamo.net",
  "wss://relay.nostr.net",
];

/**
 * Default public STUN servers for WebRTC NAT traversal.
 */
export const DEFAULT_ICE_SERVERS: readonly IceServerConfig[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

/**
 * Default operational room rules applied when initializing a new room.
 *
 * @returns a fresh RoomRules object with standard defaults
 */
export function createDefaultRoomRules(): RoomRules {
  return {
    judgesPerItem: 2,
    aggregation: "average",
    visibility: "public",
    allowRegrading: true,
    totalDiffThreshold: 15,
    criterionDiffThreshold: 5,
    diffRowHighlight: "any",
    alertRowHighlight: "disqualified",
    passCutoff: 50,
    allowNegativeScores: true,
    allowBlankScores: false,
    lockTimeoutSeconds: 180,
    heartbeatIntervalSeconds: 60,
    gradingLocked: false,
    assignmentMode: "random",
    itemLockMode: "single",
    requireComment: false,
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

/**
 * Serializes room rules into formatted JSON text for export.
 *
 * @param rules the room rules object to serialize
 * @returns formatted JSON string
 */
export function serializeRoomRules(rules: RoomRules): string {
  return JSON.stringify(rules, null, 2);
}

/**
 * Parses and validates a JSON string into a RoomRules configuration.
 *
 * @param jsonText raw JSON text imported by the host
 * @returns validated RoomRules instance
 * @throws Error when JSON syntax or schema validation fails
 */
export function parseRoomRulesJson(jsonText: string): RoomRules {
  const parsed: unknown = JSON.parse(jsonText);
  return RoomRulesSchema.parse(parsed);
}
