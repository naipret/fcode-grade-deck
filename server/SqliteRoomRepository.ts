import {
  mkdirSync,
  createReadStream,
  createWriteStream,
  rmSync,
  statSync,
} from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MAX_DISQUALIFY_REASON_LENGTH } from "../src/config/AppLimits";
import {
  acquireItemLock,
  heartbeatItemLock,
  pruneExpiredLocks,
  releaseItemLock,
} from "../src/controller/LockManager";
import {
  computeGradeTotal,
  hasRequiredComment,
  reconcileGradesForRubricUpdate,
  requiresGradingLockForItemsUpdate,
  requiresGradingLockForRubricUpdate,
  resolveJudgeKey,
  sanitizeCriterionComments,
  validateGradeScores,
  validateRubricUpdate,
} from "../src/controller/ScoringEngine";
import {
  RoomConfigSchema,
  RoomRulesSchema,
  SubmissionItemSchema,
} from "../src/model/DomainSchemas";
import type {
  GradeRecord,
  ItemLock,
  RoomBackup,
  RoomConfig,
  RoomRules,
  RoomSnapshot,
  RoomSummary,
  Rubric,
  RubricRescaleMode,
  SubmissionItem,
} from "../src/model/DomainTypes";
import { constantTimeEqual } from "../src/util/CryptoHelper";
import { detectMediaKind, resolveMimeType } from "../src/util/MediaHelper";

/**
 * Input required to create or replace a room record in SQLite.
 */
export interface CreateSqliteRoomInput {
  roomId: string;
  title: string;
  hostName: string;
  passwordHash: string;
  hostPasswordHash: string;
  rules: RoomRules;
  rubric: Rubric;
  items: SubmissionItem[];
}

/**
 * Stored media descriptor pointing to a disk file inside the room media directory.
 */
export interface DiskMediaDescriptor {
  filePath: string;
  fileName: string;
  mimeType: string;
  byteLength: number;
}

interface RoomRow {
  room_id: string;
  title: string;
  host_name: string;
  password_hash: string;
  host_password_hash: string;
  created_at: number;
  rules_json: string;
  rubric_json: string;
}

interface ItemRow {
  payload_json: string;
}

interface GradeRow {
  grade_id: string;
  item_id: string;
  judge_name: string;
  judge_id: string;
  scores_json: string;
  total_score: number;
  comment: string;
  criterion_comments_json: string;
  submitted_at: number;
  updated_at: number;
}

interface LockRow {
  item_id: string;
  judge_name: string;
  judge_id: string;
  acquired_at: number;
  expires_at: number;
  last_heartbeat_at: number;
}

interface MediaRow {
  file_name: string;
  stored_name: string;
  mime_type: string;
  byte_length: number;
}

interface RoomSummaryRow {
  room_id: string;
  title: string;
  host_name: string;
  created_at: number;
  item_count: number;
  grade_count: number;
}

/**
 * Manages SQLite persistence (WAL mode) and disk-backed media storage for LocalServer.
 */
export class SqliteRoomRepository {
  private readonly db: DatabaseSync;
  private readonly dataDir: string;
  private readonly nowProvider: () => number;
  private isClosed = false;

  public constructor(
    dataDir: string,
    nowProvider: () => number = (): number => Date.now(),
  ) {
    this.dataDir = path.resolve(dataDir);
    this.nowProvider = nowProvider;
    mkdirSync(this.dataDir, { recursive: true });
    const dbPath = path.join(this.dataDir, "rubric-grader.db");
    this.db = new DatabaseSync(dbPath);
    this.initializeSchema();
  }

  public close(): void {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;
    this.db.close();
  }

  public createOrReplaceRoom(input: CreateSqliteRoomInput): RoomSnapshot {
    const now = this.nowProvider();
    const normalizedRules = normalizeRoomRules(input.rules);
    const rulesJson = JSON.stringify(normalizedRules);
    const rubricJson = JSON.stringify(input.rubric);

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO rooms (room_id, title, host_name, password_hash, host_password_hash, created_at, rules_json, rubric_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(room_id) DO UPDATE SET
             title = excluded.title,
             host_name = excluded.host_name,
             password_hash = excluded.password_hash,
             host_password_hash = excluded.host_password_hash,
             rules_json = excluded.rules_json,
             rubric_json = excluded.rubric_json`,
        )
        .run(
          input.roomId,
          input.title,
          input.hostName,
          input.passwordHash,
          input.hostPasswordHash,
          now,
          rulesJson,
          rubricJson,
        );

      this.replaceItemsInternal(input.roomId, input.items);
    });

    const snapshot = this.getSnapshot(input.roomId);
    if (snapshot === null) {
      throw new Error("Failed to load newly created room snapshot.");
    }
    return snapshot;
  }

  public verifyPasswordHash(roomId: string, candidateHash: string): boolean {
    const row = this.db
      .prepare("SELECT password_hash FROM rooms WHERE room_id = ?")
      .get(roomId) as { password_hash: string } | undefined;
    if (row === undefined) {
      return false;
    }
    return constantTimeEqual(row.password_hash, candidateHash);
  }

  public verifyHostPasswordHash(
    roomId: string,
    candidateHash: string,
  ): boolean {
    const row = this.db
      .prepare(
        "SELECT password_hash, host_password_hash FROM rooms WHERE room_id = ?",
      )
      .get(roomId) as
      { password_hash: string; host_password_hash: string } | undefined;
    if (row === undefined) {
      return false;
    }
    const expectedHash = row.host_password_hash || row.password_hash;
    return constantTimeEqual(expectedHash, candidateHash);
  }

  public verifyRoomOrHostPasswordHash(
    roomId: string,
    candidateHash: string,
  ): boolean {
    return (
      this.verifyPasswordHash(roomId, candidateHash) ||
      this.verifyHostPasswordHash(roomId, candidateHash)
    );
  }

  public roomExists(roomId: string): boolean {
    const row = this.db
      .prepare("SELECT 1 AS found FROM rooms WHERE room_id = ?")
      .get(roomId) as { found: number } | undefined;
    return row !== undefined;
  }

  public listRooms(): RoomSummary[] {
    const rows = this.db
      .prepare(
        `SELECT r.room_id, r.title, r.host_name, r.created_at,
                (SELECT COUNT(*) FROM items i WHERE i.room_id = r.room_id) AS item_count,
                (SELECT COUNT(*) FROM grades g WHERE g.room_id = r.room_id) AS grade_count
         FROM rooms r
         ORDER BY r.created_at DESC`,
      )
      .all() as unknown as RoomSummaryRow[];

    return rows.map((row) => ({
      roomId: row.room_id,
      title: row.title,
      hostName: row.host_name,
      createdAt: row.created_at,
      itemCount: row.item_count,
      gradeCount: row.grade_count,
    }));
  }

  public getSnapshot(roomId: string): RoomSnapshot | null {
    const roomRow = this.db
      .prepare("SELECT * FROM rooms WHERE room_id = ?")
      .get(roomId) as unknown as RoomRow | undefined;
    if (roomRow === undefined) {
      return null;
    }

    const config = this.parseRoomConfig(roomRow);
    const items = this.loadItems(roomId);
    const grades = this.loadGrades(roomId);
    const locks = this.pruneAndLoadLocks(roomId);

    return {
      config,
      items,
      grades,
      locks,
      connectedPeers: 0,
      hostOnline: true,
    };
  }

  public updateRules(roomId: string, rules: RoomRules): RoomSnapshot {
    const validated = RoomRulesSchema.parse(normalizeRoomRules(rules));
    const previous = this.requireSnapshot(roomId);
    const previousMode = previous.config.rules.itemLockMode ?? "single";
    const nextMode = validated.itemLockMode;
    const lockedNow =
      validated.gradingLocked && previous.config.rules.gradingLocked !== true;
    const switchedToConcurrent =
      previousMode !== "concurrent" && nextMode === "concurrent";
    this.runInTransaction(() => {
      this.db
        .prepare("UPDATE rooms SET rules_json = ? WHERE room_id = ?")
        .run(JSON.stringify(validated), roomId);
      if (switchedToConcurrent || lockedNow) {
        this.db.prepare("DELETE FROM locks WHERE room_id = ?").run(roomId);
      }
    });
    const snapshot = this.getSnapshot(roomId);
    if (snapshot === null) {
      throw new Error(`Room ${roomId} not found.`);
    }
    return snapshot;
  }

  public updateRubric(
    roomId: string,
    rubric: Rubric,
    rescaleMode: RubricRescaleMode = "clamp",
  ): RoomSnapshot {
    const existing = this.requireSnapshot(roomId);
    const validated = validateRubricUpdate(existing.config.rubric, rubric);
    if (
      existing.config.rules.gradingLocked !== true &&
      requiresGradingLockForRubricUpdate(existing.config.rubric, validated)
    ) {
      throw new Error(
        "Lock grading before adding, deleting, or changing criterion score bounds.",
      );
    }
    const updatedGrades = reconcileGradesForRubricUpdate(
      existing.grades,
      existing.config.rubric,
      validated,
      existing.config.rules.allowNegativeScores,
      rescaleMode,
    );
    this.runInTransaction(() => {
      this.db
        .prepare("UPDATE rooms SET rubric_json = ? WHERE room_id = ?")
        .run(JSON.stringify(validated), roomId);
      const updateGrade = this.db.prepare(
        "UPDATE grades SET scores_json = ?, total_score = ?, criterion_comments_json = ? WHERE room_id = ? AND item_id = ? AND grade_id = ?",
      );
      for (const grade of updatedGrades) {
        updateGrade.run(
          JSON.stringify(grade.scores),
          grade.totalScore,
          JSON.stringify(grade.criterionComments ?? {}),
          roomId,
          grade.itemId,
          grade.id,
        );
      }
    });
    return this.requireSnapshot(roomId);
  }

  public updateItems(roomId: string, items: SubmissionItem[]): RoomSnapshot {
    const existing = this.requireSnapshot(roomId);
    const incomingIds = new Set(items.map((item) => item.id));
    for (const currentItem of existing.items) {
      if (!incomingIds.has(currentItem.id)) {
        throw new Error("Existing submissions cannot be deleted mid-session.");
      }
    }
    if (
      existing.config.rules.gradingLocked !== true &&
      requiresGradingLockForItemsUpdate(existing.items, items)
    ) {
      throw new Error("Lock grading before adding a submission.");
    }
    const existingById = new Map(existing.items.map((item) => [item.id, item]));
    const mergedItems: SubmissionItem[] = items.map((item) => {
      const prior = existingById.get(item.id);
      if (prior?.disqualified !== true) {
        return item;
      }
      return {
        ...item,
        disqualified: true,
        ...(prior.disqualifiedReason !== undefined
          ? { disqualifiedReason: prior.disqualifiedReason }
          : {}),
        ...(prior.disqualifiedAt !== undefined
          ? { disqualifiedAt: prior.disqualifiedAt }
          : {}),
        ...(prior.disqualifiedBy !== undefined
          ? { disqualifiedBy: prior.disqualifiedBy }
          : {}),
      };
    });
    this.runInTransaction(() => {
      this.replaceItemsInternal(roomId, mergedItems);
    });
    const snapshot = this.getSnapshot(roomId);
    if (snapshot === null) {
      throw new Error(`Room ${roomId} not found.`);
    }
    return snapshot;
  }

  public setItemDisqualification(
    roomId: string,
    itemId: string,
    disqualified: boolean,
    reason?: string,
    actorName?: string,
  ): RoomSnapshot {
    const snapshot = this.requireSnapshot(roomId);
    const target = snapshot.items.find((item) => item.id === itemId);
    if (target === undefined) {
      throw new Error(`Submission ${itemId} not found.`);
    }
    const trimmedReason = reason?.trim() ?? "";
    if (disqualified) {
      if (trimmedReason.length === 0) {
        throw new Error("Enter a reason to disqualify this submission.");
      }
      if (trimmedReason.length > MAX_DISQUALIFY_REASON_LENGTH) {
        throw new Error(
          `Disqualification reason cannot exceed ${String(MAX_DISQUALIFY_REASON_LENGTH)} characters.`,
        );
      }
    }
    const now = this.nowProvider();
    const trimmedActor = actorName?.trim() ?? "";
    const actor =
      trimmedActor.length > 0 ? trimmedActor : snapshot.config.hostName;
    const nextItem: SubmissionItem = disqualified
      ? {
          ...target,
          disqualified: true,
          disqualifiedReason: trimmedReason,
          disqualifiedAt: now,
          disqualifiedBy: actor,
        }
      : stripDisqualification(target);

    this.runInTransaction(() => {
      this.db
        .prepare(
          "UPDATE items SET payload_json = ? WHERE room_id = ? AND item_id = ?",
        )
        .run(JSON.stringify(nextItem), roomId, itemId);
      if (disqualified) {
        this.db
          .prepare("DELETE FROM locks WHERE room_id = ? AND item_id = ?")
          .run(roomId, itemId);
      }
    });
    return this.requireSnapshot(roomId);
  }

  public deleteItem(roomId: string, itemId: string): RoomSnapshot {
    const snapshot = this.requireSnapshot(roomId);
    if (snapshot.config.rules.gradingLocked !== true) {
      throw new Error("Lock grading before deleting a submission.");
    }
    if (!snapshot.items.some((item) => item.id === itemId)) {
      throw new Error(`Submission ${itemId} not found.`);
    }
    if (
      (snapshot.config.rules.itemLockMode ?? "single") === "single" &&
      snapshot.locks.some((lock) => lock.itemId === itemId)
    ) {
      throw new Error("Unlock this submission before deleting it.");
    }
    const mediaRow = this.db
      .prepare(
        "SELECT stored_name FROM media_files WHERE room_id = ? AND item_id = ?",
      )
      .get(roomId, itemId) as { stored_name: string } | undefined;

    this.runInTransaction(() => {
      this.db
        .prepare("DELETE FROM items WHERE room_id = ? AND item_id = ?")
        .run(roomId, itemId);
      this.db
        .prepare("DELETE FROM grades WHERE room_id = ? AND item_id = ?")
        .run(roomId, itemId);
      this.db
        .prepare("DELETE FROM locks WHERE room_id = ? AND item_id = ?")
        .run(roomId, itemId);
      this.db
        .prepare("DELETE FROM media_files WHERE room_id = ? AND item_id = ?")
        .run(roomId, itemId);
    });

    if (mediaRow !== undefined) {
      const mediaDir = this.resolveRoomMediaDir(roomId);
      const filePath = this.resolveSafeMediaFilePath(
        mediaDir,
        mediaRow.stored_name,
      );
      rmSync(filePath, { force: true });
    }
    return this.requireSnapshot(roomId);
  }

  public acquireLock(
    roomId: string,
    itemId: string,
    judgeName: string,
    judgeId?: string,
    isHost = false,
  ): { acquired: boolean; holder?: string; snapshot: RoomSnapshot } {
    const snapshot = this.requireSnapshot(roomId);
    const targetItem = snapshot.items.find((item) => item.id === itemId);
    if (targetItem?.disqualified === true) {
      throw new Error("This submission has been disqualified.");
    }
    if (!isHost && snapshot.config.rules.gradingLocked === true) {
      throw new Error("Grading is locked by the host.");
    }
    if ((snapshot.config.rules.itemLockMode ?? "single") === "concurrent") {
      return {
        acquired: true,
        snapshot,
      };
    }
    const result = acquireItemLock(
      snapshot.locks,
      itemId,
      judgeName,
      snapshot.config.rules.lockTimeoutSeconds,
      this.nowProvider(),
      judgeId,
    );
    this.syncLocksTable(roomId, result.locks);
    const updated = this.requireSnapshot(roomId);
    return {
      acquired: result.acquired,
      ...(result.holder !== undefined ? { holder: result.holder } : {}),
      snapshot: updated,
    };
  }

  public heartbeatLock(
    roomId: string,
    itemId: string,
    judgeName: string,
    judgeId?: string,
    isHost = false,
  ): { acquired: boolean; holder?: string; snapshot: RoomSnapshot } {
    const snapshot = this.requireSnapshot(roomId);
    const targetItem = snapshot.items.find((item) => item.id === itemId);
    if (targetItem?.disqualified === true) {
      throw new Error("This submission has been disqualified.");
    }
    if (!isHost && snapshot.config.rules.gradingLocked === true) {
      throw new Error("Grading is locked by the host.");
    }
    if ((snapshot.config.rules.itemLockMode ?? "single") === "concurrent") {
      return {
        acquired: true,
        snapshot,
      };
    }
    const result = heartbeatItemLock(
      snapshot.locks,
      itemId,
      judgeName,
      snapshot.config.rules.lockTimeoutSeconds,
      this.nowProvider(),
      judgeId,
    );
    this.syncLocksTable(roomId, result.locks);
    const updated = this.requireSnapshot(roomId);
    return {
      acquired: result.acquired,
      ...(result.holder !== undefined ? { holder: result.holder } : {}),
      snapshot: updated,
    };
  }

  public releaseLock(
    roomId: string,
    itemId: string,
    judgeName: string,
    forceHost = false,
    judgeId?: string,
  ): RoomSnapshot {
    const snapshot = this.requireSnapshot(roomId);
    const nextLocks = releaseItemLock(
      snapshot.locks,
      itemId,
      judgeName,
      forceHost,
      judgeId,
    );
    this.syncLocksTable(roomId, nextLocks);
    return this.requireSnapshot(roomId);
  }

  public releaseAllLocks(roomId: string): RoomSnapshot {
    this.requireSnapshot(roomId);
    this.runInTransaction(() => {
      this.db.prepare("DELETE FROM locks WHERE room_id = ?").run(roomId);
    });
    return this.requireSnapshot(roomId);
  }

  public upsertGrade(
    roomId: string,
    itemId: string,
    judgeName: string,
    scores: Record<string, number>,
    comment: string,
    judgeId?: string,
    isHost = false,
    criterionComments?: Record<string, string>,
  ): RoomSnapshot {
    const snapshot = this.requireSnapshot(roomId);
    const targetItem = snapshot.items.find((item) => item.id === itemId);
    if (targetItem === undefined) {
      throw new Error(`Submission ${itemId} not found.`);
    }
    if (targetItem.disqualified === true) {
      throw new Error("This submission has been disqualified.");
    }
    if (!isHost && snapshot.config.rules.gradingLocked === true) {
      throw new Error("Grading is locked by the host.");
    }
    const now = this.nowProvider();
    const trimmedJudge = judgeName.trim();
    const judgeKey = resolveJudgeKey({ judgeId, judgeName: trimmedJudge });
    if (!isHost && !snapshot.config.rules.allowRegrading) {
      const existingGrade = snapshot.grades.find(
        (grade) =>
          grade.itemId === itemId && resolveJudgeKey(grade) === judgeKey,
      );
      if (existingGrade !== undefined) {
        throw new Error("Regrading is disabled for this room.");
      }
    }
    validateGradeScores(
      scores,
      snapshot.config.rubric,
      snapshot.config.rules.allowNegativeScores,
      snapshot.config.rules.allowBlankScores ?? false,
    );
    const sanitizedComments = sanitizeCriterionComments(
      criterionComments,
      snapshot.config.rubric,
    );
    if (
      snapshot.config.rules.requireComment === true &&
      !hasRequiredComment(comment, sanitizedComments)
    ) {
      throw new Error("A comment or criterion note is required.");
    }
    const gradeId = `${itemId}:${judgeKey}`;
    const totalScore = computeGradeTotal(
      scores,
      snapshot.config.rubric,
      snapshot.config.rules.allowNegativeScores,
    );

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO grades (grade_id, room_id, item_id, judge_key, judge_name, judge_id, scores_json, total_score, comment, criterion_comments_json, submitted_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(room_id, item_id, judge_key) DO UPDATE SET
             judge_name = excluded.judge_name,
             judge_id = excluded.judge_id,
             scores_json = excluded.scores_json,
             total_score = excluded.total_score,
             comment = excluded.comment,
             criterion_comments_json = excluded.criterion_comments_json,
             updated_at = excluded.updated_at`,
        )
        .run(
          gradeId,
          roomId,
          itemId,
          judgeKey,
          trimmedJudge,
          judgeId ?? "",
          JSON.stringify(scores),
          totalScore,
          comment,
          JSON.stringify(sanitizedComments),
          now,
          now,
        );

      this.db
        .prepare(
          "DELETE FROM locks WHERE room_id = ? AND item_id = ? AND CASE WHEN judge_id <> '' THEN LOWER(TRIM(judge_id)) ELSE LOWER(TRIM(judge_name)) END = ?",
        )
        .run(roomId, itemId, judgeKey);
    });

    return this.requireSnapshot(roomId);
  }

  public deleteGrade(
    roomId: string,
    itemId: string,
    gradeId: string,
  ): RoomSnapshot {
    this.requireSnapshot(roomId);
    this.db
      .prepare(
        "DELETE FROM grades WHERE room_id = ? AND item_id = ? AND grade_id = ?",
      )
      .run(roomId, itemId, gradeId);
    return this.requireSnapshot(roomId);
  }

  public deleteJudge(
    roomId: string,
    judgeKey: string,
    isHost: boolean,
    callerJudgeKey?: string,
  ): RoomSnapshot {
    if (!isHost) {
      throw new Error("Host permissions required to delete judge data.");
    }
    const normalizedKey = judgeKey.trim().toLowerCase();
    if (normalizedKey.length === 0) {
      throw new Error("Judge key is required.");
    }
    if (callerJudgeKey?.trim().toLowerCase() === normalizedKey) {
      throw new Error("You cannot delete your own judge data.");
    }
    this.runInTransaction(() => {
      const roomRow = this.db
        .prepare("SELECT rules_json FROM rooms WHERE room_id = ?")
        .get(roomId) as { rules_json: string } | undefined;
      if (roomRow === undefined) {
        throw new Error(`Room ${roomId} not found.`);
      }
      const rules = RoomRulesSchema.parse(JSON.parse(roomRow.rules_json));
      if (!rules.gradingLocked) {
        throw new Error("Lock grading to delete judge data.");
      }
      this.db
        .prepare(
          `DELETE FROM grades
           WHERE room_id = ?
             AND (
               LOWER(TRIM(judge_key)) = ?
               OR CASE
                    WHEN TRIM(judge_id) <> '' THEN LOWER(TRIM(judge_id))
                    ELSE LOWER(TRIM(judge_name))
                  END = ?
             )`,
        )
        .run(roomId, normalizedKey, normalizedKey);
      this.db
        .prepare(
          `DELETE FROM locks
           WHERE room_id = ?
             AND CASE
                   WHEN TRIM(judge_id) <> '' THEN LOWER(TRIM(judge_id))
                   ELSE LOWER(TRIM(judge_name))
                 END = ?`,
        )
        .run(roomId, normalizedKey);
    });
    return this.requireSnapshot(roomId);
  }

  public async saveMediaBytes(
    roomId: string,
    itemId: string,
    fileName: string,
    mimeType: string,
    bytes: Uint8Array,
  ): Promise<RoomSnapshot> {
    const mediaDir = this.resolveRoomMediaDir(roomId);
    mkdirSync(mediaDir, { recursive: true });
    const safeStoredName = buildSafeStoredFileName(itemId, fileName);
    const destinationPath = this.resolveSafeMediaFilePath(
      mediaDir,
      safeStoredName,
    );

    await writeFile(destinationPath, bytes);

    const resolvedMimeType = resolveMimeType(fileName, mimeType);
    const existingItem = this.loadSingleItem(roomId, itemId);
    const kind = detectMediaKind(
      fileName,
      resolvedMimeType,
      existingItem?.externalUrl ?? "",
    );

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO media_files (room_id, item_id, file_name, stored_name, mime_type, byte_length)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(room_id, item_id) DO UPDATE SET
             file_name = excluded.file_name,
             stored_name = excluded.stored_name,
             mime_type = excluded.mime_type,
             byte_length = excluded.byte_length`,
        )
        .run(
          roomId,
          itemId,
          fileName,
          safeStoredName,
          resolvedMimeType,
          bytes.byteLength,
        );

      if (existingItem !== null) {
        const updatedItem: SubmissionItem = {
          ...existingItem,
          media: {
            fileName,
            mimeType: resolvedMimeType,
            byteLength: bytes.byteLength,
            kind,
          },
        };
        this.db
          .prepare(
            "UPDATE items SET payload_json = ? WHERE room_id = ? AND item_id = ?",
          )
          .run(JSON.stringify(updatedItem), roomId, itemId);
      }
    });

    return this.requireSnapshot(roomId);
  }

  public getMediaDescriptor(
    roomId: string,
    itemId: string,
  ): DiskMediaDescriptor | null {
    const row = this.db
      .prepare(
        "SELECT file_name, stored_name, mime_type, byte_length FROM media_files WHERE room_id = ? AND item_id = ?",
      )
      .get(roomId, itemId) as unknown as MediaRow | undefined;
    if (row === undefined) {
      return null;
    }
    const mediaDir = this.resolveRoomMediaDir(roomId);
    const filePath = this.resolveSafeMediaFilePath(mediaDir, row.stored_name);
    const stats = statSync(filePath, { throwIfNoEntry: false });
    if (!stats?.isFile()) {
      return null;
    }
    return {
      filePath,
      fileName: row.file_name,
      mimeType: row.mime_type,
      byteLength: stats.size,
    };
  }

  public createMediaReadStream(
    filePath: string,
    start?: number,
    end?: number,
  ): ReturnType<typeof createReadStream> {
    if (start !== undefined && end !== undefined) {
      return createReadStream(filePath, { start, end });
    }
    return createReadStream(filePath);
  }

  public createMediaWriteStream(
    filePath: string,
  ): ReturnType<typeof createWriteStream> {
    return createWriteStream(filePath);
  }

  public exportBackup(roomId: string): RoomBackup {
    const snapshot = this.requireSnapshot(roomId);
    return {
      version: 1,
      exportedAt: this.nowProvider(),
      config: snapshot.config,
      items: snapshot.items,
      grades: snapshot.grades,
    };
  }

  public deleteRoom(roomId: string): boolean {
    let changes = 0;
    this.runInTransaction(() => {
      const result = this.db
        .prepare("DELETE FROM rooms WHERE room_id = ?")
        .run(roomId);
      changes = Number(result.changes);
    });
    if (changes > 0) {
      const roomDir = path.dirname(this.resolveRoomMediaDir(roomId));
      if (roomDir.startsWith(`${this.dataDir}${path.sep}`)) {
        rmSync(roomDir, { recursive: true, force: true });
      }
      return true;
    }
    return false;
  }

  private initializeSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS rooms (
        room_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        host_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        host_password_hash TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        rules_json TEXT NOT NULL,
        rubric_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS items (
        room_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (room_id, item_id),
        FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS grades (
        grade_id TEXT NOT NULL,
        room_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        judge_key TEXT NOT NULL,
        judge_name TEXT NOT NULL,
        judge_id TEXT NOT NULL DEFAULT '',
        scores_json TEXT NOT NULL,
        total_score REAL NOT NULL,
        comment TEXT NOT NULL,
        criterion_comments_json TEXT NOT NULL DEFAULT '{}',
        submitted_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (room_id, item_id, judge_key),
        FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS locks (
        room_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        judge_name TEXT NOT NULL,
        judge_id TEXT NOT NULL DEFAULT '',
        acquired_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_heartbeat_at INTEGER NOT NULL,
        PRIMARY KEY (room_id, item_id),
        FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS media_files (
        room_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        stored_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        byte_length INTEGER NOT NULL,
        PRIMARY KEY (room_id, item_id),
        FOREIGN KEY (room_id) REFERENCES rooms(room_id) ON DELETE CASCADE
      );
    `);
    this.ensureColumn(
      "rooms",
      "host_password_hash",
      "TEXT NOT NULL DEFAULT ''",
    );
    this.ensureColumn("grades", "judge_id", "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn(
      "grades",
      "criterion_comments_json",
      "TEXT NOT NULL DEFAULT '{}'",
    );
    this.ensureColumn("locks", "judge_id", "TEXT NOT NULL DEFAULT ''");
  }

  private ensureColumn(
    tableName: string,
    columnName: string,
    definition: string,
  ): void {
    const columns = this.db
      .prepare(`PRAGMA table_info(${tableName})`)
      .all() as { name: string }[];
    if (!columns.some((column) => column.name === columnName)) {
      this.db.exec(
        `ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`,
      );
    }
  }

  private runInTransaction(action: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      action();
      this.db.exec("COMMIT");
    } catch (error: unknown) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private replaceItemsInternal(
    roomId: string,
    items: readonly SubmissionItem[],
  ): void {
    this.db.prepare("DELETE FROM items WHERE room_id = ?").run(roomId);
    const insert = this.db.prepare(
      "INSERT INTO items (room_id, item_id, sort_order, payload_json) VALUES (?, ?, ?, ?)",
    );
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (item !== undefined) {
        insert.run(roomId, item.id, index, JSON.stringify(item));
      }
    }
  }

  private syncLocksTable(roomId: string, locks: readonly ItemLock[]): void {
    this.runInTransaction(() => {
      this.db.prepare("DELETE FROM locks WHERE room_id = ?").run(roomId);
      const insert = this.db.prepare(
        `INSERT INTO locks (room_id, item_id, judge_name, judge_id, acquired_at, expires_at, last_heartbeat_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const lock of locks) {
        insert.run(
          roomId,
          lock.itemId,
          lock.judgeName,
          lock.judgeId ?? "",
          lock.acquiredAt,
          lock.expiresAt,
          lock.lastHeartbeatAt,
        );
      }
    });
  }

  private parseRoomConfig(row: RoomRow): RoomConfig {
    return RoomConfigSchema.parse({
      roomId: row.room_id,
      title: row.title,
      hostName: row.host_name,
      createdAt: row.created_at,
      rules: JSON.parse(row.rules_json) as unknown,
      rubric: JSON.parse(row.rubric_json) as unknown,
    });
  }

  private loadItems(roomId: string): SubmissionItem[] {
    const rows = this.db
      .prepare(
        "SELECT payload_json FROM items WHERE room_id = ? ORDER BY sort_order ASC",
      )
      .all(roomId) as unknown as ItemRow[];
    return rows.map((row) =>
      SubmissionItemSchema.parse(JSON.parse(row.payload_json) as unknown),
    );
  }

  private loadSingleItem(
    roomId: string,
    itemId: string,
  ): SubmissionItem | null {
    const row = this.db
      .prepare(
        "SELECT payload_json FROM items WHERE room_id = ? AND item_id = ?",
      )
      .get(roomId, itemId) as unknown as ItemRow | undefined;
    if (row === undefined) {
      return null;
    }
    return SubmissionItemSchema.parse(JSON.parse(row.payload_json) as unknown);
  }

  private loadGrades(roomId: string): GradeRecord[] {
    const rows = this.db
      .prepare(
        "SELECT grade_id, item_id, judge_name, judge_id, scores_json, total_score, comment, criterion_comments_json, submitted_at, updated_at FROM grades WHERE room_id = ? ORDER BY submitted_at ASC",
      )
      .all(roomId) as unknown as GradeRow[];
    return rows.map((row) => {
      const parsedCriterionComments = JSON.parse(
        row.criterion_comments_json,
      ) as Record<string, string>;
      return {
        id: row.grade_id,
        itemId: row.item_id,
        judgeName: row.judge_name,
        ...(row.judge_id.length > 0 ? { judgeId: row.judge_id } : {}),
        scores: JSON.parse(row.scores_json) as Record<string, number>,
        totalScore: row.total_score,
        comment: row.comment,
        ...(Object.keys(parsedCriterionComments).length > 0
          ? { criterionComments: parsedCriterionComments }
          : {}),
        submittedAt: row.submitted_at,
        updatedAt: row.updated_at,
      };
    });
  }

  private pruneAndLoadLocks(roomId: string): ItemLock[] {
    const now = this.nowProvider();
    this.db
      .prepare("DELETE FROM locks WHERE room_id = ? AND expires_at <= ?")
      .run(roomId, now);
    const rows = this.db
      .prepare(
        "SELECT item_id, judge_name, judge_id, acquired_at, expires_at, last_heartbeat_at FROM locks WHERE room_id = ?",
      )
      .all(roomId) as unknown as LockRow[];
    const mapped: ItemLock[] = rows.map((row) => ({
      itemId: row.item_id,
      judgeName: row.judge_name,
      ...(row.judge_id.length > 0 ? { judgeId: row.judge_id } : {}),
      acquiredAt: row.acquired_at,
      expiresAt: row.expires_at,
      lastHeartbeatAt: row.last_heartbeat_at,
    }));
    return pruneExpiredLocks(mapped, now);
  }

  private requireSnapshot(roomId: string): RoomSnapshot {
    const snapshot = this.getSnapshot(roomId);
    if (snapshot === null) {
      throw new Error(`Room ${roomId} not found.`);
    }
    return snapshot;
  }

  private resolveRoomMediaDir(roomId: string): string {
    const safeRoomId = sanitizePathSegment(roomId);
    const resolved = path.resolve(this.dataDir, safeRoomId, "media");
    if (!resolved.startsWith(`${this.dataDir}${path.sep}`)) {
      throw new Error("Invalid room media directory path.");
    }
    return resolved;
  }

  private resolveSafeMediaFilePath(
    mediaDir: string,
    storedFileName: string,
  ): string {
    const baseName = path.basename(storedFileName);
    const resolved = path.resolve(mediaDir, baseName);
    if (!resolved.startsWith(`${mediaDir}${path.sep}`)) {
      throw new Error("Path traversal detected in media file name.");
    }
    return resolved;
  }
}

function stripDisqualification(item: SubmissionItem): SubmissionItem {
  return {
    id: item.id,
    name: item.name,
    email: item.email,
    tag: item.tag,
    externalUrl: item.externalUrl,
    fileReference: item.fileReference,
    metadata: item.metadata,
    media: item.media,
  };
}

function normalizeRoomRules(rules: RoomRules): RoomRules {
  if (rules.allowBlankScores === true) {
    return {
      ...rules,
      aggregation: "average",
    };
  }
  return rules;
}

function sanitizePathSegment(segment: string): string {
  const cleaned = segment.replaceAll(/[^a-zA-Z0-9_-]/g, "_");
  return cleaned.length > 0 ? cleaned : "room";
}

function buildSafeStoredFileName(itemId: string, fileName: string): string {
  const safeId = sanitizePathSegment(itemId);
  const ext = path
    .extname(path.basename(fileName))
    .replaceAll(/[^.a-zA-Z0-9]/g, "");
  return `${safeId}${ext}`;
}
