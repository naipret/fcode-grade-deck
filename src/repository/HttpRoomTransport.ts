import { z } from "zod";
import {
  GradeRecordSchema,
  ItemLockSchema,
  RoomBackupSchema,
  RoomRulesSchema,
  RoomSnapshotSchema,
  SubmissionItemSchema,
} from "../model/DomainSchemas";
import type {
  MediaUploadEntry,
  RoomBackup,
  RoomRules,
  RoomSnapshot,
  RoomSummary,
  SubmissionItem,
} from "../model/DomainTypes";
import { hashRoomPassword } from "../util/CryptoHelper";
import { readMediaUploadBytes } from "../util/MediaHelper";
import type {
  CreateRoomRequest,
  IRoomTransport,
  JoinRoomRequest,
  LockActionResponse,
  MediaFetchResult,
  MediaProgressCallback,
  SubmitGradeRequest,
  TransportListener,
} from "./IRoomTransport";
import type { LockMutationResult } from "../controller/LockManager";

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
  private readonly mediaCache = new Map<string, MediaFetchResult>();

  private activeRoomId: string | null = null;
  private activePasswordHash: string | null = null;
  private activeHostPasswordHash: string | null = null;
  private snapshot: RoomSnapshot | null = null;
  private eventSource: EventSource | null = null;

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

    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      "/api/rooms",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId: request.roomId,
          title: request.title,
          hostName: request.hostName,
          passwordHash,
          hostPasswordHash,
          rules: request.rules,
          rubric: request.rubric,
          items: request.items,
        }),
      },
    );

    this.activeRoomId = request.roomId;
    this.activePasswordHash = passwordHash;
    this.activeHostPasswordHash = hostPasswordHash;

    for (const entry of request.mediaEntries) {
      await this.uploadMediaEntry(request.roomId, entry);
    }

    const latest = await this.fetchRoomSnapshot(request.roomId, passwordHash);
    this.snapshot = latest ?? response.snapshot;
    this.connectEventStream(request.roomId, passwordHash);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async restoreHostRoom(
    roomId: string,
    password: string,
  ): Promise<RoomSnapshot> {
    await this.leaveRoom();
    const hostPasswordHash = await hashRoomPassword(roomId, password);
    const snapshot = await this.authenticateRoom(
      roomId,
      hostPasswordHash,
      true,
    );
    this.activeRoomId = roomId;
    this.activePasswordHash = hostPasswordHash;
    this.activeHostPasswordHash = hostPasswordHash;
    this.snapshot = snapshot;
    this.connectEventStream(roomId, hostPasswordHash);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async joinRoom(request: JoinRoomRequest): Promise<RoomSnapshot> {
    await this.leaveRoom();
    const passwordHash = await hashRoomPassword(
      request.roomId,
      request.password,
    );
    const snapshot = await this.authenticateRoom(request.roomId, passwordHash);
    this.activeRoomId = request.roomId;
    this.activePasswordHash = passwordHash;
    this.activeHostPasswordHash = null;
    this.snapshot = snapshot;
    this.connectEventStream(request.roomId, passwordHash);
    this.emitSnapshot();
    return this.getSnapshot();
  }

  public async authenticateHost(hostPassword: string): Promise<RoomSnapshot> {
    if (this.activeRoomId === null) {
      throw new Error("No active grading room.");
    }
    const hostPasswordHash = await hashRoomPassword(
      this.activeRoomId,
      hostPassword,
    );
    const snapshot = await this.authenticateRoom(
      this.activeRoomId,
      hostPasswordHash,
      true,
    );
    this.activeHostPasswordHash = hostPasswordHash;
    this.snapshot = snapshot;
    this.emitSnapshot();
    return structuredClone(this.snapshot);
  }

  public leaveRoom(): Promise<void> {
    if (this.eventSource !== null) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.mediaCache.clear();
    this.activeRoomId = null;
    this.activePasswordHash = null;
    this.activeHostPasswordHash = null;
    this.snapshot = null;
    return Promise.resolve();
  }

  public async getSnapshot(): Promise<RoomSnapshot> {
    if (this.activeRoomId === null || this.activePasswordHash === null) {
      throw new Error("No active grading room.");
    }
    const fresh = await this.fetchRoomSnapshot(
      this.activeRoomId,
      this.activePasswordHash,
    );
    if (fresh !== null) {
      this.snapshot = fresh;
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
    const hostPasswordHash =
      hostPassword === undefined
        ? this.activeRoomId === roomId
          ? this.activeHostPasswordHash
          : null
        : await hashRoomPassword(roomId, hostPassword);
    if (hostPasswordHash === null) {
      throw new Error("Host password required to delete this room.");
    }
    await this.fetchJson<{ deleted: boolean }>(
      `/api/rooms/${encodeURIComponent(roomId)}`,
      {
        method: "DELETE",
        headers: { "X-Host-Password-Hash": hostPasswordHash },
      },
    );
    if (this.activeRoomId === roomId) {
      await this.leaveRoom();
    }
  }

  public async updateRules(rules: RoomRules): Promise<RoomSnapshot> {
    const { roomId, passwordHash } = this.requireSession();
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/rules`,
      {
        method: "PATCH",
        headers: this.buildHostAuthHeaders(passwordHash, "application/json"),
        body: JSON.stringify({ rules }),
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
    const { roomId, passwordHash } = this.requireSession();
    await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/items`,
      {
        method: "PUT",
        headers: this.buildHostAuthHeaders(passwordHash, "application/json"),
        body: JSON.stringify({ items }),
      },
    );
    for (const entry of mediaEntries) {
      await this.uploadMediaEntry(roomId, entry);
      this.mediaCache.delete(entry.itemId);
    }
    return this.getSnapshot();
  }

  public async acquireLock(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): Promise<LockActionResponse> {
    const { roomId, passwordHash } = this.requireSession();
    const response = await this.fetchJson<
      Omit<LockMutationResult, "locks"> & { snapshot?: RoomSnapshot }
    >(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}/lock`,
      {
        method: "POST",
        headers: this.buildAuthHeaders(passwordHash, "application/json"),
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
    const { roomId, passwordHash } = this.requireSession();
    const response = await this.fetchJson<
      Omit<LockMutationResult, "locks"> & { snapshot?: RoomSnapshot }
    >(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}/heartbeat`,
      {
        method: "POST",
        headers: this.buildAuthHeaders(passwordHash, "application/json"),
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
    const { roomId, passwordHash } = this.requireSession();
    const response = await this.fetchJson<{
      locks: z.infer<typeof ItemLockSchema>[];
    }>(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}/unlock`,
      {
        method: "POST",
        headers: forceHost
          ? this.buildHostAuthHeaders(passwordHash, "application/json")
          : this.buildAuthHeaders(passwordHash, "application/json"),
        body: JSON.stringify({ judgeName, judgeId, forceHost }),
      },
    );
    if (this.snapshot !== null) {
      this.snapshot.locks = response.locks;
      this.emitSnapshot();
      return structuredClone(this.snapshot);
    }
    throw new Error("Room state is unavailable.");
  }

  public releaseLockBeacon(
    itemId: string,
    judgeName: string,
    judgeId?: string,
  ): void {
    if (this.activeRoomId === null || this.activePasswordHash === null) {
      return;
    }
    const url = `${this.baseUrl}/api/rooms/${encodeURIComponent(this.activeRoomId)}/items/${encodeURIComponent(itemId)}/unlock`;
    const body = JSON.stringify({
      judgeName,
      judgeId,
      forceHost: false,
      passwordHash: this.activePasswordHash,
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
    return this.getSnapshot();
  }

  public async submitGrade(request: SubmitGradeRequest): Promise<RoomSnapshot> {
    const { roomId, passwordHash } = this.requireSession();
    const response = await this.fetchJson<{
      grade?: z.infer<typeof GradeRecordSchema>;
      grades: z.infer<typeof GradeRecordSchema>[];
      locks: z.infer<typeof ItemLockSchema>[];
    }>(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(request.itemId)}/grades`,
      {
        method: "PUT",
        headers: this.buildAuthHeaders(passwordHash, "application/json"),
        body: JSON.stringify({
          judgeName: request.judgeName,
          judgeId: request.judgeId,
          scores: request.scores,
          comment: request.comment,
        }),
      },
    );
    if (this.snapshot !== null) {
      this.snapshot.grades = [
        ...this.snapshot.grades.filter(
          (grade) => grade.itemId !== request.itemId,
        ),
        ...response.grades,
      ];
      this.snapshot.locks = response.locks;
      this.emitSnapshot();
      return structuredClone(this.snapshot);
    }
    throw new Error("Room state is unavailable.");
  }

  public async deleteGrade(
    itemId: string,
    gradeId: string,
  ): Promise<RoomSnapshot> {
    const { roomId, passwordHash } = this.requireSession();
    const response = await this.fetchJson<{
      gradeId: string;
      grades: z.infer<typeof GradeRecordSchema>[];
    }>(
      `/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}/grades/${encodeURIComponent(gradeId)}`,
      {
        method: "DELETE",
        headers: this.buildHostAuthHeaders(passwordHash),
      },
    );
    if (this.snapshot !== null) {
      this.snapshot.grades = [
        ...this.snapshot.grades.filter((grade) => grade.itemId !== itemId),
        ...response.grades,
      ];
      this.emitSnapshot();
      return structuredClone(this.snapshot);
    }
    throw new Error("Room state is unavailable.");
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

    const { roomId, passwordHash } = this.requireSession();
    const url = `${this.baseUrl}/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(itemId)}/media`;
    const response = await fetch(url, {
      method: "GET",
      headers: this.buildAuthHeaders(passwordHash),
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
    const { roomId, passwordHash } = this.requireSession();
    const response = await this.fetchJson<unknown>(
      `/api/rooms/${encodeURIComponent(roomId)}/backup`,
      {
        method: "GET",
        headers: this.buildHostAuthHeaders(passwordHash),
      },
    );
    return RoomBackupSchema.parse(response);
  }

  public subscribe(listener: TransportListener): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  private async authenticateRoom(
    roomId: string,
    passwordHash: string,
    asHost = false,
  ): Promise<RoomSnapshot> {
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/join`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          passwordHash,
          ...(asHost ? { asHost: true } : {}),
        }),
      },
    );
    return RoomSnapshotSchema.parse(response.snapshot);
  }

  private async fetchRoomSnapshot(
    roomId: string,
    passwordHash: string,
  ): Promise<RoomSnapshot | null> {
    const response = await this.fetchJson<{ snapshot: RoomSnapshot }>(
      `/api/rooms/${encodeURIComponent(roomId)}/snapshot`,
      {
        method: "GET",
        headers: this.buildAuthHeaders(passwordHash),
      },
    );
    return RoomSnapshotSchema.parse(response.snapshot);
  }

  private async uploadMediaEntry(
    roomId: string,
    entry: MediaUploadEntry,
  ): Promise<void> {
    const passwordHash = this.activePasswordHash ?? "";
    const url = `${this.baseUrl}/api/rooms/${encodeURIComponent(roomId)}/items/${encodeURIComponent(entry.itemId)}/media`;
    const bytes = await readMediaUploadBytes(entry);
    const bodyCopy = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(bodyCopy).set(bytes);
    const response = await fetch(url, {
      method: "PUT",
      headers: {
        ...this.buildHostAuthHeaders(passwordHash, entry.mimeType),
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

  private connectEventStream(roomId: string, passwordHash: string): void {
    if (typeof EventSource === "undefined") {
      return;
    }
    const url = `${this.baseUrl}/api/rooms/${encodeURIComponent(roomId)}/events?auth=${encodeURIComponent(passwordHash)}`;
    const source = new EventSource(url);
    source.addEventListener("snapshot", (event) => {
      const parsed: unknown = JSON.parse(event.data as string);
      const valid = RoomSnapshotSchema.safeParse(parsed);
      if (valid.success) {
        this.snapshot = valid.data;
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
    source.addEventListener("grade_upsert", (event) => {
      const payload = parseSsePayload(
        event,
        z.object({
          grade: GradeRecordSchema,
          locks: z.array(ItemLockSchema),
        }),
      );
      if (payload !== null && this.snapshot !== null) {
        this.snapshot.grades = [
          ...this.snapshot.grades.filter(
            (grade) => grade.id !== payload.grade.id,
          ),
          payload.grade,
        ];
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
    source.addEventListener("peers_update", (event) => {
      const payload = parseSsePayload(
        event,
        z.object({ connectedPeers: z.number().int().nonnegative() }),
      );
      if (payload !== null && this.snapshot !== null) {
        this.snapshot.connectedPeers = payload.connectedPeers;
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
      throw new Error(errorMessage);
    }
    return parsed as T;
  }

  private buildAuthHeaders(
    passwordHash: string,
    contentType?: string,
  ): Record<string, string> {
    const headers: Record<string, string> = {
      "X-Room-Password-Hash": passwordHash,
    };
    if (contentType !== undefined) {
      headers["Content-Type"] = contentType;
    }
    return headers;
  }

  private buildHostAuthHeaders(
    fallbackPasswordHash: string,
    contentType?: string,
  ): Record<string, string> {
    const hostPasswordHash =
      this.activeHostPasswordHash ?? fallbackPasswordHash;
    const headers: Record<string, string> = {
      "X-Host-Password-Hash": hostPasswordHash,
    };
    if (contentType !== undefined) {
      headers["Content-Type"] = contentType;
    }
    return headers;
  }

  private requireSession(): { roomId: string; passwordHash: string } {
    if (this.activeRoomId === null || this.activePasswordHash === null) {
      throw new Error("No active HTTP room session.");
    }
    return {
      roomId: this.activeRoomId,
      passwordHash: this.activePasswordHash,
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
