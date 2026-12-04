import { existsSync, statSync, createReadStream } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { z } from "zod";
import {
  RoomRulesSchema,
  RubricSchema,
  SubmissionItemSchema,
} from "../src/model/DomainSchemas";
import { toErrorMessage } from "../src/util/GuardHelper";
import { SqliteRoomRepository } from "./SqliteRoomRepository";

const STATIC_MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const MAX_JSON_BODY_BYTES = 10 * 1024 * 1024;
const MAX_MEDIA_BODY_BYTES = 50 * 1024 * 1024;

const CreateRoomBodySchema = z.object({
  roomId: z.string().min(1),
  title: z.string().min(1),
  hostName: z.string().min(1),
  passwordHash: z.string().min(1),
  hostPasswordHash: z.string().min(1).optional(),
  rules: RoomRulesSchema,
  rubric: RubricSchema,
  items: z.array(SubmissionItemSchema),
});

const JoinRoomBodySchema = z.object({
  passwordHash: z.string().min(1),
  asHost: z.boolean().optional(),
});

const UpdateRulesBodySchema = z.object({
  rules: RoomRulesSchema,
});

const UpdateItemsBodySchema = z.object({
  items: z.array(SubmissionItemSchema),
});

const LockBodySchema = z.object({
  judgeName: z.string().min(1),
  judgeId: z.string().min(1).optional(),
});

const UnlockBodySchema = z.object({
  judgeName: z.string().min(1),
  forceHost: z.boolean().optional(),
  passwordHash: z.string().optional(),
  hostPasswordHash: z.string().optional(),
  judgeId: z.string().min(1).optional(),
});

const SubmitGradeBodySchema = z.object({
  judgeName: z.string().min(1),
  judgeId: z.string().min(1).optional(),
  scores: z.record(z.string(), z.number()),
  comment: z.string(),
});

/**
 * Configuration options for initializing LocalServer.
 */
export interface LocalServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  distDir?: string;
  nowProvider?: () => number;
}

/**
 * Lightweight Node.js HTTP server providing SQLite persistence, SSE sync, and Range media streaming.
 */
export class LocalServer {
  private readonly port: number;
  private readonly host: string;
  private readonly distDir: string;
  private readonly repository: SqliteRoomRepository;
  private readonly sseClientsByRoom = new Map<string, Set<ServerResponse>>();
  private server: http.Server | null = null;

  public constructor(options: LocalServerOptions = {}) {
    this.port = options.port ?? 4173;
    this.host = options.host ?? "127.0.0.1";
    this.distDir = path.resolve(options.distDir ?? "dist");
    this.repository = new SqliteRoomRepository(
      options.dataDir ?? "./data",
      options.nowProvider,
    );
  }

  public start(): Promise<{ port: number; baseUrl: string }> {
    if (this.server !== null) {
      const address = this.server.address();
      const boundPort =
        typeof address === "object" && address !== null
          ? address.port
          : this.port;
      return Promise.resolve({
        port: boundPort,
        baseUrl: `http://${this.host}:${String(boundPort)}`,
      });
    }

    const server = http.createServer((request, response) => {
      void this.handleRequest(request, response);
    });
    this.server = server;

    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.port, this.host, () => {
        server.off("error", reject);
        const address = server.address();
        const boundPort =
          typeof address === "object" && address !== null
            ? address.port
            : this.port;
        resolve({
          port: boundPort,
          baseUrl: `http://${this.host}:${String(boundPort)}`,
        });
      });
    });
  }

  public async stop(): Promise<void> {
    for (const clients of this.sseClientsByRoom.values()) {
      for (const client of clients) {
        client.end();
      }
    }
    this.sseClientsByRoom.clear();

    if (this.server !== null) {
      const activeServer = this.server;
      this.server = null;
      await new Promise<void>((resolve, reject) => {
        activeServer.close((error) => {
          if (error !== undefined) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }
    this.repository.close();
  }

  private async handleRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    setCorsHeaders(response);
    if (request.method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return;
    }

    const parsedUrl = new URL(
      request.url ?? "/",
      `http://${request.headers.host ?? "127.0.0.1"}`,
    );
    const pathname = parsedUrl.pathname;

    try {
      if (pathname.startsWith("/api/")) {
        await this.routeApiRequest(request, response, parsedUrl);
        return;
      }
      this.serveStaticAsset(pathname, response);
    } catch (error: unknown) {
      sendJsonError(
        response,
        error instanceof PayloadTooLargeError ? 413 : 400,
        toErrorMessage(error),
      );
    }
  }

  private async routeApiRequest(
    request: IncomingMessage,
    response: ServerResponse,
    parsedUrl: URL,
  ): Promise<void> {
    const method = request.method ?? "GET";
    const pathname = parsedUrl.pathname;

    if (method === "GET" && pathname === "/api/health") {
      sendJson(response, 200, { ok: true, mode: "http", version: 1 });
      return;
    }

    if (method === "GET" && pathname === "/api/rooms") {
      sendJson(response, 200, { rooms: this.repository.listRooms() });
      return;
    }

    if (method === "POST" && pathname === "/api/rooms") {
      const body = CreateRoomBodySchema.parse(await readJsonBody(request));
      if (this.repository.roomExists(body.roomId)) {
        sendJsonError(response, 409, `Room ${body.roomId} already exists.`);
        return;
      }
      const snapshot = this.repository.createOrReplaceRoom({
        ...body,
        hostPasswordHash: body.hostPasswordHash ?? body.passwordHash,
      });
      sendJson(response, 201, { snapshot });
      return;
    }

    const segments = pathname
      .split("/")
      .filter((segment) => segment.length > 0);
    if (
      segments[0] === "api" &&
      segments[1] === "rooms" &&
      segments[2] !== undefined
    ) {
      await this.routeRoomScopedApi(
        request,
        response,
        parsedUrl,
        decodeURIComponent(segments[2]),
        segments.slice(3),
      );
      return;
    }

    sendJsonError(response, 404, "API route not found.");
  }

  private async routeRoomScopedApi(
    request: IncomingMessage,
    response: ServerResponse,
    parsedUrl: URL,
    roomId: string,
    tail: string[],
  ): Promise<void> {
    if (!this.repository.roomExists(roomId)) {
      sendJsonError(response, 404, `Room ${roomId} not found.`);
      return;
    }

    const method = request.method ?? "GET";
    if (method === "DELETE" && tail.length === 0) {
      const hostHash = resolveHostAuthHash(request);
      if (
        hostHash === null ||
        !this.repository.verifyHostPasswordHash(roomId, hostHash)
      ) {
        sendJsonError(response, 401, "Host password required.");
        return;
      }
      this.repository.deleteRoom(roomId);
      const clients = this.sseClientsByRoom.get(roomId);
      if (clients !== undefined) {
        for (const client of clients) {
          client.end();
        }
        this.sseClientsByRoom.delete(roomId);
      }
      sendJson(response, 200, { deleted: true });
      return;
    }

    if (method === "POST" && tail.length === 1 && tail[0] === "join") {
      const body = JoinRoomBodySchema.parse(await readJsonBody(request));
      const authenticated =
        body.asHost === true
          ? this.repository.verifyHostPasswordHash(roomId, body.passwordHash)
          : this.repository.verifyPasswordHash(roomId, body.passwordHash);
      if (!authenticated) {
        sendJsonError(
          response,
          401,
          body.asHost === true
            ? "Incorrect host password."
            : "Incorrect room password.",
        );
        return;
      }
      const snapshot = this.repository.getSnapshot(roomId);
      sendJson(response, 200, { snapshot });
      return;
    }

    if (
      method === "POST" &&
      tail.length === 3 &&
      tail[0] === "items" &&
      tail[2] === "unlock"
    ) {
      await this.handleUnlockEndpoint(
        request,
        response,
        roomId,
        decodeURIComponent(tail[1] ?? ""),
      );
      return;
    }

    const authHash = resolveAuthHash(request, parsedUrl);
    if (
      authHash === null ||
      !this.repository.verifyRoomOrHostPasswordHash(roomId, authHash)
    ) {
      sendJsonError(response, 401, "Unauthorized room access.");
      return;
    }

    const hostOnlyRoute = isHostOnlyRoute(method, tail);
    if (
      hostOnlyRoute &&
      !this.repository.verifyHostPasswordHash(roomId, authHash)
    ) {
      sendJsonError(response, 401, "Host password required.");
      return;
    }
    await this.dispatchAuthenticatedRoomRoute(request, response, roomId, tail);
  }

  private async dispatchAuthenticatedRoomRoute(
    request: IncomingMessage,
    response: ServerResponse,
    roomId: string,
    tail: string[],
  ): Promise<void> {
    const method = request.method ?? "GET";
    if (method === "GET" && tail.length === 1 && tail[0] === "snapshot") {
      sendJson(response, 200, {
        snapshot: this.repository.getSnapshot(roomId),
      });
      return;
    }
    if (method === "GET" && tail.length === 1 && tail[0] === "backup") {
      sendJson(response, 200, this.repository.exportBackup(roomId));
      return;
    }
    if (method === "GET" && tail.length === 1 && tail[0] === "events") {
      this.openSseConnection(request, response, roomId);
      return;
    }
    if (method === "PATCH" && tail.length === 1 && tail[0] === "rules") {
      const body = UpdateRulesBodySchema.parse(await readJsonBody(request));
      const snapshot = this.repository.updateRules(roomId, body.rules);
      this.broadcastEvent(roomId, "rules_update", {
        rules: snapshot.config.rules,
      });
      sendJson(response, 200, { snapshot });
      return;
    }
    if (method === "PUT" && tail.length === 1 && tail[0] === "items") {
      const body = UpdateItemsBodySchema.parse(await readJsonBody(request));
      const snapshot = this.repository.updateItems(roomId, body.items);
      this.broadcastEvent(roomId, "items_update", { items: snapshot.items });
      sendJson(response, 200, { snapshot });
      return;
    }
    if (tail[0] === "items" && tail[1] !== undefined) {
      await this.dispatchItemActionRoute(
        request,
        response,
        roomId,
        decodeURIComponent(tail[1]),
        tail.slice(2),
      );
      return;
    }
    sendJsonError(response, 404, "Room API route not found.");
  }

  private async dispatchItemActionRoute(
    request: IncomingMessage,
    response: ServerResponse,
    roomId: string,
    itemId: string,
    actionTail: string[],
  ): Promise<void> {
    const method = request.method ?? "GET";
    const action = actionTail[0];

    if (method === "POST" && action === "lock" && actionTail.length === 1) {
      const body = LockBodySchema.parse(await readJsonBody(request));
      const result = this.repository.acquireLock(
        roomId,
        itemId,
        body.judgeName,
        body.judgeId,
      );
      this.broadcastEvent(roomId, "locks_delta", {
        locks: result.snapshot.locks,
      });
      sendJson(response, 200, {
        acquired: result.acquired,
        ...(result.holder !== undefined ? { holder: result.holder } : {}),
      });
      return;
    }
    if (
      method === "POST" &&
      action === "heartbeat" &&
      actionTail.length === 1
    ) {
      const body = LockBodySchema.parse(await readJsonBody(request));
      const result = this.repository.heartbeatLock(
        roomId,
        itemId,
        body.judgeName,
        body.judgeId,
      );
      sendJson(response, 200, {
        acquired: result.acquired,
        ...(result.holder !== undefined ? { holder: result.holder } : {}),
      });
      return;
    }
    if (method === "PUT" && action === "grades" && actionTail.length === 1) {
      const body = SubmitGradeBodySchema.parse(await readJsonBody(request));
      const snapshot = this.repository.upsertGrade(
        roomId,
        itemId,
        body.judgeName,
        body.scores,
        body.comment,
        body.judgeId,
      );
      const grade =
        snapshot.grades.find(
          (entry) => entry.itemId === itemId && entry.judgeId === body.judgeId,
        ) ??
        snapshot.grades.find(
          (entry) =>
            entry.itemId === itemId && entry.judgeName === body.judgeName,
        );
      if (grade !== undefined) {
        this.broadcastEvent(roomId, "grade_upsert", {
          grade,
          locks: snapshot.locks,
        });
        sendJson(response, 200, {
          grade,
          grades: snapshot.grades.filter((entry) => entry.itemId === itemId),
          locks: snapshot.locks,
        });
      } else {
        sendJson(response, 200, {
          grades: snapshot.grades.filter((entry) => entry.itemId === itemId),
          locks: snapshot.locks,
        });
      }
      return;
    }
    if (
      method === "DELETE" &&
      action === "grades" &&
      actionTail.length === 2 &&
      actionTail[1] !== undefined
    ) {
      const gradeId = decodeURIComponent(actionTail[1]);
      const snapshot = this.repository.deleteGrade(roomId, itemId, gradeId);
      this.broadcastEvent(roomId, "grade_delete", {
        gradeId,
      });
      sendJson(response, 200, {
        gradeId,
        grades: snapshot.grades.filter((entry) => entry.itemId === itemId),
      });
      return;
    }
    if (method === "PUT" && action === "media" && actionTail.length === 1) {
      await this.handleMediaUpload(request, response, roomId, itemId);
      return;
    }
    if (method === "GET" && action === "media" && actionTail.length === 1) {
      this.handleMediaDownload(request, response, roomId, itemId);
      return;
    }
    sendJsonError(response, 404, "Item API route not found.");
  }

  private async handleUnlockEndpoint(
    request: IncomingMessage,
    response: ServerResponse,
    roomId: string,
    itemId: string,
  ): Promise<void> {
    const body = UnlockBodySchema.parse(await readJsonBody(request));
    const hostHash =
      resolveHostAuthHash(request) ?? body.hostPasswordHash ?? null;
    const roomHash = request.headers["x-room-password-hash"];
    const candidateHash =
      body.forceHost === true
        ? hostHash
        : typeof roomHash === "string"
          ? roomHash
          : (body.passwordHash ?? null);
    const authorized =
      candidateHash !== null &&
      (body.forceHost === true
        ? this.repository.verifyHostPasswordHash(roomId, candidateHash)
        : this.repository.verifyRoomOrHostPasswordHash(roomId, candidateHash));
    if (!authorized) {
      sendJsonError(response, 401, "Unauthorized unlock request.");
      return;
    }
    const snapshot = this.repository.releaseLock(
      roomId,
      itemId,
      body.judgeName,
      body.forceHost ?? false,
      body.judgeId,
    );
    this.broadcastEvent(roomId, "locks_delta", { locks: snapshot.locks });
    sendJson(response, 200, { locks: snapshot.locks });
  }

  private async handleMediaUpload(
    request: IncomingMessage,
    response: ServerResponse,
    roomId: string,
    itemId: string,
  ): Promise<void> {
    const rawHeaderName = request.headers["x-media-filename"];
    const fileName =
      typeof rawHeaderName === "string" && rawHeaderName.length > 0
        ? decodeURIComponent(rawHeaderName)
        : `${itemId}.bin`;
    const mimeType =
      request.headers["content-type"] ?? "application/octet-stream";
    const bytes = await readRawBodyBytes(request, MAX_MEDIA_BODY_BYTES);
    const snapshot = await this.repository.saveMediaBytes(
      roomId,
      itemId,
      fileName,
      mimeType,
      bytes,
    );
    this.broadcastEvent(roomId, "items_update", { items: snapshot.items });
    sendJson(response, 200, { snapshot });
  }

  private handleMediaDownload(
    request: IncomingMessage,
    response: ServerResponse,
    roomId: string,
    itemId: string,
  ): void {
    const descriptor = this.repository.getMediaDescriptor(roomId, itemId);
    if (descriptor === null) {
      sendJsonError(response, 404, `Media not found for item ${itemId}.`);
      return;
    }

    const encodedName = encodeURIComponent(descriptor.fileName);
    const commonHeaders: Record<string, string | number> = {
      "Content-Type": descriptor.mimeType,
      "Accept-Ranges": "bytes",
      "Content-Disposition": `inline; filename*=UTF-8''${encodedName}`,
    };

    const rangeHeader = request.headers.range;
    if (typeof rangeHeader === "string" && descriptor.byteLength > 0) {
      const parsedRange = parseHttpByteRange(
        rangeHeader,
        descriptor.byteLength,
      );
      if (parsedRange === null) {
        response.writeHead(416, {
          "Content-Range": `bytes */${String(descriptor.byteLength)}`,
        });
        response.end();
        return;
      }
      const chunkLength = parsedRange.end - parsedRange.start + 1;
      response.writeHead(206, {
        ...commonHeaders,
        "Content-Range": `bytes ${String(parsedRange.start)}-${String(parsedRange.end)}/${String(descriptor.byteLength)}`,
        "Content-Length": chunkLength,
      });
      this.repository
        .createMediaReadStream(
          descriptor.filePath,
          parsedRange.start,
          parsedRange.end,
        )
        .pipe(response);
      return;
    }

    response.writeHead(200, {
      ...commonHeaders,
      "Content-Length": descriptor.byteLength,
    });
    this.repository.createMediaReadStream(descriptor.filePath).pipe(response);
  }

  private openSseConnection(
    request: IncomingMessage,
    response: ServerResponse,
    roomId: string,
  ): void {
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });

    let clients = this.sseClientsByRoom.get(roomId);
    if (clients === undefined) {
      clients = new Set<ServerResponse>();
      this.sseClientsByRoom.set(roomId, clients);
    }
    clients.add(response);

    const snapshot = this.repository.getSnapshot(roomId);
    if (snapshot !== null) {
      snapshot.connectedPeers = clients.size;
      response.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
    }
    this.broadcastEvent(roomId, "peers_update", {
      connectedPeers: clients.size,
    });

    request.on("close", () => {
      clients.delete(response);
      this.broadcastEvent(roomId, "peers_update", {
        connectedPeers: clients.size,
      });
      if (clients.size === 0) {
        this.sseClientsByRoom.delete(roomId);
      }
    });
  }

  private broadcastEvent(
    roomId: string,
    eventName: string,
    payload: unknown,
  ): void {
    const clients = this.sseClientsByRoom.get(roomId);
    if (clients === undefined || clients.size === 0) {
      return;
    }
    const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of clients) {
      client.write(serialized);
    }
  }

  private serveStaticAsset(pathname: string, response: ServerResponse): void {
    if (!existsSync(this.distDir)) {
      sendJsonError(
        response,
        404,
        "Production dist bundle is not built yet. Run npm run build first.",
      );
      return;
    }

    const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
    const resolvedPath = path.resolve(this.distDir, relativePath);
    if (
      resolvedPath !== this.distDir &&
      !resolvedPath.startsWith(`${this.distDir}${path.sep}`)
    ) {
      sendJsonError(response, 403, "Forbidden path.");
      return;
    }

    let filePath = resolvedPath;
    const stats = statSync(filePath, { throwIfNoEntry: false });
    if (!stats?.isFile()) {
      filePath = path.join(this.distDir, "index.html");
      if (!existsSync(filePath)) {
        sendJsonError(response, 404, "Static asset not found.");
        return;
      }
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = STATIC_MIME_TYPES[ext] ?? "application/octet-stream";
    response.writeHead(200, { "Content-Type": contentType });
    createReadStream(filePath).pipe(response);
  }
}

function setCorsHeaders(response: ServerResponse): void {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  );
  response.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, X-Room-Password-Hash, X-Host-Password-Hash, X-Media-Filename, Range",
  );
}

function sendJson(
  response: ServerResponse,
  statusCode: number,
  payload: unknown,
): void {
  const serialized = JSON.stringify(payload);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(serialized),
  });
  response.end(serialized);
}

function sendJsonError(
  response: ServerResponse,
  statusCode: number,
  message: string,
): void {
  sendJson(response, statusCode, { error: message });
}

function resolveAuthHash(
  request: IncomingMessage,
  parsedUrl: URL,
): string | null {
  const hostHeader = resolveHostAuthHash(request);
  if (hostHeader !== null) {
    return hostHeader;
  }
  const header = request.headers["x-room-password-hash"];
  if (typeof header === "string" && header.length > 0) {
    return header;
  }
  const queryAuth = parsedUrl.searchParams.get("auth");
  return queryAuth !== null && queryAuth.length > 0 ? queryAuth : null;
}

function resolveHostAuthHash(request: IncomingMessage): string | null {
  const header = request.headers["x-host-password-hash"];
  return typeof header === "string" && header.length > 0 ? header : null;
}

function isHostOnlyRoute(method: string, tail: readonly string[]): boolean {
  return (
    (method === "GET" && tail.length === 1 && tail[0] === "backup") ||
    (method === "PATCH" && tail.length === 1 && tail[0] === "rules") ||
    (method === "PUT" && tail.length === 1 && tail[0] === "items") ||
    (method === "PUT" && tail[0] === "items" && tail[2] === "media") ||
    (method === "DELETE" && tail[0] === "items" && tail[2] === "grades")
  );
}

class PayloadTooLargeError extends Error {
  public constructor(maxBytes: number) {
    super(`Request body exceeds the ${String(maxBytes)} byte limit.`);
  }
}

async function readRawBodyBytes(
  request: IncomingMessage,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<Uint8Array> {
  const contentLength = request.headers["content-length"];
  if (
    typeof contentLength === "string" &&
    Number.isSafeInteger(Number(contentLength)) &&
    Number(contentLength) > maxBytes
  ) {
    request.resume();
    throw new PayloadTooLargeError(maxBytes);
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk as Uint8Array);
    totalBytes += bytes.byteLength;
    if (totalBytes > maxBytes) {
      request.resume();
      throw new PayloadTooLargeError(maxBytes);
    }
    chunks.push(bytes);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const bytes = await readRawBodyBytes(request, MAX_JSON_BODY_BYTES);
  const text = new TextDecoder("utf-8").decode(bytes).trim();
  if (text.length === 0) {
    return {};
  }
  return JSON.parse(text) as unknown;
}

function parseHttpByteRange(
  rangeHeader: string,
  totalLength: number,
): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (match === null) {
    return null;
  }
  const startRaw = match[1] ?? "";
  const endRaw = match[2] ?? "";
  if (startRaw.length === 0 && endRaw.length === 0) {
    return null;
  }

  let start: number;
  let end: number;

  if (startRaw.length === 0) {
    const suffixLength = Number(endRaw);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
      return null;
    }
    start = Math.max(0, totalLength - suffixLength);
    end = totalLength - 1;
  } else {
    start = Number(startRaw);
    end = endRaw.length > 0 ? Number(endRaw) : totalLength - 1;
  }

  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end >= totalLength ||
    start > end
  ) {
    return null;
  }
  return { start, end };
}
