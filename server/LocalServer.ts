import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import { serve, type ServerType } from "@hono/node-server";
import { Hono, type Context, type MiddlewareHandler, type Next } from "hono";
import { z } from "zod";
import {
  MAX_COMMENT_LENGTH,
  MAX_CRITERION_COMMENT_LENGTH,
  MAX_DISQUALIFY_REASON_LENGTH,
  MAX_JSON_BODY_BYTES,
  MAX_JUDGE_NAME_LENGTH,
  MAX_MEDIA_BODY_BYTES,
  MAX_ROOM_ID_LENGTH,
  MAX_ROOM_TITLE_LENGTH,
} from "../src/config/AppLimits";
import {
  filterSnapshotForViewer,
  resolveJudgeKey,
} from "../src/controller/ScoringEngine";
import {
  RoomRulesSchema,
  RubricRescaleModeSchema,
  RubricSchema,
  SubmissionItemSchema,
} from "../src/model/DomainSchemas";
import type {
  OnlineJudgePresence,
  RoomSnapshot,
} from "../src/model/DomainTypes";
import { toErrorMessage } from "../src/util/GuardHelper";
import {
  AuthRateLimiter,
  AuthService,
  type SessionRecord,
} from "./AuthService";
import { SqliteRoomRepository } from "./SqliteRoomRepository";

const SERVER_TRANSPORT_META_TAG =
  '<meta name="grade-deck-transport" content="http" />';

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

const CreateRoomBodySchema = z.object({
  roomId: z.string().min(1).max(MAX_ROOM_ID_LENGTH),
  title: z.string().min(1).max(MAX_ROOM_TITLE_LENGTH),
  hostName: z.string().min(1).max(MAX_JUDGE_NAME_LENGTH),
  hostId: z.string().min(1).optional(),
  passwordHash: z.string().min(1),
  hostPasswordHash: z.string().min(1).optional(),
  rules: RoomRulesSchema,
  rubric: RubricSchema,
  items: z.array(SubmissionItemSchema),
});

const RestoreRoomBodySchema = z.object({
  passwordHash: z.string().min(1),
  judgeId: z.string().min(1).optional(),
});

const JoinRoomBodySchema = z.object({
  passwordHash: z.string().min(1),
  judgeName: z.string().min(1).max(MAX_JUDGE_NAME_LENGTH).optional(),
  judgeId: z.string().min(1).optional(),
  asHost: z.boolean().optional(),
});

const HostAuthBodySchema = z.object({
  hostPasswordHash: z.string().min(1),
});

const DeleteRoomBodySchema = z.object({
  hostPasswordHash: z.string().min(1),
});

const UpdateRulesBodySchema = z.object({
  rules: RoomRulesSchema,
});

const UpdateRubricBodySchema = z.object({
  rubric: RubricSchema,
  rescaleMode: RubricRescaleModeSchema.optional(),
});

const UpdateItemsBodySchema = z.object({
  items: z.array(SubmissionItemSchema),
});

const DisqualifyItemBodySchema = z.object({
  disqualified: z.boolean(),
  reason: z.string().max(MAX_DISQUALIFY_REASON_LENGTH).optional(),
});

const LockBodySchema = z.object({
  judgeName: z.string().min(1).max(MAX_JUDGE_NAME_LENGTH),
  judgeId: z.string().min(1).optional(),
});

const UnlockBodySchema = z.object({
  judgeName: z.string().min(1).max(MAX_JUDGE_NAME_LENGTH),
  forceHost: z.boolean().optional(),
  judgeId: z.string().min(1).optional(),
  token: z.string().min(1).optional(),
});

const SubmitGradeBodySchema = z.object({
  judgeName: z.string().min(1).max(MAX_JUDGE_NAME_LENGTH),
  judgeId: z.string().min(1).optional(),
  scores: z.record(z.string(), z.number()),
  comment: z.string().max(MAX_COMMENT_LENGTH),
  criterionComments: z
    .record(z.string(), z.string().max(MAX_CRITERION_COMMENT_LENGTH))
    .optional(),
});

interface SseSubscriber {
  token: string;
  judgeId: string;
  judgeName: string;
  isHost: boolean;
  connectedAt: number;
  controller: ReadableStreamDefaultController<Uint8Array>;
}

interface AppVariables {
  session: SessionRecord;
}

/**
 * Configuration options for initializing LocalServer.
 */
export interface LocalServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  distDir?: string;
  nowProvider?: () => number;
  authRateLimitMax?: number;
}

/**
 * Hono-based Node.js HTTP server providing SQLite persistence, session auth, rate limiting, SSE sync, and Range media streaming.
 */
export class LocalServer {
  private readonly port: number;
  private readonly host: string;
  private readonly distDir: string;
  private readonly repository: SqliteRoomRepository;
  private readonly authService: AuthService;
  private readonly rateLimiter: AuthRateLimiter;
  private readonly nowProvider: () => number;
  private readonly sseSubscribersByRoom = new Map<string, Set<SseSubscriber>>();
  private readonly app: Hono<{ Variables: AppVariables }>;
  private server: ServerType | null = null;

  public constructor(options: LocalServerOptions = {}) {
    this.port = options.port ?? 4173;
    this.host = options.host ?? "127.0.0.1";
    this.distDir = path.resolve(options.distDir ?? "dist");
    this.nowProvider = options.nowProvider ?? Date.now;
    this.repository = new SqliteRoomRepository(
      options.dataDir ?? "./data",
      this.nowProvider,
    );
    this.authService = new AuthService(this.nowProvider);
    this.rateLimiter = new AuthRateLimiter(
      options.authRateLimitMax,
      undefined,
      this.nowProvider,
    );
    this.app = this.buildApp();
  }

  public start(): Promise<{ port: number; baseUrl: string }> {
    if (this.server !== null) {
      return Promise.resolve({
        port: this.port,
        baseUrl: `http://${this.host}:${String(this.port)}`,
      });
    }

    return new Promise((resolve) => {
      const server = serve(
        {
          fetch: this.app.fetch,
          port: this.port,
          hostname: this.host,
        },
        (info) => {
          this.server = server;
          resolve({
            port: info.port,
            baseUrl: `http://${this.host}:${String(info.port)}`,
          });
        },
      );
      this.server = server;
    });
  }

  public async stop(): Promise<void> {
    for (const subscribers of this.sseSubscribersByRoom.values()) {
      for (const subscriber of subscribers) {
        try {
          subscriber.controller.close();
        } catch {
          continue;
        }
      }
    }
    this.sseSubscribersByRoom.clear();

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

  private buildApp(): Hono<{ Variables: AppVariables }> {
    const app = new Hono<{ Variables: AppVariables }>();

    app.onError((error, c) => {
      const message = toErrorMessage(error);
      if (error instanceof BodyLimitError) {
        return c.json({ error: message }, 413);
      }
      if (
        message === "Grading is locked by the host." ||
        message === "This submission has been disqualified."
      ) {
        return c.json({ error: message }, 423);
      }
      if (message === "Regrading is disabled for this room.") {
        return c.json({ error: message }, 403);
      }
      if (message.includes("not found")) {
        return c.json({ error: message }, 404);
      }
      return c.json({ error: message }, 400);
    });

    this.registerPublicRoutes(app);
    this.registerAuthenticatedRoutes(app);
    app.get("*", (c) => this.serveStaticAsset(c));

    return app;
  }

  private registerPublicRoutes(app: Hono<{ Variables: AppVariables }>): void {
    app.get("/api/health", (c) => c.json({ ok: true, mode: "http" }));

    app.get("/api/rooms", (c) =>
      c.json({ rooms: this.repository.listRooms() }),
    );

    app.post("/api/rooms", async (c) => {
      const body = CreateRoomBodySchema.parse(await readBoundedJson(c));
      if (this.repository.getSnapshot(body.roomId) !== null) {
        return c.json({ error: `Room ${body.roomId} already exists.` }, 409);
      }
      const snapshot = this.repository.createOrReplaceRoom({
        roomId: body.roomId,
        title: body.title,
        hostName: body.hostName,
        passwordHash: body.passwordHash,
        hostPasswordHash: body.hostPasswordHash ?? body.passwordHash,
        rules: body.rules,
        rubric: body.rubric,
        items: body.items,
      });
      const session = this.authService.issueSession({
        roomId: body.roomId,
        judgeId: body.hostId ?? body.hostName,
        judgeName: body.hostName,
        isHost: true,
      });
      return c.json(
        {
          token: session.token,
          snapshot: this.decorateSnapshot(body.roomId, snapshot, session),
        },
        201,
      );
    });

    app.post(
      "/api/rooms/:roomId/restore",
      (c, next) => this.rateLimitMiddleware(c, next),
      async (c) => {
        const roomId = c.req.param("roomId");
        const body = RestoreRoomBodySchema.parse(await readBoundedJson(c));
        const snapshot = this.repository.getSnapshot(roomId);
        if (snapshot === null) {
          return c.json({ error: `Room ${roomId} not found.` }, 404);
        }
        if (
          !this.repository.verifyHostPasswordHash(roomId, body.passwordHash)
        ) {
          return c.json({ error: "Invalid host password." }, 401);
        }
        const session = this.authService.issueSession({
          roomId,
          judgeId: body.judgeId ?? snapshot.config.hostName,
          judgeName: snapshot.config.hostName,
          isHost: true,
        });
        return c.json({
          token: session.token,
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.post(
      "/api/rooms/:roomId/join",
      (c, next) => this.rateLimitMiddleware(c, next),
      async (c) => {
        const roomId = c.req.param("roomId");
        const body = JoinRoomBodySchema.parse(await readBoundedJson(c));
        const snapshot = this.repository.getSnapshot(roomId);
        if (snapshot === null) {
          return c.json({ error: `Room ${roomId} not found.` }, 404);
        }
        const isHost = body.asHost === true;
        const verified = isHost
          ? this.repository.verifyHostPasswordHash(roomId, body.passwordHash)
          : this.repository.verifyPasswordHash(roomId, body.passwordHash);
        if (!verified) {
          return c.json(
            {
              error: isHost
                ? "Invalid host password."
                : "Invalid room password.",
            },
            401,
          );
        }
        const judgeName = body.judgeName?.trim() ?? "Judge";
        const session = this.authService.issueSession({
          roomId,
          judgeId: body.judgeId ?? judgeName,
          judgeName,
          isHost,
        });
        return c.json({
          token: session.token,
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.delete(
      "/api/rooms/:roomId",
      (c, next) => this.rateLimitMiddleware(c, next),
      async (c) => {
        const roomId = c.req.param("roomId");
        const body = DeleteRoomBodySchema.parse(await readBoundedJson(c));
        const snapshot = this.repository.getSnapshot(roomId);
        if (snapshot === null) {
          return c.json({ error: `Room ${roomId} not found.` }, 404);
        }
        if (
          !this.repository.verifyHostPasswordHash(roomId, body.hostPasswordHash)
        ) {
          return c.json({ error: "Invalid host password." }, 401);
        }
        this.authService.revokeRoomSessions(roomId);
        this.closeRoomStreams(roomId);
        this.repository.deleteRoom(roomId);
        return c.json({ ok: true });
      },
    );
  }

  private registerAuthenticatedRoutes(
    app: Hono<{ Variables: AppVariables }>,
  ): void {
    const requireSession: MiddlewareHandler<{
      Variables: AppVariables;
    }> = async (c, next) => {
      const roomId = c.req.param("roomId") ?? "";
      const token = extractBearerOrQueryToken(c);
      if (token === null) {
        return c.json({ error: "Authentication token is required." }, 401);
      }
      const session = this.authService.getSession(token);
      if (session?.roomId !== roomId) {
        return c.json({ error: "Invalid or expired room session." }, 401);
      }
      c.set("session", session);
      await next();
      return undefined;
    };

    const requireHost: MiddlewareHandler<{ Variables: AppVariables }> = async (
      c,
      next,
    ) => {
      const session = c.get("session");
      if (!session.isHost) {
        return c.json({ error: "Host authorization required." }, 403);
      }
      await next();
      return undefined;
    };

    app.post(
      "/api/rooms/:roomId/host-auth",
      (c, next) => this.rateLimitMiddleware(c, next),
      requireSession,
      async (c) => {
        const roomId = c.req.param("roomId");
        const session = c.get("session");
        const body = HostAuthBodySchema.parse(await readBoundedJson(c));
        if (
          !this.repository.verifyHostPasswordHash(roomId, body.hostPasswordHash)
        ) {
          return c.json({ error: "Invalid host password." }, 401);
        }
        const elevated = this.authService.elevateSession(session.token);
        if (elevated === null) {
          return c.json({ error: "Invalid or expired room session." }, 401);
        }
        this.markSubscriberAsHost(roomId, elevated.token);
        const snapshot = this.repository.getSnapshot(roomId);
        if (snapshot === null) {
          return c.json({ error: `Room ${roomId} not found.` }, 404);
        }
        return c.json({
          token: elevated.token,
          snapshot: this.decorateSnapshot(roomId, snapshot, elevated),
        });
      },
    );

    app.post("/api/rooms/:roomId/leave", requireSession, (c) => {
      const roomId = c.req.param("roomId");
      const session = c.get("session");
      this.removeSubscribersByToken(roomId, session.token);
      this.authService.revokeSession(session.token);
      this.broadcastPresence(roomId);
      return c.json({ ok: true });
    });

    app.get("/api/rooms/:roomId/snapshot", requireSession, (c) => {
      const roomId = c.req.param("roomId");
      const session = c.get("session");
      const snapshot = this.repository.getSnapshot(roomId);
      if (snapshot === null) {
        return c.json({ error: `Room ${roomId} not found.` }, 404);
      }
      return c.json({
        snapshot: this.decorateSnapshot(roomId, snapshot, session),
      });
    });

    app.get("/api/rooms/:roomId/events", requireSession, (c) => {
      const roomId = c.req.param("roomId");
      const session = c.get("session");
      const snapshot = this.repository.getSnapshot(roomId);
      if (snapshot === null) {
        return c.json({ error: `Room ${roomId} not found.` }, 404);
      }
      return this.openSseStream(roomId, session, snapshot);
    });

    app.put(
      "/api/rooms/:roomId/rules",
      requireSession,
      requireHost,
      async (c) => {
        const roomId = c.req.param("roomId");
        const session = c.get("session");
        const body = UpdateRulesBodySchema.parse(await readBoundedJson(c));
        const snapshot = this.repository.updateRules(roomId, body.rules);
        this.broadcastRoomUpdate(roomId, "rules_update", {
          rules: snapshot.config.rules,
        });
        this.broadcastRoomUpdate(roomId, "locks_delta", {
          locks: snapshot.locks,
        });
        this.broadcastSnapshotSync(roomId, snapshot);
        return c.json({
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.put(
      "/api/rooms/:roomId/rubric",
      requireSession,
      requireHost,
      async (c) => {
        const roomId = c.req.param("roomId");
        const session = c.get("session");
        const body = UpdateRubricBodySchema.parse(await readBoundedJson(c));
        const snapshot = this.repository.updateRubric(
          roomId,
          body.rubric,
          body.rescaleMode,
        );
        this.broadcastRoomUpdate(roomId, "rubric_update", {
          rubric: snapshot.config.rubric,
        });
        this.broadcastSnapshotSync(roomId, snapshot);
        return c.json({
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.put(
      "/api/rooms/:roomId/items",
      requireSession,
      requireHost,
      async (c) => {
        const roomId = c.req.param("roomId");
        const session = c.get("session");
        const body = UpdateItemsBodySchema.parse(await readBoundedJson(c));
        const snapshot = this.repository.updateItems(roomId, body.items);
        this.broadcastRoomUpdate(roomId, "items_update", {
          items: snapshot.items,
        });
        return c.json({
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.put(
      "/api/rooms/:roomId/items/:itemId/disqualification",
      requireSession,
      requireHost,
      async (c) => {
        const roomId = c.req.param("roomId");
        const itemId = c.req.param("itemId");
        const session = c.get("session");
        const body = DisqualifyItemBodySchema.parse(await readBoundedJson(c));
        const snapshot = this.repository.setItemDisqualification(
          roomId,
          itemId,
          body.disqualified,
          body.reason,
          session.judgeName,
        );
        this.broadcastRoomUpdate(roomId, "items_update", {
          items: snapshot.items,
        });
        this.broadcastRoomUpdate(roomId, "locks_delta", {
          locks: snapshot.locks,
        });
        this.broadcastSnapshotSync(roomId, snapshot);
        return c.json({
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.delete(
      "/api/rooms/:roomId/items/:itemId",
      requireSession,
      requireHost,
      (c) => {
        const roomId = c.req.param("roomId");
        const itemId = c.req.param("itemId");
        const session = c.get("session");
        const snapshot = this.repository.deleteItem(roomId, itemId);
        this.broadcastRoomUpdate(roomId, "item_delete", { itemId });
        this.broadcastSnapshotSync(roomId, snapshot);
        return c.json({
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.post(
      "/api/rooms/:roomId/unlock-all",
      requireSession,
      requireHost,
      (c) => {
        const roomId = c.req.param("roomId");
        const session = c.get("session");
        const snapshot = this.repository.releaseAllLocks(roomId);
        this.broadcastRoomUpdate(roomId, "locks_delta", {
          locks: snapshot.locks,
        });
        return c.json({
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.post(
      "/api/rooms/:roomId/items/:itemId/lock",
      requireSession,
      async (c) => {
        const roomId = c.req.param("roomId");
        const itemId = c.req.param("itemId");
        const session = c.get("session");
        const body = LockBodySchema.parse(await readBoundedJson(c));
        const result = this.repository.acquireLock(
          roomId,
          itemId,
          body.judgeName,
          session.judgeId,
          session.isHost,
        );
        if (result.acquired) {
          this.broadcastRoomUpdate(roomId, "locks_delta", {
            locks: result.snapshot.locks,
          });
        }
        return c.json({
          acquired: result.acquired,
          ...(result.holder !== undefined ? { holder: result.holder } : {}),
          snapshot: this.decorateSnapshot(roomId, result.snapshot, session),
        });
      },
    );

    app.post(
      "/api/rooms/:roomId/items/:itemId/heartbeat",
      requireSession,
      async (c) => {
        const roomId = c.req.param("roomId");
        const itemId = c.req.param("itemId");
        const session = c.get("session");
        const body = LockBodySchema.parse(await readBoundedJson(c));
        const result = this.repository.heartbeatLock(
          roomId,
          itemId,
          body.judgeName,
          session.judgeId,
          session.isHost,
        );
        return c.json({
          acquired: result.acquired,
          ...(result.holder !== undefined ? { holder: result.holder } : {}),
          snapshot: this.decorateSnapshot(roomId, result.snapshot, session),
        });
      },
    );

    app.post("/api/rooms/:roomId/items/:itemId/unlock", async (c) => {
      const roomId = c.req.param("roomId");
      const itemId = c.req.param("itemId");
      const body = UnlockBodySchema.parse(await readBoundedJson(c));
      const token = extractBearerOrQueryToken(c) ?? body.token ?? null;
      if (token === null) {
        return c.json({ error: "Authentication token is required." }, 401);
      }
      const session = this.authService.getSession(token);
      if (session?.roomId !== roomId) {
        return c.json({ error: "Invalid or expired room session." }, 401);
      }
      if (body.forceHost === true && !session.isHost) {
        return c.json({ error: "Host authorization required." }, 403);
      }
      const isHostForce = body.forceHost === true && session.isHost;
      const snapshot = this.repository.releaseLock(
        roomId,
        itemId,
        body.judgeName,
        isHostForce,
        isHostForce ? (body.judgeId ?? session.judgeId) : session.judgeId,
      );
      this.broadcastRoomUpdate(roomId, "locks_delta", {
        locks: snapshot.locks,
      });
      return c.json({
        snapshot: this.decorateSnapshot(roomId, snapshot, session),
      });
    });

    app.post(
      "/api/rooms/:roomId/items/:itemId/grades",
      requireSession,
      async (c) => {
        const roomId = c.req.param("roomId");
        const itemId = c.req.param("itemId");
        const session = c.get("session");
        const body = SubmitGradeBodySchema.parse(await readBoundedJson(c));
        const snapshot = this.repository.upsertGrade(
          roomId,
          itemId,
          body.judgeName,
          body.scores,
          body.comment,
          session.judgeId,
          session.isHost,
          body.criterionComments,
        );
        this.broadcastSnapshotSync(roomId, snapshot);
        return c.json({
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.delete(
      "/api/rooms/:roomId/items/:itemId/grades/:gradeId",
      requireSession,
      requireHost,
      (c) => {
        const roomId = c.req.param("roomId");
        const itemId = c.req.param("itemId");
        const gradeId = c.req.param("gradeId");
        const session = c.get("session");
        const snapshot = this.repository.deleteGrade(roomId, itemId, gradeId);
        this.broadcastRoomUpdate(roomId, "grade_delete", { gradeId });
        this.broadcastSnapshotSync(roomId, snapshot);
        return c.json({
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.delete(
      "/api/rooms/:roomId/judges",
      requireSession,
      requireHost,
      async (c) => {
        const roomId = c.req.param("roomId");
        const session = c.get("session");
        const body = z
          .object({ judgeKey: z.string().trim().min(1) })
          .parse(await readBoundedJson(c));
        const callerJudgeKey = resolveJudgeKey({
          judgeId: session.judgeId,
          judgeName: session.judgeName,
        });
        const snapshot = this.repository.deleteJudge(
          roomId,
          body.judgeKey,
          session.isHost,
          callerJudgeKey,
        );
        this.broadcastRoomUpdate(roomId, "locks_delta", {
          locks: snapshot.locks,
        });
        this.broadcastSnapshotSync(roomId, snapshot);
        return c.json({
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.put(
      "/api/rooms/:roomId/items/:itemId/media",
      requireSession,
      requireHost,
      async (c) => {
        const roomId = c.req.param("roomId");
        const itemId = c.req.param("itemId");
        const session = c.get("session");
        const fileName = decodeHeaderFileName(
          c.req.header("x-media-filename"),
          `${itemId}.bin`,
        );
        const mimeType =
          c.req.header("content-type")?.trim() ?? "application/octet-stream";
        const bytes = await readBoundedBytes(c, MAX_MEDIA_BODY_BYTES);
        const snapshot = await this.repository.saveMediaBytes(
          roomId,
          itemId,
          fileName,
          mimeType,
          bytes,
        );
        this.broadcastRoomUpdate(roomId, "items_update", {
          items: snapshot.items,
        });
        return c.json({
          snapshot: this.decorateSnapshot(roomId, snapshot, session),
        });
      },
    );

    app.get("/api/rooms/:roomId/items/:itemId/media", requireSession, (c) => {
      const roomId = c.req.param("roomId");
      const itemId = c.req.param("itemId");
      const record = this.repository.getMediaDescriptor(roomId, itemId);
      if (record === null || !existsSync(record.filePath)) {
        return c.json({ error: `Media for item ${itemId} not found.` }, 404);
      }
      return streamMediaWithRange(c, record);
    });

    app.get("/api/rooms/:roomId/backup", requireSession, requireHost, (c) => {
      const roomId = c.req.param("roomId");
      const backup = this.repository.exportBackup(roomId);
      return c.json({ backup });
    });
  }

  private async rateLimitMiddleware(
    c: Context<{ Variables: AppVariables }>,
    next: Next,
  ): Promise<Response | undefined> {
    const incoming = (c.env as { incoming?: IncomingMessage } | undefined)
      ?.incoming;
    const clientIp = incoming?.socket.remoteAddress ?? "local";
    const check = this.rateLimiter.check(clientIp);
    if (!check.allowed) {
      c.header("Retry-After", String(check.retryAfterSeconds));
      return c.json(
        { error: "Too many authentication attempts. Try again shortly." },
        429,
      );
    }
    await next();
    return undefined;
  }

  private openSseStream(
    roomId: string,
    session: SessionRecord,
    initialSnapshot: RoomSnapshot,
  ): Response {
    const encoder = new TextEncoder();
    let activeSubscriber: SseSubscriber | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start: (controller): void => {
        const subscriber: SseSubscriber = {
          token: session.token,
          judgeId: session.judgeId,
          judgeName: session.judgeName,
          isHost: session.isHost,
          connectedAt: this.nowProvider(),
          controller,
        };
        activeSubscriber = subscriber;
        const subscribers =
          this.sseSubscribersByRoom.get(roomId) ?? new Set<SseSubscriber>();
        subscribers.add(subscriber);
        this.sseSubscribersByRoom.set(roomId, subscribers);

        const initial = this.decorateSnapshot(roomId, initialSnapshot, session);
        controller.enqueue(
          encoder.encode(
            `event: snapshot_sync\ndata: ${JSON.stringify({ snapshot: initial })}\n\n`,
          ),
        );
        this.broadcastPresence(roomId);
      },
      cancel: (): void => {
        if (activeSubscriber !== null) {
          this.sseSubscribersByRoom.get(roomId)?.delete(activeSubscriber);
          this.broadcastPresence(roomId);
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  }

  private collectOnlineJudges(roomId: string): OnlineJudgePresence[] {
    const subscribers = this.sseSubscribersByRoom.get(roomId);
    if (subscribers === undefined) {
      return [];
    }
    const byJudgeId = new Map<string, OnlineJudgePresence>();
    for (const subscriber of subscribers) {
      const key = subscriber.judgeId.trim().toLowerCase();
      const existing = byJudgeId.get(key);
      if (existing === undefined) {
        byJudgeId.set(key, {
          judgeId: subscriber.judgeId,
          judgeName: subscriber.judgeName,
          isHost: subscriber.isHost,
          connectedAt: subscriber.connectedAt,
        });
      } else if (subscriber.isHost && !existing.isHost) {
        byJudgeId.set(key, { ...existing, isHost: true });
      }
    }
    return Array.from(byJudgeId.values());
  }

  private decorateSnapshot(
    roomId: string,
    snapshot: RoomSnapshot,
    viewer: { judgeId: string; judgeName: string; isHost: boolean },
  ): RoomSnapshot {
    const onlineJudges = this.collectOnlineJudges(roomId);
    const enriched: RoomSnapshot = {
      ...snapshot,
      connectedPeers: onlineJudges.length,
      onlineJudges,
    };
    return filterSnapshotForViewer(
      enriched,
      viewer.judgeName,
      viewer.isHost,
      viewer.judgeId,
    );
  }

  private broadcastPresence(roomId: string): void {
    const onlineJudges = this.collectOnlineJudges(roomId);
    this.broadcastRoomUpdate(roomId, "peers_update", {
      connectedPeers: onlineJudges.length,
      onlineJudges,
    });
  }

  private broadcastSnapshotSync(roomId: string, snapshot: RoomSnapshot): void {
    const subscribers = this.sseSubscribersByRoom.get(roomId);
    if (subscribers === undefined) {
      return;
    }
    const encoder = new TextEncoder();
    for (const subscriber of subscribers) {
      const scoped = this.decorateSnapshot(roomId, snapshot, subscriber);
      const frame = encoder.encode(
        `event: snapshot_sync\ndata: ${JSON.stringify({ snapshot: scoped })}\n\n`,
      );
      try {
        subscriber.controller.enqueue(frame);
      } catch {
        subscribers.delete(subscriber);
      }
    }
  }

  private broadcastRoomUpdate(
    roomId: string,
    eventName: string,
    payload: unknown,
  ): void {
    const subscribers = this.sseSubscribersByRoom.get(roomId);
    if (subscribers === undefined) {
      return;
    }
    const frame = new TextEncoder().encode(
      `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`,
    );
    for (const subscriber of subscribers) {
      try {
        subscriber.controller.enqueue(frame);
      } catch {
        subscribers.delete(subscriber);
      }
    }
  }

  private markSubscriberAsHost(roomId: string, token: string): void {
    const subscribers = this.sseSubscribersByRoom.get(roomId);
    if (subscribers === undefined) {
      return;
    }
    for (const subscriber of subscribers) {
      if (subscriber.token === token) {
        subscriber.isHost = true;
      }
    }
    this.broadcastPresence(roomId);
  }

  private removeSubscribersByToken(roomId: string, token: string): void {
    const subscribers = this.sseSubscribersByRoom.get(roomId);
    if (subscribers === undefined) {
      return;
    }
    for (const subscriber of subscribers) {
      if (subscriber.token === token) {
        subscribers.delete(subscriber);
        try {
          subscriber.controller.close();
        } catch {
          continue;
        }
      }
    }
  }

  private closeRoomStreams(roomId: string): void {
    const subscribers = this.sseSubscribersByRoom.get(roomId);
    if (subscribers === undefined) {
      return;
    }
    for (const subscriber of subscribers) {
      try {
        subscriber.controller.close();
      } catch {
        continue;
      }
    }
    this.sseSubscribersByRoom.delete(roomId);
  }

  private serveStaticAsset(c: Context): Response {
    if (!existsSync(this.distDir)) {
      return c.text(
        "Frontend build not found in dist/. Run npm run build first.",
        404,
      );
    }
    const requestPath = c.req.path === "/" ? "/index.html" : c.req.path;
    const safeRelative = path
      .normalize(decodeURIComponent(requestPath))
      .replace(/^([.]{2}(\/|\\|$))+/, "")
      .replace(/^[/\\]+/, "");
    let resolved = path.resolve(this.distDir, safeRelative);
    if (!resolved.startsWith(this.distDir)) {
      return c.text("Forbidden", 403);
    }
    if (!existsSync(resolved) || statSync(resolved).isDirectory()) {
      resolved = path.resolve(this.distDir, "index.html");
    }
    if (!existsSync(resolved)) {
      return c.text("Not Found", 404);
    }
    const ext = path.extname(resolved).toLowerCase();
    if (path.basename(resolved).toLowerCase() === "index.html") {
      const rawHtml = readFileSync(resolved, "utf-8");
      const injectedHtml = injectServerTransportMeta(rawHtml);
      return new Response(injectedHtml, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }
    const contentType = STATIC_MIME_TYPES[ext] ?? "application/octet-stream";
    const stats = statSync(resolved);
    const webStream = Readable.toWeb(
      createReadStream(resolved),
    ) as ReadableStream<Uint8Array>;
    return new Response(webStream, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(stats.size),
      },
    });
  }
}

class BodyLimitError extends Error {
  public constructor(maxBytes: number) {
    super(`Request body exceeds the ${String(maxBytes)} byte limit.`);
    this.name = "BodyLimitError";
  }
}

function extractBearerOrQueryToken(c: Context): string | null {
  const authHeader = c.req.header("authorization");
  if (authHeader !== undefined) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1] !== undefined) {
      return match[1].trim();
    }
  }
  const queryToken = c.req.query("token");
  if (queryToken !== undefined && queryToken.trim().length > 0) {
    return queryToken.trim();
  }
  return null;
}

async function readBoundedBytes(
  c: Context,
  maxBytes: number,
): Promise<Uint8Array> {
  const contentLength = Number(c.req.header("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new BodyLimitError(maxBytes);
  }
  const body = c.req.raw.body;
  if (body === null) {
    return new Uint8Array(0);
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) {
      break;
    }
    total += next.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new BodyLimitError(maxBytes);
    }
    chunks.push(next.value);
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

async function readBoundedJson(c: Context): Promise<unknown> {
  const bytes = await readBoundedBytes(c, MAX_JSON_BODY_BYTES);
  if (bytes.byteLength === 0) {
    return {};
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

function streamMediaWithRange(
  c: Context,
  record: {
    filePath: string;
    mimeType: string;
    byteLength: number;
    fileName: string;
  },
): Response {
  const totalSize = statSync(record.filePath).size;
  const rangeHeader = c.req.header("range");
  const contentDisposition = buildMediaContentDisposition(record.fileName);

  if (rangeHeader !== undefined) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
    if (match?.[1] !== undefined) {
      const start = Number(match[1]);
      const rawEnd =
        match[2] !== undefined && match[2].length > 0
          ? Number(match[2])
          : totalSize - 1;
      const end = Math.min(rawEnd, totalSize - 1);
      if (start < 0 || start >= totalSize || end < start) {
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${String(totalSize)}` },
        });
      }
      const chunkStream = Readable.toWeb(
        createReadStream(record.filePath, { start, end }),
      ) as ReadableStream<Uint8Array>;
      return new Response(chunkStream, {
        status: 206,
        headers: {
          "Content-Type": record.mimeType,
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${String(start)}-${String(end)}/${String(totalSize)}`,
          "Content-Length": String(end - start + 1),
          "Content-Disposition": contentDisposition,
        },
      });
    }
  }

  const fullStream = Readable.toWeb(
    createReadStream(record.filePath),
  ) as ReadableStream<Uint8Array>;
  return new Response(fullStream, {
    status: 200,
    headers: {
      "Content-Type": record.mimeType,
      "Accept-Ranges": "bytes",
      "Content-Length": String(totalSize),
      "Content-Disposition": contentDisposition,
    },
  });
}

function decodeHeaderFileName(
  rawHeader: string | undefined,
  fallback: string,
): string {
  const trimmed = rawHeader?.trim() ?? "";
  if (trimmed.length === 0) {
    return fallback;
  }
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

function buildMediaContentDisposition(fileName: string): string {
  const asciiFallback = fileName
    .replaceAll(/[^\x20-\x7e]/g, "_")
    .replaceAll(/["\r\n\\]/g, "_");
  return `inline; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function injectServerTransportMeta(rawHtml: string): string {
  if (rawHtml.includes('name="grade-deck-transport"')) {
    return rawHtml;
  }
  if (rawHtml.includes("</head>")) {
    return rawHtml.replace(
      "</head>",
      `  ${SERVER_TRANSPORT_META_TAG}\n  </head>`,
    );
  }
  return `${SERVER_TRANSPORT_META_TAG}\n${rawHtml}`;
}
