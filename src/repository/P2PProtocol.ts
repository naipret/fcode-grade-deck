import { z } from "zod";
import type {
  IceServerConfig,
  OnlineJudgePresence,
  RoomSnapshot,
  Rubric,
} from "../model/DomainTypes";
import {
  GradeRecordSchema,
  ItemLockSchema,
  OnlineJudgePresenceSchema,
  RoomRulesSchema,
  RoomSnapshotSchema,
  RubricSchema,
  SubmissionItemSchema,
} from "../model/DomainSchemas";

/**
 * Fixed chunk size of 64 KB used for WebRTC DataChannel media streaming.
 */
export const P2P_MEDIA_CHUNK_BYTES = 65536;

/**
 * Application namespace prefix shared across all Trystero rooms.
 */
export const P2P_APP_ID = "grade-deck-v2";

/**
 * JSON-compatible payload constraint used across P2P signaling messages.
 */
export type P2PJsonValue =
  | null
  | string
  | number
  | boolean
  | P2PJsonValue[]
  | { [key: string]: P2PJsonValue };

/**
 * Binary or structured payload supported by P2P action channels.
 */
export type P2PDataPayload = P2PJsonValue | Uint8Array | ArrayBuffer;

/**
 * Abstract room connection implemented by Trystero or synthetic test harnesses.
 */
export interface IP2PRoomConnection {
  makeAction<T extends P2PDataPayload>(
    namespace: string,
  ): [
    (
      data: T,
      targetPeers?: string | string[] | null,
      metadata?: P2PJsonValue,
    ) => Promise<unknown[]>,
    (
      receiver: (data: T, peerId: string, metadata?: P2PJsonValue) => void,
    ) => void,
  ];

  onPeerJoin(listener: (peerId: string) => void): void;

  onPeerLeave(listener: (peerId: string) => void): void;

  getPeers(): Record<string, unknown>;

  leave(): Promise<void>;
}

/**
 * Connection options supplied when joining or hosting a P2P room.
 */
export interface P2PJoinOptions {
  roomId: string;
  password: string;
  relayUrls: string[];
  iceServers: IceServerConfig[];
}

/**
 * Factory interface creating P2P room connections.
 */
export interface IP2PNetworkProvider {
  connect(options: P2PJoinOptions): IP2PRoomConnection;
}

/**
 * Control message envelope exchanged between host and peer judges.
 */
export type P2PControlMessage =
  | { type: "challenge_req"; requestId: string }
  | { type: "challenge_res"; requestId: string; nonce: string }
  | {
      type: "join_req";
      requestId: string;
      judgeName: string;
      judgeId?: string;
      nonce: string;
      proof: string;
    }
  | { type: "join_ok"; requestId: string; snapshot: RoomSnapshot }
  | { type: "auth_err"; requestId: string; message: string }
  | { type: "snapshot_sync"; snapshot: RoomSnapshot }
  | { type: "locks_delta"; locks: RoomSnapshot["locks"] }
  | {
      type: "grade_upsert";
      grade: RoomSnapshot["grades"][number];
      locks: RoomSnapshot["locks"];
    }
  | { type: "grade_delete"; gradeId: string }
  | { type: "judge_delete"; judgeKey: string }
  | { type: "rules_update"; rules: RoomSnapshot["config"]["rules"] }
  | { type: "rubric_update"; rubric: Rubric }
  | { type: "items_update"; items: RoomSnapshot["items"] }
  | { type: "item_delete"; itemId: string }
  | {
      type: "item_disqualify";
      itemId: string;
      disqualified: boolean;
      reason?: string;
      disqualifiedAt?: number;
      disqualifiedBy?: string;
    }
  | {
      type: "peers_update";
      connectedPeers: number;
      onlineJudges?: OnlineJudgePresence[];
    }
  | {
      type: "lock_req";
      requestId: string;
      itemId: string;
      judgeName: string;
      judgeId?: string;
    }
  | {
      type: "heartbeat_req";
      requestId: string;
      itemId: string;
      judgeName: string;
      judgeId?: string;
    }
  | {
      type: "unlock_req";
      requestId: string;
      itemId: string;
      judgeName: string;
      judgeId?: string;
    }
  | {
      type: "lock_res";
      requestId: string;
      acquired: boolean;
      holder?: string;
      snapshot?: RoomSnapshot;
    }
  | {
      type: "grade_req";
      requestId: string;
      itemId: string;
      judgeName: string;
      judgeId?: string;
      scores: Record<string, number>;
      comment: string;
      criterionComments?: Record<string, string>;
    }
  | { type: "action_ok"; requestId: string; snapshot?: RoomSnapshot }
  | { type: "action_err"; requestId: string; message: string }
  | { type: "media_req"; requestId: string; itemId: string }
  | {
      type: "media_err";
      requestId: string;
      message: string;
    };

/**
 * Metadata attached to each 64 KB binary media chunk packet.
 */
export interface MediaChunkMetadata {
  requestId: string;
  itemId: string;
  fileName: string;
  mimeType: string;
  totalBytes: number;
  chunkIndex: number;
  totalChunks: number;
}

/**
 * Validates incoming control channel messages from remote peers.
 */
export const P2PControlMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("challenge_req"), requestId: z.string().min(1) }),
  z.object({
    type: z.literal("challenge_res"),
    requestId: z.string().min(1),
    nonce: z.string().min(1),
  }),
  z.object({
    type: z.literal("join_req"),
    requestId: z.string().min(1),
    judgeName: z.string().min(1),
    judgeId: z.string().min(1).optional(),
    nonce: z.string().min(1),
    proof: z.string().min(1),
  }),
  z.object({
    type: z.literal("join_ok"),
    requestId: z.string().min(1),
    snapshot: RoomSnapshotSchema,
  }),
  z.object({
    type: z.literal("auth_err"),
    requestId: z.string().min(1),
    message: z.string(),
  }),
  z.object({ type: z.literal("snapshot_sync"), snapshot: RoomSnapshotSchema }),
  z.object({ type: z.literal("locks_delta"), locks: z.array(ItemLockSchema) }),
  z.object({
    type: z.literal("grade_upsert"),
    grade: GradeRecordSchema,
    locks: z.array(ItemLockSchema),
  }),
  z.object({ type: z.literal("grade_delete"), gradeId: z.string().min(1) }),
  z.object({ type: z.literal("judge_delete"), judgeKey: z.string().min(1) }),
  z.object({ type: z.literal("rules_update"), rules: RoomRulesSchema }),
  z.object({ type: z.literal("rubric_update"), rubric: RubricSchema }),
  z.object({
    type: z.literal("items_update"),
    items: z.array(SubmissionItemSchema),
  }),
  z.object({ type: z.literal("item_delete"), itemId: z.string().min(1) }),
  z.object({
    type: z.literal("item_disqualify"),
    itemId: z.string().min(1),
    disqualified: z.boolean(),
    reason: z.string().optional(),
    disqualifiedAt: z.number().int().nonnegative().optional(),
    disqualifiedBy: z.string().optional(),
  }),
  z.object({
    type: z.literal("peers_update"),
    connectedPeers: z.number().int().nonnegative(),
    onlineJudges: z.array(OnlineJudgePresenceSchema).optional(),
  }),
  z.object({
    type: z.literal("lock_req"),
    requestId: z.string().min(1),
    itemId: z.string().min(1),
    judgeName: z.string().min(1),
    judgeId: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal("heartbeat_req"),
    requestId: z.string().min(1),
    itemId: z.string().min(1),
    judgeName: z.string().min(1),
    judgeId: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal("unlock_req"),
    requestId: z.string().min(1),
    itemId: z.string().min(1),
    judgeName: z.string().min(1),
    judgeId: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal("lock_res"),
    requestId: z.string().min(1),
    acquired: z.boolean(),
    holder: z.string().optional(),
    snapshot: RoomSnapshotSchema.optional(),
  }),
  z.object({
    type: z.literal("grade_req"),
    requestId: z.string().min(1),
    itemId: z.string().min(1),
    judgeName: z.string().min(1),
    judgeId: z.string().min(1).optional(),
    scores: z.record(z.string(), z.number()),
    comment: z.string(),
    criterionComments: z.record(z.string(), z.string()).optional(),
  }),
  z.object({
    type: z.literal("action_ok"),
    requestId: z.string().min(1),
    snapshot: RoomSnapshotSchema.optional(),
  }),
  z.object({
    type: z.literal("action_err"),
    requestId: z.string().min(1),
    message: z.string(),
  }),
  z.object({
    type: z.literal("media_req"),
    requestId: z.string().min(1),
    itemId: z.string().min(1),
  }),
  z.object({
    type: z.literal("media_err"),
    requestId: z.string().min(1),
    message: z.string(),
  }),
]);

/**
 * Validates metadata accompanying each binary media chunk.
 */
export const MediaChunkMetadataSchema = z.object({
  requestId: z.string().min(1),
  itemId: z.string().min(1),
  fileName: z.string().min(1),
  mimeType: z.string().min(1),
  totalBytes: z.number().int().nonnegative(),
  chunkIndex: z.number().int().nonnegative(),
  totalChunks: z.number().int().positive(),
});
