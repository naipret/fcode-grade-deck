import { MAX_DISQUALIFY_REASON_LENGTH } from "../config/AppLimits";
import {
  DEFAULT_ICE_SERVERS,
  DEFAULT_P2P_RELAYS,
} from "../config/DefaultRules";
import {
  acquireItemLock,
  heartbeatItemLock,
  pruneExpiredLocks,
  releaseItemLock,
} from "../controller/LockManager";
import {
  computeGradeTotal,
  filterSnapshotForViewer,
  hasRequiredComment,
  reconcileGradesForRubricUpdate,
  requiresGradingLockForItemsUpdate,
  requiresGradingLockForRubricUpdate,
  resolveJudgeKey,
  sanitizeCriterionComments,
  validateGradeScores,
  validateRubricUpdate,
} from "../controller/ScoringEngine";
import type {
  ConnectionStatus,
  GradeRecord,
  MediaUploadEntry,
  OnlineJudgePresence,
  RoomBackup,
  RoomConfig,
  RoomRules,
  RoomSnapshot,
  RoomSummary,
  Rubric,
  RubricRescaleMode,
  SubmissionItem,
} from "../model/DomainTypes";
import {
  computeChallengeProof,
  constantTimeEqual,
  generateNonce,
  hashRoomPassword,
} from "../util/CryptoHelper";
import { toErrorMessage } from "../util/GuardHelper";
import type {
  ConnectionStatusListener,
  CreateRoomRequest,
  IRoomTransport,
  JoinRoomRequest,
  LockActionResponse,
  MediaFetchResult,
  MediaProgressCallback,
  SubmitGradeRequest,
  TransportListener,
} from "./IRoomTransport";
import { IndexedDBStore } from "./IndexedDBStore";
import {
  MediaChunkMetadataSchema,
  P2P_MEDIA_CHUNK_BYTES,
  P2PControlMessageSchema,
  type IP2PNetworkProvider,
  type IP2PRoomConnection,
  type MediaChunkMetadata,
  type P2PControlMessage,
  type P2PJsonValue,
} from "./P2PProtocol";
import { TrysteroNetworkProvider } from "./TrysteroProvider";

const DEFAULT_REQUEST_TIMEOUT_MS = 15000;
const LOCK_PRUNE_INTERVAL_MS = 10000;

interface PendingControlRequest {
  resolve: (message: P2PControlMessage) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingMediaTransfer {
  itemId: string;
  fileName: string;
  mimeType: string;
  totalBytes: number;
  totalChunks: number;
  chunks: (Uint8Array | undefined)[];
  receivedChunks: number;
  receivedBytes: number;
  onProgress?: MediaProgressCallback;
  resolve: (result: MediaFetchResult) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Configuration options for P2PRoomTransport allowing dependency injection in tests.
 */
export interface P2PRoomTransportOptions {
  networkProvider?: IP2PNetworkProvider;
  store?: IndexedDBStore;
  requestTimeoutMs?: number;
  nowProvider?: () => number;
}

/**
 * Serverless WebRTC peer-to-peer room transport backed by Trystero and IndexedDB.
 */
export class P2PRoomTransport implements IRoomTransport {
  public readonly mode = "p2p" as const;

  private readonly networkProvider: IP2PNetworkProvider;
  private readonly store: IndexedDBStore;
  private readonly requestTimeoutMs: number;
  private readonly nowProvider: () => number;
  private readonly listeners = new Set<TransportListener>();
  private readonly statusListeners = new Set<ConnectionStatusListener>();
  private readonly mediaCache = new Map<string, MediaFetchResult>();
  private readonly pendingControl = new Map<string, PendingControlRequest>();
  private readonly pendingMedia = new Map<string, PendingMediaTransfer>();
  private readonly pendingNonces = new Map<string, string>();
  private readonly verifiedPeers = new Set<string>();
  private readonly peerPresence = new Map<string, OnlineJudgePresence>();

  private connection: IP2PRoomConnection | null = null;
  private sendControlFn:
    | ((
        data: P2PJsonValue,
        targetPeers?: string | string[] | null,
      ) => Promise<unknown[]>)
    | null = null;
  private sendMediaFn:
    | ((
        data: Uint8Array,
        targetPeers?: string | string[] | null,
        metadata?: P2PJsonValue,
      ) => Promise<unknown[]>)
    | null = null;

  private snapshot: RoomSnapshot | null = null;
  private connectionStatus: ConnectionStatus = "disconnected";
  private activePasswordHash: string | null = null;
  private activeHostPasswordHash: string | null = null;
  private isHost = false;
  private hostPeerId: string | null = null;
  private hostJudgeId: string | null = null;
  private lockPruneTimer: ReturnType<typeof setInterval> | null = null;

  public constructor(options: P2PRoomTransportOptions = {}) {
    this.networkProvider =
      options.networkProvider ?? new TrysteroNetworkProvider();
    this.store = options.store ?? new IndexedDBStore();
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.nowProvider = options.nowProvider ?? ((): number => Date.now());
  }

  public async createRoom(request: CreateRoomRequest): Promise<RoomSnapshot> {
    await this.leaveRoom();
    const now = this.nowProvider();
    const passwordHash = await hashRoomPassword(
      request.roomId,
      request.password,
    );
    const hostPasswordHash = await hashRoomPassword(
      request.roomId,
      request.hostPassword,
    );
    const normalizedRules: RoomRules =
      request.rules.allowBlankScores === true
        ? { ...request.rules, aggregation: "average" }
        : request.rules;
    const config: RoomConfig = {
      roomId: request.roomId,
      title: request.title,
      hostName: request.hostName,
      createdAt: now,
      rules: normalizedRules,
      rubric: request.rubric,
    };

    const hostJudgeId = request.hostId ?? request.hostName;
    this.hostJudgeId = hostJudgeId;

    const initialSnapshot: RoomSnapshot = {
      config,
      items: request.items,
      grades: [],
      locks: [],
      connectedPeers: 0,
      hostOnline: true,
      onlineJudges: [
        {
          judgeId: hostJudgeId,
          judgeName: request.hostName,
          isHost: true,
          connectedAt: now,
        },
      ],
    };

    await this.store.saveRoomState({
      roomId: request.roomId,
      config,
      passwordHash,
      hostPasswordHash,
      items: request.items,
      grades: [],
      updatedAt: now,
    });
    await this.store.saveMediaEntries(request.roomId, request.mediaEntries);

    this.isHost = true;
    this.activePasswordHash = passwordHash;
    this.activeHostPasswordHash = hostPasswordHash;
    this.snapshot = initialSnapshot;
    this.setConnectionStatus("connected");
    this.connectNetwork(
      request.roomId,
      passwordHash,
      request.rules.p2pRelays,
      request.rules.iceServers,
    );
    this.startHostLockPruning();
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async restoreHostRoom(
    roomId: string,
    password: string,
    judgeId?: string,
  ): Promise<RoomSnapshot> {
    await this.leaveRoom();
    const stored = await this.store.loadRoomState(roomId);
    if (stored === null) {
      throw new Error(`No stored room found for identifier ${roomId}.`);
    }
    const candidateHash = await hashRoomPassword(roomId, password);
    const storedHostPasswordHash =
      stored.hostPasswordHash ?? stored.passwordHash ?? "";
    if (
      storedHostPasswordHash.length === 0 ||
      !constantTimeEqual(candidateHash, storedHostPasswordHash)
    ) {
      throw new Error("Invalid host password for stored host room.");
    }
    const storedPasswordHash =
      stored.passwordHash ?? stored.config.passwordHash ?? "";
    if (storedPasswordHash.length === 0) {
      throw new Error("Stored room password is unavailable.");
    }

    const hostJudgeId = judgeId ?? stored.config.hostName;
    this.isHost = true;
    this.hostJudgeId = hostJudgeId;
    this.activePasswordHash = storedPasswordHash;
    this.activeHostPasswordHash = storedHostPasswordHash;
    this.snapshot = {
      config: stored.config,
      items: stored.items,
      grades: stored.grades,
      locks: [],
      connectedPeers: 0,
      hostOnline: true,
      onlineJudges: [
        {
          judgeId: hostJudgeId,
          judgeName: stored.config.hostName,
          isHost: true,
          connectedAt: this.nowProvider(),
        },
      ],
    };
    this.setConnectionStatus("connected");
    this.connectNetwork(
      roomId,
      storedPasswordHash,
      stored.config.rules.p2pRelays,
      stored.config.rules.iceServers,
    );
    this.startHostLockPruning();
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async joinRoom(request: JoinRoomRequest): Promise<RoomSnapshot> {
    await this.leaveRoom();
    this.isHost = false;
    this.hostPeerId = null;

    const passwordHash = await hashRoomPassword(
      request.roomId,
      request.password,
    );
    const relays = request.p2pRelays ?? [...DEFAULT_P2P_RELAYS];
    const iceServers =
      request.iceServers ?? DEFAULT_ICE_SERVERS.map((entry) => ({ ...entry }));
    this.connectNetwork(request.roomId, passwordHash, relays, iceServers);

    const { peerId, challengeRes } = await this.discoverHostAndChallenge();
    const proof = await computeChallengeProof(passwordHash, challengeRes.nonce);
    const joinReqId = generateNonce(8);
    const joinRes = await this.sendControlAndWait(peerId, {
      type: "join_req",
      requestId: joinReqId,
      judgeName: request.judgeName.trim(),
      ...(request.judgeId !== undefined ? { judgeId: request.judgeId } : {}),
      nonce: challengeRes.nonce,
      proof,
    });

    if (joinRes.type === "auth_err") {
      await this.leaveRoom();
      throw new Error(joinRes.message);
    }
    if (joinRes.type !== "join_ok") {
      await this.leaveRoom();
      throw new Error("Unexpected response during room authentication.");
    }

    this.snapshot = joinRes.snapshot;
    this.setConnectionStatus("connected");
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async authenticateHost(hostPassword: string): Promise<RoomSnapshot> {
    if (this.snapshot === null) {
      throw new Error("No active grading room.");
    }
    if (!this.isHost) {
      throw new Error("Host elevation is only supported in Server mode.");
    }
    const hostPasswordHash = await hashRoomPassword(
      this.snapshot.config.roomId,
      hostPassword,
    );
    const expectedHash =
      this.activeHostPasswordHash ?? this.activePasswordHash ?? "";
    if (!constantTimeEqual(hostPasswordHash, expectedHash)) {
      throw new Error("Invalid host password.");
    }
    return this.getSnapshot();
  }

  public async leaveRoom(): Promise<void> {
    if (this.lockPruneTimer !== null) {
      clearInterval(this.lockPruneTimer);
      this.lockPruneTimer = null;
    }
    this.clearPendingRequests(new Error("Transport session closed."));
    this.pendingNonces.clear();
    this.verifiedPeers.clear();
    this.peerPresence.clear();
    this.mediaCache.clear();
    this.hostPeerId = null;
    this.hostJudgeId = null;
    this.isHost = false;
    this.activePasswordHash = null;
    this.activeHostPasswordHash = null;
    this.snapshot = null;
    this.setConnectionStatus("disconnected");
    this.sendControlFn = null;
    this.sendMediaFn = null;

    if (this.connection !== null) {
      const conn = this.connection;
      this.connection = null;
      await conn.leave();
    }
  }

  public getSnapshot(): Promise<RoomSnapshot> {
    if (this.snapshot === null) {
      return Promise.reject(new Error("No active grading room."));
    }
    return Promise.resolve(structuredClone(this.snapshot));
  }

  public listStoredRooms(): Promise<RoomSummary[]> {
    return this.store.listRoomSummaries();
  }

  public async deleteStoredRoom(
    roomId: string,
    hostPassword?: string,
  ): Promise<void> {
    const stored = await this.store.loadRoomState(roomId);
    if (stored !== null) {
      if (hostPassword === undefined || hostPassword.trim().length === 0) {
        throw new Error("Host password required to delete this room.");
      }
      const expectedHash = stored.hostPasswordHash ?? stored.passwordHash ?? "";
      const providedHash = await hashRoomPassword(roomId, hostPassword.trim());
      if (!constantTimeEqual(providedHash, expectedHash)) {
        throw new Error("Invalid host password.");
      }
    }
    if (this.snapshot?.config.roomId === roomId) {
      await this.leaveRoom();
    }
    await this.store.deleteRoomState(roomId);
  }

  public async updateRules(rules: RoomRules): Promise<RoomSnapshot> {
    const current = this.requireHostSnapshot();
    const normalizedRules: RoomRules =
      rules.allowBlankScores === true
        ? { ...rules, aggregation: "average" }
        : rules;
    const previousMode = current.config.rules.itemLockMode ?? "single";
    const nextMode = normalizedRules.itemLockMode ?? "single";
    const lockedNow =
      normalizedRules.gradingLocked === true &&
      current.config.rules.gradingLocked !== true;
    const switchedToConcurrent =
      previousMode !== "concurrent" && nextMode === "concurrent";
    current.config = { ...current.config, rules: normalizedRules };
    const clearedLocks =
      (switchedToConcurrent || lockedNow) && current.locks.length > 0;
    if (clearedLocks) {
      current.locks = [];
    }
    await this.persistHostSnapshot();
    this.broadcastDelta({ type: "rules_update", rules: normalizedRules });
    if (clearedLocks) {
      this.broadcastDelta({ type: "locks_delta", locks: [] });
    }
    this.broadcastFilteredSnapshots(current);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async updateRubric(
    rubric: Rubric,
    rescaleMode: RubricRescaleMode = "clamp",
  ): Promise<RoomSnapshot> {
    const current = this.requireHostSnapshot();
    const validated = validateRubricUpdate(current.config.rubric, rubric);
    if (
      current.config.rules.gradingLocked !== true &&
      requiresGradingLockForRubricUpdate(current.config.rubric, validated)
    ) {
      throw new Error(
        "Lock grading before adding, deleting, or changing criterion score bounds.",
      );
    }
    current.grades = reconcileGradesForRubricUpdate(
      current.grades,
      current.config.rubric,
      validated,
      current.config.rules.allowNegativeScores,
      rescaleMode,
    );
    current.config = { ...current.config, rubric: validated };
    await this.persistHostSnapshot();
    this.broadcastDelta({ type: "rubric_update", rubric: validated });
    this.broadcastFilteredSnapshots(current);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async updateItems(
    items: SubmissionItem[],
    mediaEntries: MediaUploadEntry[],
  ): Promise<RoomSnapshot> {
    const current = this.requireHostSnapshot();
    const incomingIds = new Set(items.map((item) => item.id));
    for (const existing of current.items) {
      if (!incomingIds.has(existing.id)) {
        throw new Error("Existing submissions cannot be deleted mid-session.");
      }
    }
    if (
      current.config.rules.gradingLocked !== true &&
      requiresGradingLockForItemsUpdate(current.items, items)
    ) {
      throw new Error("Lock grading before adding a submission.");
    }
    const existingById = new Map(
      current.items.map((existing) => [existing.id, existing]),
    );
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
    current.items = mergedItems;
    await this.store.saveMediaEntries(current.config.roomId, mediaEntries);
    for (const entry of mediaEntries) {
      this.mediaCache.delete(entry.itemId);
    }
    await this.persistHostSnapshot();
    this.broadcastDelta({ type: "items_update", items: mergedItems });
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async deleteItem(itemId: string): Promise<RoomSnapshot> {
    const current = this.requireHostSnapshot();
    if (current.config.rules.gradingLocked !== true) {
      throw new Error("Lock grading before deleting a submission.");
    }
    if (!current.items.some((item) => item.id === itemId)) {
      throw new Error(`Submission ${itemId} not found.`);
    }
    current.locks = pruneExpiredLocks(current.locks, this.nowProvider());
    if (
      (current.config.rules.itemLockMode ?? "single") === "single" &&
      current.locks.some((lock) => lock.itemId === itemId)
    ) {
      throw new Error("Unlock this submission before deleting it.");
    }
    current.items = current.items.filter((item) => item.id !== itemId);
    current.grades = current.grades.filter((grade) => grade.itemId !== itemId);
    current.locks = current.locks.filter((lock) => lock.itemId !== itemId);
    this.mediaCache.delete(itemId);
    await this.store.deleteMediaEntry(current.config.roomId, itemId);
    await this.persistHostSnapshot();
    this.broadcastDelta({ type: "item_delete", itemId });
    this.broadcastFilteredSnapshots(current);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async setItemDisqualification(
    itemId: string,
    disqualified: boolean,
    reason?: string,
  ): Promise<RoomSnapshot> {
    const current = this.requireHostSnapshot();
    const target = current.items.find((item) => item.id === itemId);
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
    const actor = current.config.hostName;
    current.items = current.items.map((item) => {
      if (item.id !== itemId) {
        return item;
      }
      if (disqualified) {
        return {
          ...item,
          disqualified: true,
          disqualifiedReason: trimmedReason,
          disqualifiedAt: now,
          disqualifiedBy: actor,
        };
      }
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
    });
    const hadLock = current.locks.some((lock) => lock.itemId === itemId);
    if (disqualified && hadLock) {
      current.locks = current.locks.filter((lock) => lock.itemId !== itemId);
    }
    await this.persistHostSnapshot();
    this.broadcastDelta({
      type: "item_disqualify",
      itemId,
      disqualified,
      ...(disqualified
        ? {
            reason: trimmedReason,
            disqualifiedAt: now,
            disqualifiedBy: actor,
          }
        : {}),
    });
    if (disqualified && hadLock) {
      this.broadcastDelta({ type: "locks_delta", locks: current.locks });
    }
    this.broadcastFilteredSnapshots(current);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async acquireLock(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): Promise<LockActionResponse> {
    if (this.isHost) {
      return this.applyHostAcquireLock(itemId, judgeName, judgeId);
    }
    const peerId = this.requireHostPeerId();
    const response = await this.sendControlAndWait(peerId, {
      type: "lock_req",
      requestId: generateNonce(8),
      itemId,
      judgeName,
      ...(judgeId !== undefined ? { judgeId } : {}),
    });
    if (response.type === "action_err" || response.type === "auth_err") {
      throw new Error(response.message);
    }
    if (response.type !== "lock_res") {
      throw new Error("Unexpected response while acquiring lock.");
    }
    if (response.snapshot !== undefined) {
      this.snapshot = response.snapshot;
    }
    this.emitSnapshot();
    return {
      acquired: response.acquired,
      ...(response.holder !== undefined ? { holder: response.holder } : {}),
      ...(this.snapshot !== null
        ? { snapshot: structuredClone(this.snapshot) }
        : {}),
    };
  }

  public async heartbeatLock(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): Promise<LockActionResponse> {
    if (this.isHost) {
      return this.applyHostHeartbeatLock(itemId, judgeName, judgeId);
    }
    const peerId = this.requireHostPeerId();
    const response = await this.sendControlAndWait(peerId, {
      type: "heartbeat_req",
      requestId: generateNonce(8),
      itemId,
      judgeName,
      ...(judgeId !== undefined ? { judgeId } : {}),
    });
    if (response.type === "action_err" || response.type === "auth_err") {
      throw new Error(response.message);
    }
    if (response.type !== "lock_res") {
      throw new Error("Unexpected response while refreshing lock heartbeat.");
    }
    if (response.snapshot !== undefined) {
      this.snapshot = response.snapshot;
    }
    this.emitSnapshot();
    return {
      acquired: response.acquired,
      ...(response.holder !== undefined ? { holder: response.holder } : {}),
      ...(this.snapshot !== null
        ? { snapshot: structuredClone(this.snapshot) }
        : {}),
    };
  }

  public async releaseLock(
    itemId: string,
    judgeName: string,
    forceHost = false,
    judgeId?: string,
  ): Promise<RoomSnapshot> {
    if (this.isHost) {
      const current = this.requireHostSnapshot();
      current.locks = releaseItemLock(
        current.locks,
        itemId,
        judgeName,
        forceHost,
        judgeId,
      );
      this.broadcastDelta({ type: "locks_delta", locks: current.locks });
      this.emitSnapshot();
      return this.getSnapshot();
    }
    const peerId = this.requireHostPeerId();
    const response = await this.sendControlAndWait(peerId, {
      type: "unlock_req",
      requestId: generateNonce(8),
      itemId,
      judgeName,
      ...(judgeId !== undefined ? { judgeId } : {}),
    });
    if (response.type === "action_err" || response.type === "auth_err") {
      throw new Error(response.message);
    }
    if (response.type !== "action_ok") {
      throw new Error("Unexpected response while releasing lock.");
    }
    if (response.snapshot !== undefined) {
      this.snapshot = response.snapshot;
    }
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async releaseAllLocks(): Promise<RoomSnapshot> {
    const current = this.requireHostSnapshot();
    current.locks = [];
    this.broadcastDelta({ type: "locks_delta", locks: [] });
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public releaseLockBeacon(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): void {
    if (this.isHost && this.snapshot !== null) {
      this.snapshot.locks = releaseItemLock(
        this.snapshot.locks,
        itemId,
        judgeName,
        false,
        judgeId,
      );
      this.broadcastDelta({
        type: "locks_delta",
        locks: this.snapshot.locks,
      });
      return;
    }
    if (this.hostPeerId !== null) {
      const payload: P2PControlMessage = {
        type: "unlock_req",
        requestId: generateNonce(8),
        itemId,
        judgeName,
        ...(judgeId !== undefined ? { judgeId } : {}),
      };
      void this.sendControlToPeer(this.hostPeerId, payload);
    }
  }

  public async submitGrade(request: SubmitGradeRequest): Promise<RoomSnapshot> {
    if (this.isHost) {
      await this.applyHostSubmitGrade(request);
      return this.getSnapshot();
    }
    const peerId = this.requireHostPeerId();
    const response = await this.sendControlAndWait(peerId, {
      type: "grade_req",
      requestId: generateNonce(8),
      itemId: request.itemId,
      judgeName: request.judgeName,
      ...(request.judgeId !== undefined ? { judgeId: request.judgeId } : {}),
      scores: request.scores,
      comment: request.comment,
      ...(request.criterionComments !== undefined
        ? { criterionComments: request.criterionComments }
        : {}),
    });
    if (response.type === "action_err") {
      throw new Error(response.message);
    }
    if (response.type !== "action_ok") {
      throw new Error("Unexpected response while submitting grade.");
    }
    if (response.snapshot !== undefined) {
      this.snapshot = response.snapshot;
    }
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async deleteGrade(
    itemId: string,
    gradeId: string,
  ): Promise<RoomSnapshot> {
    const current = this.requireHostSnapshot();
    current.grades = current.grades.filter(
      (grade) => !(grade.itemId === itemId && grade.id === gradeId),
    );
    await this.persistHostSnapshot();
    this.broadcastDelta({ type: "grade_delete", gradeId });
    this.broadcastFilteredSnapshots(current);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async deleteJudge(judgeKey: string): Promise<RoomSnapshot> {
    const current = this.requireHostSnapshot();
    if (current.config.rules.gradingLocked !== true) {
      throw new Error("Lock grading to delete judge data.");
    }
    const normalizedKey = judgeKey.trim().toLowerCase();
    if (normalizedKey.length === 0) {
      throw new Error("Judge key is required.");
    }
    const hostKey = resolveJudgeKey({
      judgeId: this.hostJudgeId ?? undefined,
      judgeName: current.config.hostName,
    });
    if (normalizedKey === hostKey) {
      throw new Error("You cannot delete your own judge data.");
    }
    current.grades = current.grades.filter(
      (grade) => resolveJudgeKey(grade) !== normalizedKey,
    );
    current.locks = current.locks.filter(
      (lock) => resolveJudgeKey(lock) !== normalizedKey,
    );
    await this.persistHostSnapshot();
    this.broadcastDelta({ type: "judge_delete", judgeKey: normalizedKey });
    this.broadcastFilteredSnapshots(current);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async fetchMedia(
    itemId: string,
    onProgress?: MediaProgressCallback,
  ): Promise<MediaFetchResult> {
    const cached = this.mediaCache.get(itemId);
    if (cached !== undefined) {
      onProgress?.(cached.bytes.byteLength, cached.bytes.byteLength);
      return {
        fileName: cached.fileName,
        mimeType: cached.mimeType,
        bytes: cached.bytes.slice(),
      };
    }

    if (this.isHost) {
      const current = this.requireHostSnapshot();
      const loaded = await this.store.loadMediaEntry(
        current.config.roomId,
        itemId,
      );
      if (loaded === null) {
        throw new Error(`Media payload not found for item ${itemId}.`);
      }
      if (loaded.bytes === undefined) {
        throw new Error(`Media payload is unavailable for item ${itemId}.`);
      }
      const result: MediaFetchResult = {
        fileName: loaded.fileName,
        mimeType: loaded.mimeType,
        bytes: loaded.bytes,
      };
      this.mediaCache.set(itemId, result);
      onProgress?.(result.bytes.byteLength, result.bytes.byteLength);
      return {
        fileName: result.fileName,
        mimeType: result.mimeType,
        bytes: result.bytes.slice(),
      };
    }

    const peerId = this.requireHostPeerId();
    const requestId = generateNonce(8);

    const downloaded = await new Promise<MediaFetchResult>(
      (resolve, reject) => {
        const timer = setTimeout(() => {
          this.pendingMedia.delete(requestId);
          reject(new Error("Timed out waiting for media transfer from host."));
        }, this.requestTimeoutMs);

        this.pendingMedia.set(requestId, {
          itemId,
          fileName: "",
          mimeType: "application/octet-stream",
          totalBytes: 0,
          totalChunks: 0,
          chunks: [],
          receivedChunks: 0,
          receivedBytes: 0,
          onProgress,
          resolve,
          reject,
          timer,
        });

        const sendFn = this.sendControlFn;
        if (sendFn === null) {
          clearTimeout(timer);
          this.pendingMedia.delete(requestId);
          reject(new Error("P2P control channel is not initialized."));
          return;
        }
        const requestMsg: P2PControlMessage = {
          type: "media_req",
          requestId,
          itemId,
        };
        void sendFn(requestMsg as unknown as P2PJsonValue, peerId).catch(
          (error: unknown) => {
            clearTimeout(timer);
            this.pendingMedia.delete(requestId);
            reject(new Error(toErrorMessage(error)));
          },
        );
      },
    );

    this.mediaCache.set(itemId, downloaded);
    return {
      fileName: downloaded.fileName,
      mimeType: downloaded.mimeType,
      bytes: downloaded.bytes.slice(),
    };
  }

  public exportBackup(): Promise<RoomBackup> {
    if (this.snapshot === null) {
      return Promise.reject(new Error("No active room to export."));
    }
    const backup: RoomBackup = {
      version: 1,
      exportedAt: this.nowProvider(),
      config: structuredClone(this.snapshot.config),
      items: structuredClone(this.snapshot.items),
      grades: structuredClone(this.snapshot.grades),
    };
    return Promise.resolve(backup);
  }

  public subscribe(listener: TransportListener): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  public getConnectionStatus(): ConnectionStatus {
    return this.connectionStatus;
  }

  public subscribeConnectionStatus(
    listener: ConnectionStatusListener,
  ): () => void {
    this.statusListeners.add(listener);
    return (): void => {
      this.statusListeners.delete(listener);
    };
  }

  private connectNetwork(
    roomId: string,
    password: string,
    relayUrls: string[],
    iceServers: RoomConfig["rules"]["iceServers"],
  ): void {
    const conn = this.networkProvider.connect({
      roomId,
      password,
      relayUrls,
      iceServers,
    });
    this.connection = conn;

    const [sendControl, onControl] = conn.makeAction<P2PJsonValue>("ctrl");
    const [sendMedia, onMedia] = conn.makeAction<Uint8Array>("media");
    this.sendControlFn = sendControl;
    this.sendMediaFn = sendMedia;

    onControl((data, peerId) => {
      void this.handleControlMessage(data, peerId);
    });
    onMedia((data, _peerId, metadata) => {
      this.handleMediaChunk(data, metadata);
    });

    conn.onPeerJoin(() => {
      if (this.isHost && this.snapshot !== null) {
        this.snapshot.connectedPeers = Object.keys(conn.getPeers()).length;
        this.broadcastDelta({
          type: "peers_update",
          connectedPeers: this.snapshot.connectedPeers,
        });
        this.emitSnapshot();
      }
    });

    conn.onPeerLeave((peerId) => {
      this.verifiedPeers.delete(peerId);
      this.peerPresence.delete(peerId);
      this.pendingNonces.delete(peerId);
      if (this.isHost && this.snapshot !== null) {
        this.snapshot.connectedPeers = Object.keys(conn.getPeers()).length;
        const onlineJudges = this.buildOnlineJudges(this.snapshot);
        this.snapshot.onlineJudges = onlineJudges;
        this.broadcastDelta({
          type: "peers_update",
          connectedPeers: this.snapshot.connectedPeers,
          onlineJudges,
        });
        this.emitSnapshot();
        return;
      }
      if (peerId === this.hostPeerId && this.snapshot !== null) {
        this.snapshot.hostOnline = false;
        this.emitSnapshot();
        this.setConnectionStatus("disconnected");
      }
    });
  }

  private async handleControlMessage(
    raw: P2PJsonValue,
    peerId: string,
  ): Promise<void> {
    const parsed = P2PControlMessageSchema.safeParse(raw);
    if (!parsed.success) {
      return;
    }
    const message = parsed.data;
    if (this.isHost) {
      await this.handleHostMessage(message, peerId);
      return;
    }
    this.handlePeerMessage(message);
  }

  private async handleHostMessage(
    message: P2PControlMessage,
    peerId: string,
  ): Promise<void> {
    if (message.type === "challenge_req") {
      const nonce = generateNonce(16);
      this.pendingNonces.set(peerId, nonce);
      await this.sendControlToPeer(peerId, {
        type: "challenge_res",
        requestId: message.requestId,
        nonce,
      });
      return;
    }
    if (message.type === "join_req") {
      await this.handleHostJoinRequest(message, peerId);
      return;
    }
    if (!this.verifiedPeers.has(peerId)) {
      await this.sendControlToPeer(peerId, {
        type: "auth_err",
        requestId:
          "requestId" in message ? message.requestId : "unauthenticated",
        message: "Peer authentication required.",
      });
      return;
    }
    await this.dispatchVerifiedHostAction(message, peerId);
  }

  private async handleHostJoinRequest(
    message: Extract<P2PControlMessage, { type: "join_req" }>,
    peerId: string,
  ): Promise<void> {
    const current = this.snapshot;
    const expectedNonce = this.pendingNonces.get(peerId);
    if (
      current === null ||
      expectedNonce === undefined ||
      expectedNonce !== message.nonce
    ) {
      await this.sendControlToPeer(peerId, {
        type: "auth_err",
        requestId: message.requestId,
        message: "Authentication challenge expired or missing.",
      });
      return;
    }
    const expectedProof = await computeChallengeProof(
      this.activePasswordHash ?? "",
      expectedNonce,
    );
    if (!constantTimeEqual(message.proof, expectedProof)) {
      await this.sendControlToPeer(peerId, {
        type: "auth_err",
        requestId: message.requestId,
        message: "Incorrect room password.",
      });
      return;
    }

    this.pendingNonces.delete(peerId);
    this.verifiedPeers.add(peerId);
    this.peerPresence.set(peerId, {
      judgeId: message.judgeId ?? message.judgeName,
      judgeName: message.judgeName,
      isHost: false,
      connectedAt: this.nowProvider(),
    });
    current.connectedPeers = Math.max(
      this.verifiedPeers.size,
      this.connection !== null
        ? Object.keys(this.connection.getPeers()).length
        : 0,
    );
    const onlineJudges = this.buildOnlineJudges(current);
    current.onlineJudges = onlineJudges;
    await this.sendControlToPeer(peerId, {
      type: "join_ok",
      requestId: message.requestId,
      snapshot: filterSnapshotForViewer(
        structuredClone(current),
        message.judgeName,
        false,
        message.judgeId,
      ),
    });
    this.broadcastDelta({
      type: "peers_update",
      connectedPeers: current.connectedPeers,
      onlineJudges,
    });
    this.emitSnapshot();
  }

  private async resolveVerifiedPeerJudgeId(
    peerId: string,
    requestId: string,
    claimedJudgeId?: string,
  ): Promise<string | null> {
    const presence = this.peerPresence.get(peerId);
    if (presence === undefined) {
      await this.sendControlToPeer(peerId, {
        type: "action_err",
        requestId,
        message: "Peer presence is not registered.",
      });
      return null;
    }
    if (claimedJudgeId !== undefined && claimedJudgeId !== presence.judgeId) {
      await this.sendControlToPeer(peerId, {
        type: "action_err",
        requestId,
        message: "Judge identity does not match authenticated peer.",
      });
      return null;
    }
    return presence.judgeId;
  }

  private async dispatchVerifiedHostAction(
    message: P2PControlMessage,
    peerId: string,
  ): Promise<void> {
    if (message.type === "lock_req") {
      if (this.snapshot?.config.rules.gradingLocked === true) {
        await this.sendControlToPeer(peerId, {
          type: "action_err",
          requestId: message.requestId,
          message: "Grading is locked by the host.",
        });
        return;
      }
      const verifiedJudgeId = await this.resolveVerifiedPeerJudgeId(
        peerId,
        message.requestId,
        message.judgeId,
      );
      if (verifiedJudgeId === null) {
        return;
      }
      try {
        const result = this.applyHostAcquireLock(
          message.itemId,
          message.judgeName,
          verifiedJudgeId,
        );
        await this.sendControlToPeer(peerId, {
          type: "lock_res",
          requestId: message.requestId,
          acquired: result.acquired,
          ...(result.holder !== undefined ? { holder: result.holder } : {}),
        });
      } catch (error: unknown) {
        await this.sendControlToPeer(peerId, {
          type: "action_err",
          requestId: message.requestId,
          message: toErrorMessage(error),
        });
      }
      return;
    }
    if (message.type === "heartbeat_req") {
      if (this.snapshot?.config.rules.gradingLocked === true) {
        await this.sendControlToPeer(peerId, {
          type: "action_err",
          requestId: message.requestId,
          message: "Grading is locked by the host.",
        });
        return;
      }
      const verifiedJudgeId = await this.resolveVerifiedPeerJudgeId(
        peerId,
        message.requestId,
        message.judgeId,
      );
      if (verifiedJudgeId === null) {
        return;
      }
      try {
        const result = this.applyHostHeartbeatLock(
          message.itemId,
          message.judgeName,
          verifiedJudgeId,
        );
        await this.sendControlToPeer(peerId, {
          type: "lock_res",
          requestId: message.requestId,
          acquired: result.acquired,
          ...(result.holder !== undefined ? { holder: result.holder } : {}),
        });
      } catch (error: unknown) {
        await this.sendControlToPeer(peerId, {
          type: "action_err",
          requestId: message.requestId,
          message: toErrorMessage(error),
        });
      }
      return;
    }
    if (message.type === "unlock_req") {
      const verifiedJudgeId = await this.resolveVerifiedPeerJudgeId(
        peerId,
        message.requestId,
        message.judgeId,
      );
      if (verifiedJudgeId === null) {
        return;
      }
      const updated = await this.releaseLock(
        message.itemId,
        message.judgeName,
        false,
        verifiedJudgeId,
      );
      await this.sendControlToPeer(peerId, {
        type: "action_ok",
        requestId: message.requestId,
        snapshot: this.filterPeerSnapshot(updated, peerId),
      });
      return;
    }
    if (message.type === "grade_req") {
      const verifiedJudgeId = await this.resolveVerifiedPeerJudgeId(
        peerId,
        message.requestId,
        message.judgeId,
      );
      if (verifiedJudgeId === null) {
        return;
      }
      try {
        await this.applyHostSubmitGrade(
          {
            itemId: message.itemId,
            judgeName: message.judgeName,
            judgeId: verifiedJudgeId,
            scores: message.scores,
            comment: message.comment,
            ...(message.criterionComments !== undefined
              ? { criterionComments: message.criterionComments }
              : {}),
          },
          true,
        );
        await this.sendControlToPeer(peerId, {
          type: "action_ok",
          requestId: message.requestId,
          ...(this.snapshot !== null
            ? { snapshot: this.filterPeerSnapshot(this.snapshot, peerId) }
            : {}),
        });
      } catch (error: unknown) {
        await this.sendControlToPeer(peerId, {
          type: "action_err",
          requestId: message.requestId,
          message: toErrorMessage(error),
        });
      }
      return;
    }
    if (message.type === "media_req") {
      await this.streamMediaChunksToPeer(
        peerId,
        message.requestId,
        message.itemId,
      );
    }
  }

  private async streamMediaChunksToPeer(
    peerId: string,
    requestId: string,
    itemId: string,
  ): Promise<void> {
    const current = this.snapshot;
    const sendMedia = this.sendMediaFn;
    if (current === null || sendMedia === null) {
      return;
    }
    const entry = await this.store.loadMediaEntry(
      current.config.roomId,
      itemId,
    );
    if (entry === null) {
      await this.sendControlToPeer(peerId, {
        type: "media_err",
        requestId,
        message: `Media file missing for item ${itemId}.`,
      });
      return;
    }

    if (entry.bytes === undefined) {
      await this.sendControlToPeer(peerId, {
        type: "media_err",
        requestId,
        message: `Media payload is unavailable for item ${itemId}.`,
      });
      return;
    }
    const totalBytes = entry.bytes.byteLength;
    const totalChunks = Math.max(
      1,
      Math.ceil(totalBytes / P2P_MEDIA_CHUNK_BYTES),
    );

    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
      const start = chunkIndex * P2P_MEDIA_CHUNK_BYTES;
      const end = Math.min(totalBytes, start + P2P_MEDIA_CHUNK_BYTES);
      const chunkBytes = entry.bytes.slice(start, end);
      const metadata: MediaChunkMetadata = {
        requestId,
        itemId,
        fileName: entry.fileName,
        mimeType: entry.mimeType,
        totalBytes,
        chunkIndex,
        totalChunks,
      };
      await sendMedia(chunkBytes, peerId, metadata as unknown as P2PJsonValue);
    }
  }

  private handlePeerMessage(message: P2PControlMessage): void {
    if (message.type === "snapshot_sync") {
      this.snapshot = message.snapshot;
      this.emitSnapshot();
      return;
    }
    if (message.type === "locks_delta" && this.snapshot !== null) {
      this.snapshot.locks = message.locks;
      this.emitSnapshot();
      return;
    }
    if (message.type === "grade_upsert" && this.snapshot !== null) {
      this.snapshot.grades = [
        ...this.snapshot.grades.filter(
          (grade) => grade.id !== message.grade.id,
        ),
        message.grade,
      ];
      this.snapshot.locks = message.locks;
      this.emitSnapshot();
      return;
    }
    if (message.type === "grade_delete" && this.snapshot !== null) {
      this.snapshot.grades = this.snapshot.grades.filter(
        (grade) => grade.id !== message.gradeId,
      );
      this.emitSnapshot();
      return;
    }
    if (message.type === "judge_delete" && this.snapshot !== null) {
      const targetKey = message.judgeKey.trim().toLowerCase();
      this.snapshot.grades = this.snapshot.grades.filter(
        (grade) => resolveJudgeKey(grade) !== targetKey,
      );
      this.snapshot.locks = this.snapshot.locks.filter(
        (lock) => resolveJudgeKey(lock) !== targetKey,
      );
      this.emitSnapshot();
      return;
    }
    if (message.type === "rules_update" && this.snapshot !== null) {
      this.snapshot.config.rules = message.rules;
      this.emitSnapshot();
      return;
    }
    if (message.type === "rubric_update" && this.snapshot !== null) {
      this.snapshot.config.rubric = message.rubric;
      this.emitSnapshot();
      return;
    }
    if (message.type === "items_update" && this.snapshot !== null) {
      this.snapshot.items = message.items;
      this.emitSnapshot();
      return;
    }
    if (message.type === "item_delete" && this.snapshot !== null) {
      this.mediaCache.delete(message.itemId);
      this.snapshot.items = this.snapshot.items.filter(
        (item) => item.id !== message.itemId,
      );
      this.snapshot.grades = this.snapshot.grades.filter(
        (grade) => grade.itemId !== message.itemId,
      );
      this.snapshot.locks = this.snapshot.locks.filter(
        (lock) => lock.itemId !== message.itemId,
      );
      if (this.snapshot.gradeCountsByItem !== undefined) {
        this.snapshot.gradeCountsByItem = Object.fromEntries(
          Object.entries(this.snapshot.gradeCountsByItem).filter(
            ([key]) => key !== message.itemId,
          ),
        );
      }
      this.emitSnapshot();
      return;
    }
    if (message.type === "item_disqualify" && this.snapshot !== null) {
      this.snapshot.items = this.snapshot.items.map((item) => {
        if (item.id !== message.itemId) {
          return item;
        }
        if (message.disqualified) {
          return {
            ...item,
            disqualified: true,
            ...(message.reason !== undefined
              ? { disqualifiedReason: message.reason }
              : {}),
            ...(message.disqualifiedAt !== undefined
              ? { disqualifiedAt: message.disqualifiedAt }
              : {}),
            ...(message.disqualifiedBy !== undefined
              ? { disqualifiedBy: message.disqualifiedBy }
              : {}),
          };
        }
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
      });
      if (message.disqualified) {
        this.snapshot.locks = this.snapshot.locks.filter(
          (lock) => lock.itemId !== message.itemId,
        );
      }
      this.emitSnapshot();
      return;
    }
    if (message.type === "peers_update" && this.snapshot !== null) {
      this.snapshot.connectedPeers = message.connectedPeers;
      if (message.onlineJudges !== undefined) {
        this.snapshot.onlineJudges = message.onlineJudges;
      }
      this.emitSnapshot();
      return;
    }
    if (message.type === "media_err") {
      const transfer = this.pendingMedia.get(message.requestId);
      if (transfer !== undefined) {
        clearTimeout(transfer.timer);
        this.pendingMedia.delete(message.requestId);
        transfer.reject(new Error(message.message));
      }
      return;
    }
    if ("requestId" in message) {
      const pending = this.pendingControl.get(message.requestId);
      if (pending !== undefined) {
        clearTimeout(pending.timer);
        this.pendingControl.delete(message.requestId);
        pending.resolve(message);
      }
    }
  }

  private handleMediaChunk(
    chunkData: Uint8Array,
    rawMetadata?: P2PJsonValue,
  ): void {
    const parsedMeta = MediaChunkMetadataSchema.safeParse(rawMetadata);
    if (!parsedMeta.success) {
      return;
    }
    const meta = parsedMeta.data;
    const transfer = this.pendingMedia.get(meta.requestId);
    if (transfer === undefined) {
      return;
    }

    transfer.fileName = meta.fileName;
    transfer.mimeType = meta.mimeType;
    transfer.totalBytes = meta.totalBytes;
    transfer.totalChunks = meta.totalChunks;

    if (transfer.chunks.length !== meta.totalChunks) {
      transfer.chunks = new Array<Uint8Array | undefined>(meta.totalChunks);
    }

    const bytesCopy = chunkData;

    if (transfer.chunks[meta.chunkIndex] === undefined) {
      transfer.chunks[meta.chunkIndex] = bytesCopy;
      transfer.receivedChunks += 1;
      transfer.receivedBytes += bytesCopy.byteLength;
      transfer.onProgress?.(transfer.receivedBytes, transfer.totalBytes);
    }

    if (transfer.receivedChunks < transfer.totalChunks) {
      return;
    }

    clearTimeout(transfer.timer);
    this.pendingMedia.delete(meta.requestId);
    const assembled = assembleChunks(transfer.chunks, transfer.totalBytes);
    transfer.resolve({
      fileName: transfer.fileName,
      mimeType: transfer.mimeType,
      bytes: assembled,
    });
  }

  private applyHostAcquireLock(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): LockActionResponse {
    const current = this.requireHostSnapshot();
    const targetItem = current.items.find((item) => item.id === itemId);
    if (targetItem?.disqualified === true) {
      throw new Error("This submission has been disqualified.");
    }
    if ((current.config.rules.itemLockMode ?? "single") === "concurrent") {
      return {
        acquired: true,
        snapshot: structuredClone(current),
      };
    }
    const result = acquireItemLock(
      current.locks,
      itemId,
      judgeName,
      current.config.rules.lockTimeoutSeconds,
      this.nowProvider(),
      judgeId,
    );
    current.locks = result.locks;
    this.broadcastDelta({ type: "locks_delta", locks: current.locks });
    this.emitSnapshot();
    return {
      acquired: result.acquired,
      ...(result.holder !== undefined ? { holder: result.holder } : {}),
      snapshot: structuredClone(current),
    };
  }

  private applyHostHeartbeatLock(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): LockActionResponse {
    const current = this.requireHostSnapshot();
    const targetItem = current.items.find((item) => item.id === itemId);
    if (targetItem?.disqualified === true) {
      throw new Error("This submission has been disqualified.");
    }
    if ((current.config.rules.itemLockMode ?? "single") === "concurrent") {
      return {
        acquired: true,
        snapshot: structuredClone(current),
      };
    }
    const result = heartbeatItemLock(
      current.locks,
      itemId,
      judgeName,
      current.config.rules.lockTimeoutSeconds,
      this.nowProvider(),
      judgeId,
    );
    current.locks = result.locks;
    this.emitSnapshot();
    return {
      acquired: result.acquired,
      ...(result.holder !== undefined ? { holder: result.holder } : {}),
      snapshot: structuredClone(current),
    };
  }

  private async applyHostSubmitGrade(
    request: SubmitGradeRequest,
    fromPeer = false,
  ): Promise<void> {
    const current = this.requireHostSnapshot();
    const targetItem = current.items.find((item) => item.id === request.itemId);
    if (targetItem === undefined) {
      throw new Error(`Submission ${request.itemId} not found.`);
    }
    if (targetItem.disqualified === true) {
      throw new Error("This submission has been disqualified.");
    }
    if (fromPeer && current.config.rules.gradingLocked === true) {
      throw new Error("Grading is locked by the host.");
    }
    const now = this.nowProvider();
    const judgeKey = resolveJudgeKey(request);
    validateGradeScores(
      request.scores,
      current.config.rubric,
      current.config.rules.allowNegativeScores,
      current.config.rules.allowBlankScores ?? false,
    );
    const sanitizedComments = sanitizeCriterionComments(
      request.criterionComments,
      current.config.rubric,
    );
    if (
      current.config.rules.requireComment === true &&
      !hasRequiredComment(request.comment, sanitizedComments)
    ) {
      throw new Error("A comment or criterion note is required.");
    }
    const totalScore = computeGradeTotal(
      request.scores,
      current.config.rubric,
      current.config.rules.allowNegativeScores,
    );

    const existingIndex = current.grades.findIndex(
      (grade) =>
        grade.itemId === request.itemId && resolveJudgeKey(grade) === judgeKey,
    );
    if (
      fromPeer &&
      !current.config.rules.allowRegrading &&
      existingIndex >= 0
    ) {
      throw new Error("Regrading is disabled for this room.");
    }

    const hasCriterionComments = Object.keys(sanitizedComments).length > 0;
    if (existingIndex >= 0) {
      const existing = current.grades[existingIndex];
      if (existing !== undefined) {
        const updatedGrade: GradeRecord = {
          id: existing.id,
          itemId: existing.itemId,
          judgeName: request.judgeName.trim(),
          ...(request.judgeId !== undefined
            ? { judgeId: request.judgeId }
            : {}),
          scores: { ...request.scores },
          totalScore,
          comment: request.comment,
          ...(hasCriterionComments
            ? { criterionComments: sanitizedComments }
            : {}),
          submittedAt: existing.submittedAt,
          updatedAt: now,
        };
        current.grades[existingIndex] = updatedGrade;
      }
    } else {
      const newGrade: GradeRecord = {
        id: `${request.itemId}:${judgeKey}`,
        itemId: request.itemId,
        judgeName: request.judgeName.trim(),
        ...(request.judgeId !== undefined ? { judgeId: request.judgeId } : {}),
        scores: { ...request.scores },
        totalScore,
        comment: request.comment,
        ...(hasCriterionComments
          ? { criterionComments: sanitizedComments }
          : {}),
        submittedAt: now,
        updatedAt: now,
      };
      current.grades = [...current.grades, newGrade];
    }

    current.locks = releaseItemLock(
      current.locks,
      request.itemId,
      request.judgeName,
      false,
      request.judgeId,
    );
    await this.persistHostSnapshot();
    if (current.config.rules.visibility === "blind") {
      this.broadcastFilteredSnapshots(current);
    } else {
      const savedGrade = current.grades.find(
        (grade) =>
          grade.itemId === request.itemId &&
          resolveJudgeKey(grade) === judgeKey,
      );
      if (savedGrade !== undefined) {
        this.broadcastDelta({
          type: "grade_upsert",
          grade: savedGrade,
          locks: current.locks,
        });
      }
    }
    this.emitSnapshot();
  }

  private buildOnlineJudges(current: RoomSnapshot): OnlineJudgePresence[] {
    const list: OnlineJudgePresence[] = [
      {
        judgeId: this.hostJudgeId ?? current.config.hostName,
        judgeName: current.config.hostName,
        isHost: true,
        connectedAt: current.config.createdAt,
      },
    ];
    for (const presence of this.peerPresence.values()) {
      list.push(presence);
    }
    return list;
  }

  private filterPeerSnapshot(
    snapshot: RoomSnapshot,
    peerId: string,
  ): RoomSnapshot {
    const presence = this.peerPresence.get(peerId);
    if (presence === undefined) {
      return filterSnapshotForViewer(snapshot, "", false);
    }
    return filterSnapshotForViewer(
      snapshot,
      presence.judgeName,
      false,
      presence.judgeId,
    );
  }

  private broadcastFilteredSnapshots(snapshot: RoomSnapshot): void {
    if (!this.isHost || this.sendControlFn === null) {
      return;
    }
    for (const peerId of this.verifiedPeers) {
      const scoped = this.filterPeerSnapshot(snapshot, peerId);
      void this.sendControlToPeer(peerId, {
        type: "snapshot_sync",
        snapshot: scoped,
      });
    }
  }

  private startHostLockPruning(): void {
    this.lockPruneTimer = setInterval(() => {
      if (!this.isHost || this.snapshot === null) {
        return;
      }
      const before = this.snapshot.locks.length;
      const pruned = pruneExpiredLocks(this.snapshot.locks, this.nowProvider());
      if (pruned.length !== before) {
        this.snapshot.locks = pruned;
        this.broadcastDelta({ type: "locks_delta", locks: pruned });
        this.emitSnapshot();
      }
    }, LOCK_PRUNE_INTERVAL_MS);
  }

  private discoverHostAndChallenge(): Promise<{
    peerId: string;
    challengeRes: Extract<P2PControlMessage, { type: "challenge_res" }>;
  }> {
    const conn = this.connection;
    const sendFn = this.sendControlFn;
    if (conn === null || sendFn === null) {
      return Promise.reject(new Error("P2P room connection is closed."));
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const requestIds = new Set<string>();
      const challengedPeers = new Set<string>();
      const timer = setTimeout(() => {
        settled = true;
        for (const requestId of requestIds) {
          const pending = this.pendingControl.get(requestId);
          if (pending !== undefined) {
            clearTimeout(pending.timer);
            this.pendingControl.delete(requestId);
          }
        }
        reject(new Error("Timed out discovering an authenticated room host."));
      }, this.requestTimeoutMs);

      const challengePeer = (peerId: string): void => {
        if (settled || challengedPeers.has(peerId)) {
          return;
        }
        challengedPeers.add(peerId);
        const requestId = generateNonce(8);
        requestIds.add(requestId);
        const requestTimer = setTimeout(() => {
          this.pendingControl.delete(requestId);
        }, this.requestTimeoutMs);
        this.pendingControl.set(requestId, {
          resolve: (message) => {
            if (settled || message.type !== "challenge_res") {
              return;
            }
            settled = true;
            clearTimeout(timer);
            for (const pendingId of requestIds) {
              const pending = this.pendingControl.get(pendingId);
              if (pending !== undefined) {
                clearTimeout(pending.timer);
                this.pendingControl.delete(pendingId);
              }
            }
            this.hostPeerId = peerId;
            resolve({ peerId, challengeRes: message });
          },
          reject: () => undefined,
          timer: requestTimer,
        });
        void sendFn(
          {
            type: "challenge_req",
            requestId,
          },
          peerId,
        ).catch(() => {
          clearTimeout(requestTimer);
          this.pendingControl.delete(requestId);
        });
      };

      conn.onPeerJoin(challengePeer);
      for (const peerId of Object.keys(conn.getPeers())) {
        challengePeer(peerId);
      }
    });
  }

  private sendControlAndWait(
    peerId: string,
    message: P2PControlMessage,
  ): Promise<P2PControlMessage> {
    const sendFn = this.sendControlFn;
    if (sendFn === null) {
      return Promise.reject(new Error("P2P control channel is not connected."));
    }
    const requestId =
      "requestId" in message ? message.requestId : generateNonce(8);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingControl.delete(requestId);
        reject(new Error("Timed out waiting for host response."));
      }, this.requestTimeoutMs);

      this.pendingControl.set(requestId, { resolve, reject, timer });
      void sendFn(message as unknown as P2PJsonValue, peerId).catch(
        (error: unknown) => {
          clearTimeout(timer);
          this.pendingControl.delete(requestId);
          reject(new Error(toErrorMessage(error)));
        },
      );
    });
  }

  private async sendControlToPeer(
    peerId: string,
    message: P2PControlMessage,
  ): Promise<void> {
    if (this.sendControlFn === null) {
      return;
    }
    await this.sendControlFn(message as unknown as P2PJsonValue, peerId);
  }

  private broadcastDelta(
    message: Extract<
      P2PControlMessage,
      {
        type:
          | "locks_delta"
          | "grade_upsert"
          | "grade_delete"
          | "judge_delete"
          | "rules_update"
          | "rubric_update"
          | "items_update"
          | "item_delete"
          | "item_disqualify"
          | "peers_update";
      }
    >,
  ): void {
    if (!this.isHost || this.snapshot === null || this.sendControlFn === null) {
      return;
    }
    if (this.verifiedPeers.size === 0) {
      return;
    }
    const targets = Array.from(this.verifiedPeers);
    void this.sendControlFn(message as unknown as P2PJsonValue, targets);
  }

  private async persistHostSnapshot(): Promise<void> {
    if (this.snapshot === null) {
      return;
    }
    await this.store.saveRoomState({
      roomId: this.snapshot.config.roomId,
      config: this.snapshot.config,
      passwordHash: this.activePasswordHash ?? undefined,
      hostPasswordHash: this.activeHostPasswordHash ?? undefined,
      items: this.snapshot.items,
      grades: this.snapshot.grades,
      updatedAt: this.nowProvider(),
    });
  }

  private emitSnapshot(): void {
    if (this.snapshot === null) {
      return;
    }
    const copy = structuredClone(this.snapshot);
    for (const listener of this.listeners) {
      listener(copy);
    }
  }

  private setConnectionStatus(status: ConnectionStatus): void {
    if (this.connectionStatus === status) {
      return;
    }
    this.connectionStatus = status;
    for (const listener of this.statusListeners) {
      listener(status);
    }
  }

  private clearPendingRequests(reason: Error): void {
    for (const pending of this.pendingControl.values()) {
      clearTimeout(pending.timer);
      pending.reject(reason);
    }
    this.pendingControl.clear();
    for (const transfer of this.pendingMedia.values()) {
      clearTimeout(transfer.timer);
      transfer.reject(reason);
    }
    this.pendingMedia.clear();
  }

  private requireHostSnapshot(): RoomSnapshot {
    if (!this.isHost || this.snapshot === null) {
      throw new Error("Host authority is required for this operation.");
    }
    return this.snapshot;
  }

  private requireHostPeerId(): string {
    if (this.hostPeerId === null) {
      throw new Error("Not connected to a room host peer.");
    }
    return this.hostPeerId;
  }
}

function assembleChunks(
  chunks: readonly (Uint8Array | undefined)[],
  totalBytes: number,
): Uint8Array {
  const output = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    if (chunk === undefined) {
      continue;
    }
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}
