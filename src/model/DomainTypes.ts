/**
 * Defines aggregation strategies for combining multiple judge scores on an item.
 */
export type AggregationMode = "average" | "sum";

/**
 * Defines score visibility rules while items are actively under review.
 */
export type VisibilityMode = "public" | "blind";

/**
 * Defines how judges select submissions on the dashboard.
 */
export type AssignmentMode = "random" | "manual";

/**
 * Defines whether submissions allow one judge at a time or concurrent grading.
 */
export type ItemLockMode = "single" | "concurrent";

/**
 * Defines which score spreads highlight a submission row in yellow on the dashboard.
 */
export type DiffRowHighlightMode = "none" | "total" | "any";

/**
 * Defines which alert conditions highlight a submission row in red on the dashboard.
 */
export type AlertRowHighlightMode =
  "none" | "disqualified" | "fail_and_disqualified";

/**
 * Defines how existing criterion scores are adjusted when rubric bounds change.
 */
export type RubricRescaleMode = "scale" | "clamp";

/**
 * Defines supported media classification categories for submission items.
 */
export type MediaKind = "pdf" | "image" | "video" | "link" | "binary" | "none";

/**
 * Defines the active transport backend used by the room client.
 */
export type TransportMode = "p2p" | "http";

/**
 * Defines the live connection state of the active room transport.
 */
export type ConnectionStatus = "connected" | "reconnecting" | "disconnected";

/**
 * Represents an ICE server configuration entry for WebRTC connections.
 */
export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/**
 * Defines one grading criterion inside a rubric.
 */
export interface Criterion {
  id: string;
  category: string;
  name: string;
  description: string;
  notes: string;
  maxScore: number;
  minScore: number | null;
}

/**
 * Defines a reusable rubric containing ordered grading criteria.
 */
export interface Rubric {
  id: string;
  criteria: Criterion[];
}

/**
 * Defines configurable operational rules for a grading room.
 */
export interface RoomRules {
  judgesPerItem: number;
  aggregation: AggregationMode;
  visibility: VisibilityMode;
  allowRegrading: boolean;
  totalDiffThreshold: number;
  criterionDiffThreshold: number;
  diffRowHighlight: DiffRowHighlightMode;
  alertRowHighlight: AlertRowHighlightMode;
  passCutoff: number;
  allowNegativeScores: boolean;
  allowBlankScores?: boolean;
  lockTimeoutSeconds: number;
  heartbeatIntervalSeconds: number;
  gradingLocked?: boolean;
  assignmentMode?: AssignmentMode;
  itemLockMode?: ItemLockMode;
  requireComment?: boolean;
  p2pRelays: string[];
  iceServers: IceServerConfig[];
}

/**
 * Describes metadata for an attached submission media file.
 */
export interface ItemMediaMeta {
  fileName: string;
  mimeType: string;
  byteLength: number;
  kind: MediaKind;
  sha256?: string;
}

/**
 * Represents a single candidate or submission entry to be graded.
 */
export interface SubmissionItem {
  id: string;
  name: string;
  email: string;
  tag: string;
  externalUrl: string;
  fileReference: string;
  metadata: Record<string, string>;
  media: ItemMediaMeta | null;
  disqualified?: boolean;
  disqualifiedReason?: string;
  disqualifiedAt?: number;
  disqualifiedBy?: string;
}

/**
 * Represents one judge's submitted evaluation for a submission item.
 */
export interface GradeRecord {
  id: string;
  itemId: string;
  judgeName: string;
  judgeId?: string;
  scores: Record<string, number>;
  totalScore: number;
  comment: string;
  criterionComments?: Record<string, string>;
  submittedAt: number;
  updatedAt: number;
}

/**
 * Represents an active soft-lock held by a judge on a submission item.
 */
export interface ItemLock {
  itemId: string;
  judgeName: string;
  judgeId?: string;
  acquiredAt: number;
  expiresAt: number;
  lastHeartbeatAt: number;
}

/**
 * Represents immutable and mutable configuration of a grading room.
 */
export interface RoomConfig {
  roomId: string;
  title: string;
  hostName: string;
  passwordHash?: string;
  createdAt: number;
  rules: RoomRules;
  rubric: Rubric;
}

/**
 * Represents one connected judge presence record inside an active room.
 */
export interface OnlineJudgePresence {
  judgeId: string;
  judgeName: string;
  isHost: boolean;
  connectedAt: number;
}

/**
 * Represents the complete synchronized room state exposed to views.
 */
export interface RoomSnapshot {
  config: RoomConfig;
  items: SubmissionItem[];
  grades: GradeRecord[];
  locks: ItemLock[];
  connectedPeers: number;
  hostOnline: boolean;
  onlineJudges?: OnlineJudgePresence[];
  gradeCountsByItem?: Record<string, number>;
}

/**
 * Represents a portable JSON backup of a grading room and all grades.
 */
export interface RoomBackup {
  version: number;
  exportedAt: number;
  config: RoomConfig;
  items: SubmissionItem[];
  grades: GradeRecord[];
}

/**
 * Defines column header mapping for spreadsheet and CSV item imports.
 */
export interface ColumnMapping {
  id: string;
  name: string;
  email: string;
  tag: string;
  externalUrl: string;
  fileReference: string;
}

/**
 * Defines column header mapping for spreadsheet and CSV rubric imports.
 */
export interface RubricColumnMapping {
  category: string;
  name: string;
  description: string;
  notes: string;
  maxScore: string;
  minScore: string;
}

/**
 * Represents a locally persisted unsaved grading draft.
 */
export interface GradeDraft {
  roomId: string;
  itemId: string;
  judgeName: string;
  judgeId?: string;
  scores: Record<string, number>;
  comment: string;
  criterionComments?: Record<string, string>;
  updatedAt: number;
}

/**
 * Represents per-criterion disagreement metrics across judges.
 */
export interface CriterionDiffEntry {
  criterion: Criterion;
  scoresByJudge: Record<string, number | null>;
  averageScore: number | null;
  scoredCount: number;
  diff: number;
  exceedsThreshold: boolean;
}

/**
 * Represents total and per-criterion disagreement metrics for one item.
 */
export interface ItemDiffSummary {
  item: SubmissionItem;
  grades: GradeRecord[];
  totalDiff: number | null;
  maxCriterionDiff: number;
  hasTotalDiffWarning: boolean;
  hasCriterionDiffWarning: boolean;
  criterionEntries: CriterionDiffEntry[];
}

/**
 * Represents an in-memory or disk-backed media payload attached during setup.
 */
export interface MediaUploadEntry {
  itemId: string;
  fileName: string;
  mimeType: string;
  bytes?: Uint8Array;
  file?: Blob;
}

/**
 * Represents a lightweight summary of an existing host room.
 */
export interface RoomSummary {
  roomId: string;
  title: string;
  hostName: string;
  createdAt: number;
  itemCount: number;
  gradeCount: number;
}
