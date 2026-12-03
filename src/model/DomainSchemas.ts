import { z } from "zod";

/**
 * Validates WebRTC ICE server configuration entries.
 */
export const IceServerConfigSchema = z.object({
  urls: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  username: z.string().optional(),
  credential: z.string().optional(),
});

/**
 * Validates a single rubric grading criterion.
 */
export const CriterionSchema = z.object({
  id: z.string().min(1),
  category: z.string(),
  name: z.string().min(1),
  description: z.string(),
  notes: z.string(),
  maxScore: z.number(),
  minScore: z.number().nullable(),
  quickScores: z.array(z.number()),
});

/**
 * Validates a complete rubric definition.
 */
export const RubricSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  criteria: z.array(CriterionSchema),
});

/**
 * Validates configurable operational room rules.
 */
export const RoomRulesSchema = z.object({
  judgesPerItem: z.number().int().min(1).max(20),
  aggregation: z.enum(["average", "trimmed_mean", "sum"]),
  visibility: z.enum(["public", "blind"]),
  allowRegrading: z.boolean(),
  totalDiffThreshold: z.number().min(0),
  criterionDiffThreshold: z.number().min(0),
  passCutoff: z.number(),
  allowNegativeScores: z.boolean(),
  lockTimeoutSeconds: z.number().int().min(15).max(3600),
  heartbeatIntervalSeconds: z.number().int().min(5).max(600),
  p2pRelays: z.array(z.string().min(1)),
  iceServers: z.array(IceServerConfigSchema),
});

/**
 * Validates item media metadata records.
 */
export const ItemMediaMetaSchema = z.object({
  fileName: z.string().min(1),
  mimeType: z.string().min(1),
  byteLength: z.number().int().nonnegative(),
  kind: z.enum(["pdf", "image", "video", "link", "binary", "none"]),
  sha256: z.string().optional(),
});

/**
 * Validates a submission item entry.
 */
export const SubmissionItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  email: z.string(),
  tag: z.string(),
  externalUrl: z.string(),
  fileReference: z.string(),
  metadata: z.record(z.string(), z.string()),
  media: ItemMediaMetaSchema.nullable(),
});

/**
 * Validates a judge's grade submission record.
 */
export const GradeRecordSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  judgeName: z.string().min(1),
  judgeId: z.string().min(1).optional(),
  scores: z.record(z.string(), z.number()),
  totalScore: z.number(),
  comment: z.string(),
  submittedAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

/**
 * Validates an active soft-lock record.
 */
export const ItemLockSchema = z.object({
  itemId: z.string().min(1),
  judgeName: z.string().min(1),
  judgeId: z.string().min(1).optional(),
  acquiredAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative(),
  lastHeartbeatAt: z.number().int().nonnegative(),
});

/**
 * Validates room configuration payloads.
 */
export const RoomConfigSchema = z.object({
  roomId: z.string().min(1),
  title: z.string().min(1),
  hostName: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
  rules: RoomRulesSchema,
  rubric: RubricSchema,
});

/**
 * Validates full room state snapshots.
 */
export const RoomSnapshotSchema = z.object({
  config: RoomConfigSchema,
  items: z.array(SubmissionItemSchema),
  grades: z.array(GradeRecordSchema),
  locks: z.array(ItemLockSchema),
  connectedPeers: z.number().int().nonnegative(),
  hostOnline: z.boolean(),
});

/**
 * Validates exported and imported room backup JSON documents.
 */
export const RoomBackupSchema = z.object({
  version: z.number().int().positive(),
  exportedAt: z.number().int().nonnegative(),
  config: RoomConfigSchema,
  items: z.array(SubmissionItemSchema),
  grades: z.array(GradeRecordSchema),
});
