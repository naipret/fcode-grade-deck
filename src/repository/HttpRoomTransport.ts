import { z } from "zod";
import type { LockMutationResult } from "../controller/LockManager";
import {
  ItemLockSchema,
  OnlineJudgePresenceSchema,
  RoomBackupSchema,
  RoomRulesSchema,
  RoomSnapshotSchema,
  RubricSchema,
  SubmissionItemSchema,
} from "../model/DomainSchemas";
import type {
  ConnectionStatus,
  MediaUploadEntry,
  RoomBackup,
  RoomRules,
  RoomSnapshot,
  RoomSummary,
  Rubric,
  RubricRescaleMode,
  SubmissionItem,
} from "../model/DomainTypes";
import { hashRoomPassword } from "../util/CryptoHelper";
import { readMediaUploadBytes } from "../util/MediaHelper";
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

/**
 * Configuration options for HttpRoomTransport.
 */
export interface HttpRoomTransportOptions {
  baseUrl?: string;
}

/**
 * HTTP REST and Server-Sent Events room transport communicating with LocalServer.
 */
export class HttpRoomTransport implements IRoomTransport {
  public readonly mode = "http" as const;

  private readonly baseUrl: string;
  private readonly listeners = new Set<TransportListener>();
  private readonly statusListeners = new Set<ConnectionStatusListener>();
  private readonly mediaCache = new Map<string, MediaFetchResult>();

  private activeRoomId: string | null = null;
  private activeSessionToken: string | null = null;
  private snapshot: RoomSnapshot | null = null;
  private eventSource: EventSource | null = null;
  private connectionStatus: ConnectionStatus = "disconnected";
  private hasOpenedEventStream = false;
  private networkListenersCleanup: (() => void) | null = null;

  public constructor(options: HttpRoomTransportOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "").replace(/\/+$/, "");
  }

  public async createRoom(request: CreateRoomRequest): Promise<RoomSnapshot> {
    await this.leaveRoom();
    const passwordHash = await hashRoomPassword(
      request.roomId,
      request.password,
    );
    const hostPasswordHash = await hashRoomPassword(
      request.roomId,
      request.hostPassword || request.password,
    );

    const response = await this.fetchJson<{
      token: string;
      snapshot: RoomSnapshot;
    }>("/api/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomId: request.roomId,
        title: request.title,
        hostName: request.hostName,
        ...(request.hostId !== undefined ? { hostId: request.hostId } : {}),
        passwordHash,
        hostPasswordHash,
        rules: request.rules,
        rubric: request.rubric,
        items: request.items,
      }),
    });

    this.activeRoomId = request.roomId;
    this.activeSessionToken = response.token;

    for (const entry of request.mediaEntries) {
      await this.uploadMediaEntry(request.roomId, entry);
    }

    const latest = await this.fetchRoomSnapshot(request.roomId, response.token);
    this.snapshot = latest ?? RoomSnapshotSchema.parse(response.snapshot);
    this.setConnectionStatus("connected");
    this.connectEventStream(request.roomId, response.token);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async restoreHostRoom(
    roomId: string,
    password: string,
    judgeId?: string,
  ): Promise<RoomSnapshot> {
    await this.leaveRoom();
    const passwordHash = await hashRoomPassword(roomId, password);
    const response = await this.fetchJson<{
      token: string;
      snapshot: RoomSnapshot;
    }>(`/api/rooms/${encodeURIComponent(roomId)}/restore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        passwordHash,
        ...(judgeId !== undefined ? { judgeId } : {}),
      }),
    });
    this.activeRoomId = roomId;
    this.activeSessionToken = response.token;
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.setConnectionStatus("connected");
    this.connectEventStream(roomId, response.token);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async joinRoom(request: JoinRoomRequest): Promise<RoomSnapshot> {
    await this.leaveRoom();
    const passwordHash = await hashRoomPassword(
      request.roomId,
      request.password,
    );
    const response = await this.fetchJson<{
      token: string;
      snapshot: RoomSnapshot;
    }>(`/api/rooms/${encodeURIComponent(request.roomId)}/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        passwordHash,
        judgeName: request.judgeName,
        ...(request.judgeId !== undefined ? { judgeId: request.judgeId } : {}),
      }),
    });
    this.activeRoomId = request.roomId;
    this.activeSessionToken = response.token;
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.setConnectionStatus("connected");
    this.connectEventStream(request.roomId, response.token);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async authenticateHost(hostPassword: string): Promise<RoomSnapshot> {
    const { roomId, token } = this.requireSession();
    const hostPasswordHash = await hashRoomPassword(roomId, hostPassword);
    const response = await this.fetchJson<{
      token: string;
      snapshot: RoomSnapshot;
    }>(`/api/rooms/${encodeURIComponent(roomId)}/host-auth`, {
      method: "POST",
      headers: this.buildBearerHeaders(token, "application/json"),
      body: JSON.stringify({ hostPasswordHash }),
    });
    this.activeSessionToken = response.token;
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.emitSnapshot();
    return structuredClone(this.snapshot);
  }

  public async leaveRoom(): Promise<void> {
    this.detachNetworkListeners();
    if (this.eventSource !== null) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.hasOpenedEventStream = false;
    const roomId = this.activeRoomId;
    const token = this.activeSessionToken;
    this.mediaCache.clear();
    this.activeRoomId = null;
    this.activeSessionToken = null;
    this.snapshot = null;
    this.setConnectionStatus("disconnected");
    if (roomId !== null && token !== null) {
      try {
        await fetch(
          `${this.baseUrl}/api/rooms/${encodeURIComponent(roomId)}/leave`,
          {
            method: "POST",
            headers: this.buildBearerHeaders(token),
          },
        );
      } catch {
        return;
      }
    }
  }

  public async getSnapshot(): Promise<RoomSnapshot> {
    const { roomId, token } = this.requireSession();
    const fresh = await this.fetchRoomSnapshot(roomId, token);
    if (fresh !== null) {
      this.snapshot = fresh;
      this.emitSnapshot();
    }
    if (this.snapshot === null) {
      throw new Error("Room state is unavailable.");
    }
    return structuredClone(this.snapshot);
  }

  public async listStoredRooms(): Promise<RoomSummary[]> {
    const response = await this.fetchJson<{ rooms: RoomSummary[] }>(
      "/api/rooms",
      { method: "GET" },
    );
    return response.rooms;
  }

  public async deleteStoredRoom(
    roomId: string,
    hostPassword?: string,
  ): Promise<void> {
    if (hostPassword === undefined || hostPassword.trim().length === 0) {
      throw new Error("Host password required to delete this room.");
    }
    const hostPasswordHash = await hashRoomPassword(roomId, hostPassword);
    await this.fetchJson<{ ok: boolean }>(
      `/api/rooms/${encodeURIComponent(roomId)}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostPasswordHash }),
      },
    );
    if (this.activeRoomId === roomId) {
      await this.leaveRoom();
    }
  }

  public async updateRules(rules: RoomRules): Promise<RoomSnapshot> {
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/rules`,
      {
        method: "PUT",
        headers: this.buildBearerHeaders(token, "application/json"),
        body: JSON.stringify({ rules }),
      },
    );
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.emitSnapshot();
    return structuredClone(this.snapshot);
  }

  public async updateRubric(
    rubric: Rubric,
    rescaleMode?: RubricRescaleMode,
  ): Promise<RoomSnapshot> {
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/rubric`,
      {
        method: "PUT",
        headers: this.buildBearerHeaders(token, "application/json"),
        body: JSON.stringify({
          rubric,
          ...(rescaleMode !== undefined ? { rescaleMode } : {}),
        }),
      },
    );
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.emitSnapshot();
    return structuredClone(this.snapshot);
  }

  public async updateItems(
    items: SubmissionItem[],
    mediaEntries: MediaUploadEntry[],
  ): Promise<RoomSnapshot> {
    const { roomId, token } = this.requireSession();
    await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/items`,
      {
        method: "PUT",
        headers: this.buildBearerHeaders(token, "application/json"),
        body: JSON.stringify({ items }),
      },
    );
    for (const entry of mediaEntries) {
      await this.uploadMediaEntry(roomId, entry);
      this.mediaCache.delete(entry.itemId);
    }
    return this.getSnapshot();
  }

  public async deleteItem(itemId: string): Promise<RoomSnapshot> {
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}`,
      {
        method: "DELETE",
        headers: this.buildBearerHeaders(token),
      },
    );
    this.mediaCache.delete(itemId);
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.emitSnapshot();
    return structuredClone(this.snapshot);
  }

  public async setItemDisqualification(
    itemId: string,
    disqualified: boolean,
    reason?: string,
  ): Promise<RoomSnapshot> {
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}/disqualification`,
      {
        method: "PUT",
        headers: this.buildBearerHeaders(token, "application/json"),
        body: JSON.stringify({
          disqualified,
          ...(reason !== undefined ? { reason } : {}),
        }),
      },
    );
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.emitSnapshot();
    return structuredClone(this.snapshot);
  }

  public async acquireLock(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): Promise<LockActionResponse> {
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<
      Omit<LockMutationResult, "locks"> & { snapshot?: RoomSnapshot }
    >(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}/lock`,
      {
        method: "POST",
        headers: this.buildBearerHeaders(token, "application/json"),
        body: JSON.stringify({ judgeName, judgeId }),
      },
    );
    if (response.snapshot !== undefined) {
      this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
      this.emitSnapshot();
    }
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
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<
      Omit<LockMutationResult, "locks"> & { snapshot?: RoomSnapshot }
    >(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}/heartbeat`,
      {
        method: "POST",
        headers: this.buildBearerHeaders(token, "application/json"),
        body: JSON.stringify({ judgeName, judgeId }),
      },
    );
    if (response.snapshot !== undefined) {
      this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
      this.emitSnapshot();
    }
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
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}/unlock`,
      {
        method: "POST",
        headers: this.buildBearerHeaders(token, "application/json"),
        body: JSON.stringify({ judgeName, judgeId, forceHost }),
      },
    );
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.emitSnapshot();
    return structuredClone(this.snapshot);
  }

  public releaseLockBeacon(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): void {
    if (this.activeRoomId === null || this.activeSessionToken === null) {
      return;
    }
    const url = `${this.baseUrl}/api/rooms/${encodeURIComponent(this.activeRoomId)}/items/${encodeURIComponent(itemId)}/unlock`;
    const body = JSON.stringify({
      judgeName,
      judgeId,
      forceHost: false,
      token: this.activeSessionToken,
    });
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.sendBeacon === "function"
    ) {
      const blob = new Blob([body], { type: "text/plain" });
      navigator.sendBeacon(url, blob);
      return;
    }
    void fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    });
  }

  public async releaseAllLocks(): Promise<RoomSnapshot> {
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/unlock-all`,
      {
        method: "POST",
        headers: this.buildBearerHeaders(token),
      },
    );
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.emitSnapshot();
    return structuredClone(this.snapshot);
  }

  public async submitGrade(request: SubmitGradeRequest): Promise<RoomSnapshot> {
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(request.itemId)}/grades`,
      {
        method: "POST",
        headers: this.buildBearerHeaders(token, "application/json"),
        body: JSON.stringify({
          judgeName: request.judgeName,
          judgeId: request.judgeId,
          scores: request.scores,
          comment: request.comment,
          ...(request.criterionComments !== undefined
            ? { criterionComments: request.criterionComments }
            : {}),
        }),
      },
    );
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.emitSnapshot();
    return structuredClone(this.snapshot);
  }

  public async deleteGrade(
    itemId: string,
    gradeId: string,
  ): Promise<RoomSnapshot> {
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}/grades/${encodeURIComponent(gradeId)}`,
      {
        method: "DELETE",
        headers: this.buildBearerHeaders(token),
      },
    );
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.emitSnapshot();
    return structuredClone(this.snapshot);
  }

  public async deleteJudge(judgeKey: string): Promise<RoomSnapshot> {
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/judges`,
      {
        method: "DELETE",
        headers: this.buildBearerHeaders(token, "application/json"),
        body: JSON.stringify({ judgeKey }),
      },
    );
    this.snapshot = RoomSnapshotSchema.parse(response.snapshot);
    this.emitSnapshot();
    return structuredClone(this.snapshot);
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

    const { roomId, token } = this.requireSession();
    const url = `${this.baseUrl}/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}/media`;
    const response = await fetch(url, {
      method: "GET",
      headers: this.buildBearerHeaders(token),
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch media (${String(response.status)}).`);
    }

    const contentLength = Number(response.headers.get("content-length") ?? "0");
    const mimeType =
      response.headers.get("content-type") ?? "application/octet-stream";
    const fileName = parseContentDispositionFileName(
      response.headers.get("content-disposition"),
      itemId,
    );

    const bytes = await readStreamWithProgress(
      response,
      contentLength,
      onProgress,
    );
    const result: MediaFetchResult = { fileName, mimeType, bytes };
    this.mediaCache.set(itemId, result);
    return {
      fileName: result.fileName,
      mimeType: result.mimeType,
      bytes: result.bytes.slice(),
    };
  }

  public async exportBackup(): Promise<RoomBackup> {
    const { roomId, token } = this.requireSession();
    const response = await this.fetchJson<{ backup: unknown }>(
      `/api/rooms/${encodeURIComponent(roomId)}/backup`,
      {
        method: "GET",
        headers: this.buildBearerHeaders(token),
      },
    );
    return RoomBackupSchema.parse(response.backup);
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

  private async fetchRoomSnapshot(
    roomId: string,
    token: string,
  ): Promise<RoomSnapshot | null> {
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/snapshot`,
      {
        method: "GET",
        headers: this.buildBearerHeaders(token),
      },
    );
    return RoomSnapshotSchema.parse(response.snapshot);
  }

  private async uploadMediaEntry(
    roomId: string,
    entry: MediaUploadEntry,
  ): Promise<void> {
    const token = this.activeSessionToken ?? "";
    const url = `${this.baseUrl}/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(entry.itemId)}/media`;
    const bytes = await readMediaUploadBytes(entry);
    const bodyCopy = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(bodyCopy).set(bytes);
    const response = await fetch(url, {
      method: "PUT",
      headers: {
        ...this.buildBearerHeaders(token, entry.mimeType),
        "X-Media-Filename": encodeURIComponent(entry.fileName),
      },
      body: bodyCopy,
    });
    if (!response.ok) {
      throw new Error(
        `Failed to upload media for item ${entry.itemId} (${String(response.status)}).`,
      );
    }
  }

  private connectEventStream(roomId: string, token: string): void {
    if (typeof EventSource === "undefined") {
      return;
    }
    if (this.eventSource !== null) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.hasOpenedEventStream = false;
    this.attachNetworkListeners();
    const url = `${this.baseUrl}/api/rooms/${encodeURIComponent(roomId)}/events?token=${encodeURIComponent(token)}`;
    const source = new EventSource(url);
    source.onopen = (): void => {
      if (
        this.hasOpenedEventStream ||
        this.connectionStatus === "reconnecting"
      ) {
        void this.resyncOnSseOpen(roomId, token, source);
        return;
      }
      this.hasOpenedEventStream = true;
      this.setConnectionStatus("connected");
    };
    source.onerror = (): void => {
      void this.handleSseError(roomId, token, source);
    };
    source.addEventListener("snapshot_sync", (event) => {
      const payload = parseSsePayload(
        event,
        z.object({ snapshot: RoomSnapshotSchema }),
      );
      if (payload !== null) {
        this.snapshot = payload.snapshot;
        this.emitSnapshot();
      }
    });
    source.addEventListener("locks_delta", (event) => {
      const payload = parseSsePayload(
        event,
        z.object({ locks: z.array(ItemLockSchema) }),
      );
      if (payload !== null && this.snapshot !== null) {
        this.snapshot.locks = payload.locks;
        this.emitSnapshot();
      }
    });
    source.addEventListener("grade_delete", (event) => {
      const payload = parseSsePayload(
        event,
        z.object({ gradeId: z.string().min(1) }),
      );
      if (payload !== null && this.snapshot !== null) {
        this.snapshot.grades = this.snapshot.grades.filter(
          (grade) => grade.id !== payload.gradeId,
        );
        this.emitSnapshot();
      }
    });
    source.addEventListener("rules_update", (event) => {
      const payload = parseSsePayload(
        event,
        z.object({ rules: RoomRulesSchema }),
      );
      if (payload !== null && this.snapshot !== null) {
        this.snapshot.config.rules = payload.rules;
        this.emitSnapshot();
      }
    });
    source.addEventListener("rubric_update", (event) => {
      const payload = parseSsePayload(
        event,
        z.object({ rubric: RubricSchema }),
      );
      if (payload !== null && this.snapshot !== null) {
        this.snapshot.config.rubric = payload.rubric;
        this.emitSnapshot();
      }
    });
    source.addEventListener("items_update", (event) => {
      const payload = parseSsePayload(
        event,
        z.object({ items: z.array(SubmissionItemSchema) }),
      );
      if (payload !== null && this.snapshot !== null) {
        this.snapshot.items = payload.items;
        this.emitSnapshot();
      }
    });
    source.addEventListener("item_delete", (event) => {
      const payload = parseSsePayload(
        event,
        z.object({ itemId: z.string().min(1) }),
      );
      if (payload !== null && this.snapshot !== null) {
        this.mediaCache.delete(payload.itemId);
        this.snapshot.items = this.snapshot.items.filter(
          (item) => item.id !== payload.itemId,
        );
        this.snapshot.grades = this.snapshot.grades.filter(
          (grade) => grade.itemId !== payload.itemId,
        );
        this.snapshot.locks = this.snapshot.locks.filter(
          (lock) => lock.itemId !== payload.itemId,
        );
        if (this.snapshot.gradeCountsByItem !== undefined) {
          this.snapshot.gradeCountsByItem = Object.fromEntries(
            Object.entries(this.snapshot.gradeCountsByItem).filter(
              ([key]) => key !== payload.itemId,
            ),
          );
        }
        this.emitSnapshot();
      }
    });
    source.addEventListener("peers_update", (event) => {
      const payload = parseSsePayload(
        event,
        z.object({
          connectedPeers: z.number().int().nonnegative(),
          onlineJudges: z.array(OnlineJudgePresenceSchema).optional(),
        }),
      );
      if (payload !== null && this.snapshot !== null) {
        this.snapshot.connectedPeers = payload.connectedPeers;
        if (payload.onlineJudges !== undefined) {
          this.snapshot.onlineJudges = payload.onlineJudges;
        }
        this.emitSnapshot();
      }
    });
    this.eventSource = source;
  }

  private async fetchJson<T>(path: string, init: RequestInit): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, init);
    const text = await response.text();
    const parsed: unknown = text.length > 0 ? JSON.parse(text) : {};
    if (!response.ok) {
      const errorMessage =
        typeof parsed === "object" &&
        parsed !== null &&
        "error" in parsed &&
        typeof (parsed as Record<string, unknown>).error === "string"
          ? ((parsed as Record<string, unknown>).error as string)
          : `HTTP request failed with status ${String(response.status)}.`;
      if (
        response.status === 401 &&
        (errorMessage === "Invalid or expired room session." ||
          errorMessage === "Authentication token is required.")
      ) {
        if (this.eventSource !== null) {
          this.eventSource.close();
          this.eventSource = null;
        }
        this.setConnectionStatus("disconnected");
      }
      throw new Error(errorMessage);
    }
    return parsed as T;
  }

  private buildBearerHeaders(
    token: string,
    contentType?: string,
  ): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };
    if (contentType !== undefined) {
      headers["Content-Type"] = contentType;
    }
    return headers;
  }

  private requireSession(): { roomId: string; token: string } {
    if (this.activeRoomId === null || this.activeSessionToken === null) {
      throw new Error("No active HTTP room session.");
    }
    return {
      roomId: this.activeRoomId,
      token: this.activeSessionToken,
    };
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

  private async resyncOnSseOpen(
    roomId: string,
    token: string,
    source: EventSource,
  ): Promise<void> {
    try {
      const response = await fetch(
        `${this.baseUrl}/api/rooms/${encodeURIComponent(roomId)}/snapshot`,
        {
          method: "GET",
          headers: this.buildBearerHeaders(token),
        },
      );
      if (
        this.eventSource !== source ||
        this.activeRoomId !== roomId ||
        this.activeSessionToken !== token
      ) {
        return;
      }
      if (response.status === 401) {
        this.disconnectExpiredSession(source);
        return;
      }
      if (!response.ok) {
        return;
      }
      const parsed = (await response.json()) as { snapshot: unknown };
      this.snapshot = RoomSnapshotSchema.parse(parsed.snapshot);
      this.setConnectionStatus("connected");
      this.emitSnapshot();
    } catch {
      return;
    }
  }

  private async handleSseError(
    roomId: string,
    token: string,
    source: EventSource,
  ): Promise<void> {
    if (
      this.eventSource !== source ||
      this.activeRoomId !== roomId ||
      this.activeSessionToken !== token
    ) {
      return;
    }
    this.setConnectionStatus("reconnecting");
    try {
      const response = await fetch(
        `${this.baseUrl}/api/rooms/${encodeURIComponent(roomId)}/snapshot`,
        {
          method: "GET",
          headers: this.buildBearerHeaders(token),
        },
      );
      if (
        this.eventSource !== source ||
        this.activeRoomId !== roomId ||
        this.activeSessionToken !== token
      ) {
        return;
      }
      if (response.status === 401) {
        this.disconnectExpiredSession(source);
        return;
      }
      if (response.ok) {
        const parsed = (await response.json()) as { snapshot: unknown };
        this.snapshot = RoomSnapshotSchema.parse(parsed.snapshot);
        this.setConnectionStatus("connected");
        this.emitSnapshot();
      }
    } catch {
      return;
    }
  }

  private disconnectExpiredSession(source: EventSource): void {
    this.detachNetworkListeners();
    if (this.eventSource === source) {
      source.close();
      this.eventSource = null;
    }
    this.setConnectionStatus("disconnected");
  }

  private attachNetworkListeners(): void {
    if (
      typeof window === "undefined" ||
      this.networkListenersCleanup !== null
    ) {
      return;
    }
    const handleOffline = (): void => {
      if (
        this.activeRoomId !== null &&
        this.activeSessionToken !== null &&
        this.connectionStatus === "connected"
      ) {
        this.setConnectionStatus("reconnecting");
      }
    };
    const handleOnline = (): void => {
      if (
        this.activeRoomId === null ||
        this.activeSessionToken === null ||
        this.connectionStatus === "disconnected"
      ) {
        return;
      }
      const roomId = this.activeRoomId;
      const token = this.activeSessionToken;
      if (
        this.eventSource === null ||
        (typeof EventSource !== "undefined" &&
          this.eventSource.readyState === EventSource.CLOSED)
      ) {
        this.connectEventStream(roomId, token);
      }
      if (this.eventSource !== null) {
        void this.resyncOnSseOpen(roomId, token, this.eventSource);
      }
    };
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    this.networkListenersCleanup = (): void => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }

  private detachNetworkListeners(): void {
    if (this.networkListenersCleanup !== null) {
      this.networkListenersCleanup();
      this.networkListenersCleanup = null;
    }
  }
}

function parseSsePayload<T>(event: Event, schema: z.ZodType<T>): T | null {
  try {
    const message = event as MessageEvent<string>;
    const parsed: unknown = JSON.parse(message.data);
    const result = schema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

async function readStreamWithProgress(
  response: Response,
  totalBytes: number,
  onProgress?: MediaProgressCallback,
): Promise<Uint8Array> {
  if (response.body === null) {
    const arrayBuffer = await response.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    onProgress?.(bytes.byteLength, bytes.byteLength);
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  let step = await reader.read();
  while (!step.done) {
    chunks.push(step.value);
    received += step.value.byteLength;
    onProgress?.(received, totalBytes > 0 ? totalBytes : received);
    step = await reader.read();
  }

  const combined = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function parseContentDispositionFileName(
  headerValue: string | null,
  fallback: string,
): string {
  if (headerValue === null) {
    return fallback;
  }
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(headerValue);
  if (utf8Match?.[1] !== undefined) {
    return decodeURIComponent(utf8Match[1]);
  }
  const plainMatch = /filename="([^"]+)"/i.exec(headerValue);
  if (plainMatch?.[1] !== undefined) {
    return plainMatch[1];
  }
  return fallback;
}
