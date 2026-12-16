import { z } from "zod";
import {
  MAX_COMMENT_LENGTH,
  MAX_CRITERION_CATEGORY_LENGTH,
  MAX_CRITERION_COMMENT_LENGTH,
  MAX_CRITERION_NAME_LENGTH,
  MAX_CRITERION_TEXT_LENGTH,
  MAX_DISQUALIFY_REASON_LENGTH,
  MAX_EXTERNAL_URL_LENGTH,
  MAX_HEARTBEAT_INTERVAL_SECONDS,
  MAX_ITEM_EMAIL_LENGTH,
  MAX_ITEM_ID_LENGTH,
  MAX_ITEM_NAME_LENGTH,
  MAX_ITEM_TAG_LENGTH,
  MAX_JUDGE_NAME_LENGTH,
  MAX_JUDGES_PER_ITEM,
  MAX_LOCK_TIMEOUT_SECONDS,
  MAX_ROOM_ID_LENGTH,
  MAX_ROOM_TITLE_LENGTH,
  MIN_HEARTBEAT_INTERVAL_SECONDS,
  MIN_JUDGES_PER_ITEM,
  MIN_LOCK_TIMEOUT_SECONDS,
} from "../config/AppLimits";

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
export const CriterionSchema = z
  .object({
    id: z.string().min(1).max(MAX_ROOM_ID_LENGTH),
    category: z.string().max(MAX_CRITERION_CATEGORY_LENGTH),
    name: z.string().min(1).max(MAX_CRITERION_NAME_LENGTH),
    description: z.string().max(MAX_CRITERION_TEXT_LENGTH),
    notes: z.string().max(MAX_CRITERION_TEXT_LENGTH),
    maxScore: z.number(),
    minScore: z.number().nullable(),
  })
  .refine(
    (criterion) =>
      criterion.minScore === null || criterion.minScore <= criterion.maxScore,
    {
      error: "Minimum score cannot exceed maximum score.",
      path: ["minScore"],
    },
  );

/**
 * Validates a complete rubric definition.
 */
export const RubricSchema = z.object({
  id: z.string().min(1).max(MAX_ROOM_ID_LENGTH),
  criteria: z.array(CriterionSchema).min(1),
});

/**
 * Validates how existing criterion scores are adjusted when rubric bounds change.
 */
export const RubricRescaleModeSchema = z.enum(["scale", "clamp"]);

/**
 * Validates which score spreads highlight a submission row in yellow on the dashboard.
 */
export const DiffRowHighlightModeSchema = z.enum(["none", "total", "any"]);

/**
 * Validates which alert conditions highlight a submission row in red on the dashboard.
 */
export const AlertRowHighlightModeSchema = z.enum([
  "none",
  "disqualified",
  "fail_and_disqualified",
]);

/**
 * Validates configurable operational room rules.
 */
export const RoomRulesSchema = z
  .object({
    judgesPerItem: z
      .number()
      .int()
      .min(MIN_JUDGES_PER_ITEM)
      .max(MAX_JUDGES_PER_ITEM),
    aggregation: z.enum(["average", "sum"]),
    visibility: z.enum(["public", "blind"]),
    allowRegrading: z.boolean(),
    totalDiffThreshold: z.number().min(0),
    criterionDiffThreshold: z.number().min(0),
    diffRowHighlight: DiffRowHighlightModeSchema.default("any"),
    alertRowHighlight: AlertRowHighlightModeSchema.default("disqualified"),
    passCutoff: z.number(),
    allowNegativeScores: z.boolean(),
    allowBlankScores: z.boolean().optional(),
    lockTimeoutSeconds: z
      .number()
      .int()
      .min(MIN_LOCK_TIMEOUT_SECONDS)
      .max(MAX_LOCK_TIMEOUT_SECONDS),
    heartbeatIntervalSeconds: z
      .number()
      .int()
      .min(MIN_HEARTBEAT_INTERVAL_SECONDS)
      .max(MAX_HEARTBEAT_INTERVAL_SECONDS),
    gradingLocked: z.boolean().default(false),
    assignmentMode: z.enum(["random", "manual"]).default("random"),
    itemLockMode: z.enum(["single", "concurrent"]).default("single"),
    requireComment: z.boolean().default(false),
    p2pRelays: z.array(z.string().min(1)),
    iceServers: z.array(IceServerConfigSchema),
  })
  .refine(
    (rules) =>
      rules.allowBlankScores !== true || rules.aggregation === "average",
    {
      error: "Blank scores require average aggregation.",
      path: ["aggregation"],
    },
  );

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
  id: z.string().min(1).max(MAX_ITEM_ID_LENGTH),
  name: z.string().min(1).max(MAX_ITEM_NAME_LENGTH),
  email: z.string().max(MAX_ITEM_EMAIL_LENGTH),
  tag: z.string().max(MAX_ITEM_TAG_LENGTH),
  externalUrl: z.string().max(MAX_EXTERNAL_URL_LENGTH),
  fileReference: z.string(),
  metadata: z.record(z.string(), z.string()),
  media: ItemMediaMetaSchema.nullable(),
  disqualified: z.boolean().optional(),
  disqualifiedReason: z.string().max(MAX_DISQUALIFY_REASON_LENGTH).optional(),
  disqualifiedAt: z.number().int().nonnegative().optional(),
  disqualifiedBy: z.string().max(MAX_JUDGE_NAME_LENGTH).optional(),
});

/**
 * Validates a judge's grade submission record.
 */
export const GradeRecordSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1).max(MAX_ITEM_ID_LENGTH),
  judgeName: z.string().min(1).max(MAX_JUDGE_NAME_LENGTH),
  judgeId: z.string().min(1).optional(),
  scores: z.record(z.string(), z.number()),
  totalScore: z.number(),
  comment: z.string().max(MAX_COMMENT_LENGTH),
  criterionComments: z
    .record(z.string(), z.string().max(MAX_CRITERION_COMMENT_LENGTH))
    .optional(),
  submittedAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

/**
 * Validates an active soft-lock record.
 */
export const ItemLockSchema = z.object({
  itemId: z.string().min(1).max(MAX_ITEM_ID_LENGTH),
  judgeName: z.string().min(1).max(MAX_JUDGE_NAME_LENGTH),
  judgeId: z.string().min(1).optional(),
  acquiredAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative(),
  lastHeartbeatAt: z.number().int().nonnegative(),
});

/**
 * Validates a connected judge presence record.
 */
export const OnlineJudgePresenceSchema = z.object({
  judgeId: z.string().min(1),
  judgeName: z.string().min(1).max(MAX_JUDGE_NAME_LENGTH),
  isHost: z.boolean(),
  connectedAt: z.number().int().nonnegative(),
});

/**
 * Validates room configuration payloads.
 */
export const RoomConfigSchema = z.object({
  roomId: z.string().min(1).max(MAX_ROOM_ID_LENGTH),
  title: z.string().min(1).max(MAX_ROOM_TITLE_LENGTH),
  hostName: z.string().min(1).max(MAX_JUDGE_NAME_LENGTH),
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
  onlineJudges: z.array(OnlineJudgePresenceSchema).default([]),
  gradeCountsByItem: z
    .record(z.string(), z.number().int().nonnegative())
    .optional(),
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
