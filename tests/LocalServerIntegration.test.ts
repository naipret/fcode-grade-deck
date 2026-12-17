import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LocalServer } from "../server/LocalServer";
import { SqliteRoomRepository } from "../server/SqliteRoomRepository";
import { createDefaultRoomRules } from "../src/config/DefaultRules";
import {
  createMultiCriteriaTestRubric,
  createSimpleTestRubric,
} from "./helpers/TestRubrics";
import {
  RoomBackupSchema,
  RoomSnapshotSchema,
} from "../src/model/DomainSchemas";
import type { SubmissionItem } from "../src/model/DomainTypes";
import { HttpRoomTransport } from "../src/repository/HttpRoomTransport";
import {
  hasServerTransportMeta,
  probeLocalServerHealth,
} from "../src/repository/TransportFactory";
import { hashRoomPassword } from "../src/util/CryptoHelper";

const tempDirs: string[] = [];
const activeServers: LocalServer[] = [];

async function readSseUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  eventName: string,
): Promise<string> {
  let text = "";
  while (!text.includes(`event: ${eventName}`)) {
    const result = await reader.read();
    if (result.done) {
      break;
    }
    text += new TextDecoder().decode(result.value);
  }
  return text;
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop();
    if (server !== undefined) {
      await server.stop();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("LocalServer and HttpRoomTransport integration", () => {
  it("serves health, room creation, auth, Range media, SSE events, locks, late upsert, and delete", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-srv-"));
    tempDirs.push(dataDir);
    let clockNow = 100000;

    const server = new LocalServer({
      port: 0,
      dataDir,
      nowProvider: (): number => clockNow,
    });
    activeServers.push(server);
    const { baseUrl } = await server.start();

    expect(await probeLocalServerHealth(baseUrl)).toBe(true);

    const hostTransport = new HttpRoomTransport({ baseUrl });
    const mediaPayload = new TextEncoder().encode(
      "\n%PDF-1.7\nSynthetic PDF Body Content",
    );

    const rules = {
      ...createDefaultRoomRules(),
      judgesPerItem: 1,
      lockTimeoutSeconds: 30,
    };

    const created = await hostTransport.createRoom({
      roomId: "http-room-1",
      title: "Localhost Integration Room",
      hostName: "HostAdmin",
      password: "server-password",
      hostPassword: "host-server-password",
      rules,
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "CAND-01",
          name: "Synthetic Applicant",
          email: "applicant@example.test",
          tag: "Cohort X",
          externalUrl: "",
          fileReference: "CAND-01.pdf",
          metadata: {},
          media: null,
        },
      ],
      mediaEntries: [
        {
          itemId: "CAND-01",
          fileName: "CAND-01.pdf",
          mimeType: "application/pdf",
          bytes: mediaPayload,
        },
      ],
    });
    expect(created.items[0]?.media?.kind).toBe("pdf");
    expect(created.config).not.toHaveProperty("passwordHash");

    const passwordHash = await hashRoomPassword(
      "http-room-1",
      "server-password",
    );
    const hostPasswordHash = await hashRoomPassword(
      "http-room-1",
      "host-server-password",
    );
    const snapshotWithLegacyHash = RoomSnapshotSchema.parse({
      ...created,
      config: { ...created.config, passwordHash },
    });
    expect(snapshotWithLegacyHash.config).not.toHaveProperty("passwordHash");

    const duplicateRoomResponse = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomId: "http-room-1",
        title: "Duplicate Room",
        hostName: "HostAdmin",
        passwordHash,
        hostPasswordHash,
        rules,
        rubric: createSimpleTestRubric(),
        items: [],
      }),
    });
    expect(duplicateRoomResponse.status).toBe(409);

    const judgeTransport = new HttpRoomTransport({ baseUrl });
    await expect(
      judgeTransport.joinRoom({
        roomId: "http-room-1",
        judgeName: "JudgeAlpha",
        password: "bad-password",
      }),
    ).rejects.toThrow();
    await expect(
      judgeTransport.joinRoom({
        roomId: "http-room-1",
        judgeName: "HostPasswordCannotJoin",
        password: "host-server-password",
      }),
    ).rejects.toThrow();

    await judgeTransport.joinRoom({
      roomId: "http-room-1",
      judgeName: "JudgeAlpha",
      password: "server-password",
    });

    const joinTokenRes = await fetch(`${baseUrl}/api/rooms/http-room-1/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passwordHash, judgeName: "RawJudge" }),
    });
    expect(joinTokenRes.status).toBe(200);
    const { token: judgeToken } = (await joinTokenRes.json()) as {
      token: string;
    };

    const roomOnlyRulesResponse = await fetch(
      `${baseUrl}/api/rooms/http-room-1/rules`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${judgeToken}`,
        },
        body: JSON.stringify({ rules }),
      },
    );
    expect(roomOnlyRulesResponse.status).toBe(403);

    const asHostWithRoomPassword = await fetch(
      `${baseUrl}/api/rooms/http-room-1/join`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passwordHash, asHost: true }),
      },
    );
    expect(asHostWithRoomPassword.status).toBe(401);

    const asHostWithHostPassword = await fetch(
      `${baseUrl}/api/rooms/http-room-1/join`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passwordHash: hostPasswordHash, asHost: true }),
      },
    );
    expect(asHostWithHostPassword.status).toBe(200);
    const { token: hostToken } = (await asHostWithHostPassword.json()) as {
      token: string;
    };

    const hostRulesResponse = await fetch(
      `${baseUrl}/api/rooms/http-room-1/rules`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${hostToken}`,
        },
        body: JSON.stringify({ rules }),
      },
    );
    expect(hostRulesResponse.status).toBe(200);

    const roomBackupResponse = await fetch(
      `${baseUrl}/api/rooms/http-room-1/backup`,
      { headers: { Authorization: `Bearer ${judgeToken}` } },
    );
    expect(roomBackupResponse.status).toBe(403);
    const hostBackupResponse = await fetch(
      `${baseUrl}/api/rooms/http-room-1/backup`,
      { headers: { Authorization: `Bearer ${hostToken}` } },
    );
    expect(hostBackupResponse.status).toBe(200);
    expect(await hostBackupResponse.json()).not.toHaveProperty(
      "backup.config.passwordHash",
    );

    const rangeResponse = await fetch(
      `${baseUrl}/api/rooms/http-room-1/items/CAND-01/media`,
      {
        headers: {
          Authorization: `Bearer ${judgeToken}`,
          Range: "bytes=1-8",
        },
      },
    );
    expect(rangeResponse.status).toBe(206);
    expect(rangeResponse.headers.get("content-range")).toBe(
      `bytes 1-8/${String(mediaPayload.byteLength)}`,
    );
    expect(await rangeResponse.text()).toBe("%PDF-1.7");

    const sseController = new AbortController();
    const sseResponse = await fetch(
      `${baseUrl}/api/rooms/http-room-1/events?token=${encodeURIComponent(judgeToken)}`,
      { signal: sseController.signal },
    );
    expect(sseResponse.status).toBe(200);
    const sseReader = sseResponse.body?.getReader();
    expect(sseReader).toBeDefined();
    if (sseReader !== undefined) {
      const firstChunk = await sseReader.read();
      const firstText = new TextDecoder().decode(firstChunk.value);
      expect(firstText).toContain("event: snapshot_sync");
    }
    if (sseReader === undefined) {
      throw new Error("SSE response body reader was unavailable.");
    }

    const lockA = await judgeTransport.acquireLock("CAND-01", "JudgeAlpha");
    expect(lockA.acquired).toBe(true);
    expect(await readSseUntil(sseReader, "locks_delta")).toContain(
      "event: locks_delta",
    );

    const heartbeat = await judgeTransport.heartbeatLock(
      "CAND-01",
      "JudgeAlpha",
    );
    expect(heartbeat.acquired).toBe(true);

    const judgeBeta = new HttpRoomTransport({ baseUrl });
    await judgeBeta.joinRoom({
      roomId: "http-room-1",
      judgeName: "JudgeBeta",
      password: "server-password",
    });
    const lockConflict = await judgeBeta.acquireLock("CAND-01", "JudgeBeta");
    expect(lockConflict.acquired).toBe(false);
    expect(lockConflict.holder).toBe("JudgeAlpha");

    clockNow += 40000;
    const lockAfterTimeout = await judgeBeta.acquireLock(
      "CAND-01",
      "JudgeBeta",
    );
    expect(lockAfterTimeout.acquired).toBe(true);

    const beaconResponse = await fetch(
      `${baseUrl}/api/rooms/http-room-1/items/CAND-01/unlock`,
      {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({
          judgeName: "JudgeBeta",
          forceHost: false,
          token: judgeToken,
        }),
      },
    );
    expect(beaconResponse.status).toBe(200);

    await judgeBeta.submitGrade({
      itemId: "CAND-01",
      judgeName: "JudgeBeta",
      scores: { "criterion-1": 90 },
      comment: "Primary review",
    });
    expect(await readSseUntil(sseReader, "snapshot_sync")).toContain(
      "event: snapshot_sync",
    );

    await judgeTransport.submitGrade({
      itemId: "CAND-01",
      judgeName: "JudgeAlpha",
      scores: { "criterion-1": 80 },
      comment: "Late arrival",
    });

    const idempotentRetry = await judgeTransport.submitGrade({
      itemId: "CAND-01",
      judgeName: "JudgeAlpha",
      scores: { "criterion-1": 84 },
      comment: "Idempotent update",
    });
    expect(idempotentRetry.grades).toHaveLength(2);
    expect(
      idempotentRetry.grades.find((grade) => grade.judgeName === "JudgeAlpha")
        ?.totalScore,
    ).toBe(84);

    const judgeDeleteGrade = await fetch(
      `${baseUrl}/api/rooms/http-room-1/items/CAND-01/grades/CAND-01%3Ajudgealpha`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${judgeToken}` },
      },
    );
    expect(judgeDeleteGrade.status).toBe(403);
    const judgeForceUnlock = await fetch(
      `${baseUrl}/api/rooms/http-room-1/items/CAND-01/unlock`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${judgeToken}`,
        },
        body: JSON.stringify({
          judgeName: "JudgeBeta",
          forceHost: true,
        }),
      },
    );
    expect(judgeForceUnlock.status).toBe(403);

    const afterDelete = await hostTransport.deleteGrade(
      "CAND-01",
      "CAND-01:judgealpha",
    );
    expect(afterDelete.grades).toHaveLength(1);

    const backup = await hostTransport.exportBackup();
    expect(backup.config.roomId).toBe("http-room-1");
    expect(backup.grades).toHaveLength(1);
    expect(backup.config).not.toHaveProperty("passwordHash");
    const backupWithLegacyHash = RoomBackupSchema.parse({
      ...backup,
      config: { ...backup.config, passwordHash },
    });
    expect(backupWithLegacyHash.config).not.toHaveProperty("passwordHash");

    const fetchedMedia = await judgeTransport.fetchMedia("CAND-01");
    expect(fetchedMedia.bytes.byteLength).toBe(mediaPayload.byteLength);

    const oversizedJsonResponse = await fetch(`${baseUrl}/api/rooms`, {
      method: "POST",
      body: " ".repeat(10 * 1024 * 1024 + 1),
    });
    expect(oversizedJsonResponse.status).toBe(413);
    const oversizedMediaResponse = await fetch(
      `${baseUrl}/api/rooms/http-room-1/items/CAND-01/media`,
      {
        method: "PUT",
        headers: { Authorization: `Bearer ${hostToken}` },
        body: new Blob(["x".repeat(50 * 1024 * 1024 + 1)]),
      },
    );
    expect(oversizedMediaResponse.status).toBe(413);

    const judgeDeleteRoom = await fetch(`${baseUrl}/api/rooms/http-room-1`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostPasswordHash: passwordHash }),
    });
    expect(judgeDeleteRoom.status).toBe(401);

    sseController.abort();
    await hostTransport.deleteStoredRoom("http-room-1", "host-server-password");
    const roomsAfterDelete = await judgeTransport.listStoredRooms();
    expect(roomsAfterDelete).toHaveLength(0);

    await hostTransport.leaveRoom();
    await judgeTransport.leaveRoom();
    await judgeBeta.leaveRoom();
  });

  it("keeps grades from same-name judges separate by judgeId", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-identity-"));
    tempDirs.push(dataDir);
    const server = new LocalServer({ port: 0, dataDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();
    const hostTransport = new HttpRoomTransport({ baseUrl });
    await hostTransport.createRoom({
      roomId: "http-identity-room",
      title: "Identity Room",
      hostName: "Host",
      password: "room-pass",
      hostPassword: "host-pass",
      rules: createDefaultRoomRules(),
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "ITEM-1",
          name: "Synthetic Item",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
      ],
      mediaEntries: [],
    });

    const firstJudge = new HttpRoomTransport({ baseUrl });
    const secondJudge = new HttpRoomTransport({ baseUrl });
    await firstJudge.joinRoom({
      roomId: "http-identity-room",
      judgeName: "Minh",
      judgeId: "judge-minh-a4f2",
      password: "room-pass",
    });
    await secondJudge.joinRoom({
      roomId: "http-identity-room",
      judgeName: "Minh",
      judgeId: "judge-minh-b7c9",
      password: "room-pass",
    });
    await firstJudge.submitGrade({
      itemId: "ITEM-1",
      judgeName: "Minh",
      judgeId: "judge-minh-a4f2",
      scores: {},
      comment: "First review",
    });
    const snapshot = await secondJudge.submitGrade({
      itemId: "ITEM-1",
      judgeName: "Minh",
      judgeId: "judge-minh-b7c9",
      scores: {},
      comment: "Second review",
    });
    const sameNameGrades = snapshot.grades.filter(
      (grade) => grade.judgeName === "Minh",
    );
    expect(sameNameGrades).toHaveLength(2);
    expect(new Set(sameNameGrades.map((grade) => grade.id)).size).toBe(2);

    await expect(firstJudge.authenticateHost("wrong-pass")).rejects.toThrow();
    await firstJudge.authenticateHost("host-pass");
    const elevatedSnapshot = await firstJudge.updateRules({
      ...snapshot.config.rules,
      passCutoff: 65,
    });
    expect(elevatedSnapshot.config.rules.passCutoff).toBe(65);

    await hostTransport.leaveRoom();
    await firstJudge.leaveRoom();
    await secondJudge.leaveRoom();
  });

  it("migrates existing SQLite rooms, grades, and locks tables safely", async () => {
    const dataDir = mkdtempSync(
      path.join(os.tmpdir(), "grade-deck-migration-"),
    );
    tempDirs.push(dataDir);
    const database = new DatabaseSync(path.join(dataDir, "rubric-grader.db"));
    database.exec(`
      CREATE TABLE rooms (
        room_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        host_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        rules_json TEXT NOT NULL,
        rubric_json TEXT NOT NULL
      );
      CREATE TABLE items (
        room_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (room_id, item_id)
      );
      CREATE TABLE grades (
        grade_id TEXT NOT NULL,
        room_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        judge_key TEXT NOT NULL,
        judge_name TEXT NOT NULL,
        scores_json TEXT NOT NULL,
        total_score REAL NOT NULL,
        comment TEXT NOT NULL,
        submitted_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (room_id, item_id, judge_key)
      );
      CREATE TABLE locks (
        room_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        judge_name TEXT NOT NULL,
        acquired_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_heartbeat_at INTEGER NOT NULL,
        PRIMARY KEY (room_id, item_id)
      );
      CREATE TABLE media_files (
        room_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        stored_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        byte_length INTEGER NOT NULL,
        PRIMARY KEY (room_id, item_id)
      );
    `);
    const passwordHash = await hashRoomPassword("legacy-room", "legacy-pass");
    database
      .prepare(
        "INSERT INTO rooms (room_id, title, host_name, password_hash, created_at, rules_json, rubric_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        "legacy-room",
        "Legacy Room",
        "Legacy Host",
        passwordHash,
        1,
        JSON.stringify(createDefaultRoomRules()),
        JSON.stringify(createSimpleTestRubric()),
      );
    database.close();

    const server = new LocalServer({ port: 0, dataDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();
    const hostJoin = await fetch(`${baseUrl}/api/rooms/legacy-room/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passwordHash, asHost: true }),
    });
    expect(hostJoin.status).toBe(200);
    const responseBody = (await hostJoin.json()) as {
      snapshot: { config: Record<string, unknown> };
    };
    expect(responseBody.snapshot.config).not.toHaveProperty("passwordHash");
  });

  it("serves .mjs static worker assets as JavaScript and normalizes generic media MIME types", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-srv-"));
    const distDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-dist-"));
    tempDirs.push(dataDir, distDir);

    writeFileSync(
      path.join(distDir, "pdf.worker.min.mjs"),
      "export const ready = true;\n",
      "utf-8",
    );

    const server = new LocalServer({ port: 0, dataDir, distDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();

    const workerResponse = await fetch(`${baseUrl}/pdf.worker.min.mjs`);
    expect(workerResponse.status).toBe(200);
    expect(workerResponse.headers.get("content-type")).toBe(
      "application/javascript; charset=utf-8",
    );

    const transport = new HttpRoomTransport({ baseUrl });
    const created = await transport.createRoom({
      roomId: "mime-room",
      title: "MIME Normalization Room",
      hostName: "Host",
      password: "room-password",
      hostPassword: "host-password",
      rules: createDefaultRoomRules(),
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "DOC-01",
          name: "PDF Applicant",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "report.pdf",
          metadata: {},
          media: null,
        },
      ],
      mediaEntries: [
        {
          itemId: "DOC-01",
          fileName: "report.pdf",
          mimeType: "application/octet-stream",
          bytes: new TextEncoder().encode("%PDF-1.7\n"),
        },
      ],
    });
    expect(created.items[0]?.media?.mimeType).toBe("application/pdf");

    const fetched = await transport.fetchMedia("DOC-01");
    expect(fetched.mimeType).toBe("application/pdf");
    await transport.leaveRoom();
  });

  it("enforces auth rate limits, Blind Mode filtering, grading lock, unlock-all, and no-delete items", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-sec-"));
    tempDirs.push(dataDir);
    const server = new LocalServer({ port: 0, dataDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();

    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.headers.get("access-control-allow-origin")).toBeNull();

    const host = new HttpRoomTransport({ baseUrl });
    const blindRules = {
      ...createDefaultRoomRules(),
      visibility: "blind" as const,
      judgesPerItem: 2,
    };
    const itemOne: SubmissionItem = {
      id: "ITEM-1",
      name: "Blind Item",
      email: "",
      tag: "",
      externalUrl: "",
      fileReference: "",
      metadata: {},
      media: null,
    };
    await host.createRoom({
      roomId: "sec-room",
      title: "Security Room",
      hostName: "Host",
      password: "room-password",
      hostPassword: "host-password",
      rules: blindRules,
      rubric: createSimpleTestRubric(),
      items: [itemOne],
      mediaEntries: [],
    });

    await host.submitGrade({
      itemId: "ITEM-1",
      judgeName: "Host",
      judgeId: "host-id",
      scores: { "criterion-1": 95 },
      comment: "Host grade",
    });

    const judge = new HttpRoomTransport({ baseUrl });
    const judgeJoined = await judge.joinRoom({
      roomId: "sec-room",
      judgeName: "JudgeOne",
      judgeId: "judge-1",
      password: "room-password",
    });
    expect(judgeJoined.grades).toHaveLength(0);
    expect(judgeJoined.gradeCountsByItem).toEqual({ "ITEM-1": 1 });

    await judge.acquireLock("ITEM-1", "JudgeOne", "judge-1");
    const afterUnlockAll = await host.releaseAllLocks();
    expect(afterUnlockAll.locks).toHaveLength(0);

    await host.updateRules({ ...blindRules, gradingLocked: true });
    await expect(
      judge.acquireLock("ITEM-1", "JudgeOne", "judge-1"),
    ).rejects.toThrow("Grading is locked by the host.");

    await expect(host.updateItems([], [])).rejects.toThrow(
      "Existing submissions cannot be deleted mid-session.",
    );

    const wrongHash = await hashRoomPassword("sec-room", "wrong-password");
    for (let attempt = 0; attempt < 19; attempt += 1) {
      const res = await fetch(`${baseUrl}/api/rooms/sec-room/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passwordHash: wrongHash }),
      });
      expect(res.status).toBe(401);
    }
    const throttled = await fetch(`${baseUrl}/api/rooms/sec-room/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passwordHash: wrongHash }),
    });
    expect(throttled.status).toBe(429);
    expect(throttled.headers.get("retry-after")).not.toBeNull();

    await host.leaveRoom();
    await judge.leaveRoom();
  });

  it("injects server transport meta tag when serving index.html", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-srv-"));
    const distDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-dist-"));
    tempDirs.push(dataDir, distDir);

    writeFileSync(
      path.join(distDir, "index.html"),
      "<!doctype html><html><head><title>Test</title></head><body></body></html>",
      "utf-8",
    );

    const server = new LocalServer({ port: 0, dataDir, distDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();

    const response = await fetch(`${baseUrl}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const html = await response.text();
    expect(html).toContain(
      '<meta name="grade-deck-transport" content="http" />',
    );
    expect(hasServerTransportMeta()).toBe(false);
  });

  it("preserves UTF-8 filenames and hostId identity across upload and stream", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-srv-"));
    tempDirs.push(dataDir);

    const server = new LocalServer({ port: 0, dataDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();

    const transport = new HttpRoomTransport({ baseUrl });
    const utf8FileName = "SUB-001_Hồ sơ (1).pdf";
    const created = await transport.createRoom({
      roomId: "utf8-room",
      title: "UTF-8 Media Room",
      hostName: "Alice Nguyễn",
      hostId: "host-uuid-123",
      password: "room-password",
      hostPassword: "host-password",
      rules: createDefaultRoomRules(),
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "SUB-001",
          name: "Bob Trần",
          email: "",
          tag: "CN1",
          externalUrl: "",
          fileReference: utf8FileName,
          metadata: {},
          media: null,
        },
      ],
      mediaEntries: [
        {
          itemId: "SUB-001",
          fileName: utf8FileName,
          mimeType: "application/pdf",
          bytes: new TextEncoder().encode("%PDF-1.4\nTest"),
        },
      ],
    });

    expect(created.items[0]?.media?.fileName).toBe(utf8FileName);

    const downloaded = await transport.fetchMedia("SUB-001");
    expect(downloaded.fileName).toBe(utf8FileName);

    const hostAuthResponse = await fetch(
      `${baseUrl}/api/rooms/utf8-room/restore`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          passwordHash: await hashRoomPassword("utf8-room", "host-password"),
          judgeId: "host-uuid-123",
        }),
      },
    );
    expect(hostAuthResponse.status).toBe(200);
    const { token } = (await hostAuthResponse.json()) as { token: string };
    const sseResponse = await fetch(
      `${baseUrl}/api/rooms/utf8-room/events?token=${encodeURIComponent(token)}`,
    );
    expect(sseResponse.status).toBe(200);
    const reader = sseResponse.body?.getReader();
    expect(reader).toBeDefined();
    if (reader !== undefined) {
      const eventText = await readSseUntil(reader, "peers_update");
      expect(eventText).toContain('"judgeId":"host-uuid-123"');
      await reader.cancel();
    }

    await transport.leaveRoom();
  });

  it("enforces authenticated session.judgeId on lock, unlock, and grade endpoints", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-spoof-"));
    tempDirs.push(dataDir);
    const server = new LocalServer({ port: 0, dataDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();

    const hostTransport = new HttpRoomTransport({ baseUrl });
    await hostTransport.createRoom({
      roomId: "http-spoof-room",
      title: "Spoof Protection Room",
      hostName: "HostUser",
      hostId: "host-uuid-01",
      password: "room-password",
      hostPassword: "host-password",
      rules: createDefaultRoomRules(),
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "ITEM-1",
          name: "Synthetic Item",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
      ],
      mediaEntries: [],
    });

    const passwordHash = await hashRoomPassword(
      "http-spoof-room",
      "room-password",
    );
    const hostPasswordHash = await hashRoomPassword(
      "http-spoof-room",
      "host-password",
    );

    const joinJudgeA = await fetch(
      `${baseUrl}/api/rooms/http-spoof-room/join`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          passwordHash,
          judgeName: "JudgeA",
          judgeId: "judge-a-id",
        }),
      },
    );
    expect(joinJudgeA.status).toBe(200);
    const { token: tokenA } = (await joinJudgeA.json()) as { token: string };

    const joinJudgeB = await fetch(
      `${baseUrl}/api/rooms/http-spoof-room/join`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          passwordHash,
          judgeName: "JudgeB",
          judgeId: "judge-b-id",
        }),
      },
    );
    expect(joinJudgeB.status).toBe(200);
    const { token: tokenB } = (await joinJudgeB.json()) as { token: string };

    const spoofedLockResponse = await fetch(
      `${baseUrl}/api/rooms/http-spoof-room/items/ITEM-1/lock`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({
          judgeName: "JudgeA",
          judgeId: "judge-b-id",
        }),
      },
    );
    expect(spoofedLockResponse.status).toBe(200);
    const lockJson = (await spoofedLockResponse.json()) as {
      acquired: boolean;
      snapshot: { locks: { itemId: string; judgeId?: string }[] };
    };
    expect(lockJson.acquired).toBe(true);
    expect(lockJson.snapshot.locks[0]?.judgeId).toBe("judge-a-id");

    const nonHostForceUnlock = await fetch(
      `${baseUrl}/api/rooms/http-spoof-room/items/ITEM-1/unlock`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({
          judgeName: "JudgeA",
          judgeId: "judge-a-id",
          forceHost: true,
        }),
      },
    );
    expect(nonHostForceUnlock.status).toBe(403);

    const spoofedUnlockResponse = await fetch(
      `${baseUrl}/api/rooms/http-spoof-room/items/ITEM-1/unlock`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({
          judgeName: "JudgeA",
          judgeId: "judge-a-id",
        }),
      },
    );
    expect(spoofedUnlockResponse.status).toBe(200);
    const afterSpoofedUnlock = (await spoofedUnlockResponse.json()) as {
      snapshot: { locks: { itemId: string; judgeId?: string }[] };
    };
    expect(afterSpoofedUnlock.snapshot.locks).toHaveLength(1);
    expect(afterSpoofedUnlock.snapshot.locks[0]?.judgeId).toBe("judge-a-id");

    const spoofedGradeResponse = await fetch(
      `${baseUrl}/api/rooms/http-spoof-room/items/ITEM-1/grades`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({
          judgeName: "JudgeB",
          judgeId: "judge-a-id",
          scores: { "criterion-1": 8 },
          comment: "Spoofed judgeId",
        }),
      },
    );
    expect(spoofedGradeResponse.status).toBe(200);
    const gradeJson = (await spoofedGradeResponse.json()) as {
      snapshot: { grades: { judgeId?: string; judgeName: string }[] };
    };
    expect(gradeJson.snapshot.grades).toHaveLength(1);
    expect(gradeJson.snapshot.grades[0]?.judgeId).toBe("judge-b-id");

    const hostAuthResponse = await fetch(
      `${baseUrl}/api/rooms/http-spoof-room/host-auth`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({ hostPasswordHash }),
      },
    );
    expect(hostAuthResponse.status).toBe(200);

    const hostForceUnlock = await fetch(
      `${baseUrl}/api/rooms/http-spoof-room/items/ITEM-1/unlock`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenB}`,
        },
        body: JSON.stringify({
          judgeName: "JudgeA",
          judgeId: "judge-a-id",
          forceHost: true,
        }),
      },
    );
    expect(hostForceUnlock.status).toBe(200);
    const afterHostUnlock = (await hostForceUnlock.json()) as {
      snapshot: { locks: { itemId: string }[] };
    };
    expect(afterHostUnlock.snapshot.locks).toHaveLength(0);

    await hostTransport.leaveRoom();
  });

  it("enforces Wave 2 criterionComments, allowNegativeScores, requireComment, and concurrent mode", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-wave2-"));
    tempDirs.push(dataDir);

    const server = new LocalServer({ port: 0, dataDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();

    const hostTransport = new HttpRoomTransport({ baseUrl });
    await hostTransport.createRoom({
      roomId: "http-wave2-room",
      title: "Wave 2 Room",
      hostName: "Host",
      password: "room-password",
      hostPassword: "host-password",
      rules: {
        ...createDefaultRoomRules(),
        allowNegativeScores: false,
        requireComment: true,
        itemLockMode: "single",
      },
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "ITEM-1",
          name: "Synthetic Item",
          email: "item1@example.test",
          tag: "Track A",
          externalUrl: "",
          fileReference: "",
          metadata: { School: "FPT" },
          media: null,
        },
      ],
      mediaEntries: [],
    });

    const judgeA = new HttpRoomTransport({ baseUrl });
    const judgeB = new HttpRoomTransport({ baseUrl });
    await judgeA.joinRoom({
      roomId: "http-wave2-room",
      judgeName: "JudgeA",
      judgeId: "judge-a-wave2",
      password: "room-password",
    });
    await judgeB.joinRoom({
      roomId: "http-wave2-room",
      judgeName: "JudgeB",
      judgeId: "judge-b-wave2",
      password: "room-password",
    });

    await expect(
      judgeA.submitGrade({
        itemId: "ITEM-1",
        judgeName: "JudgeA",
        judgeId: "judge-a-wave2",
        scores: { "criterion-1": -2 },
        comment: "Negative score test",
      }),
    ).rejects.toThrow(/at least 0/i);

    await expect(
      judgeA.submitGrade({
        itemId: "ITEM-1",
        judgeName: "JudgeA",
        judgeId: "judge-a-wave2",
        scores: { "criterion-1": 8 },
        comment: "   ",
        criterionComments: { "criterion-1": "   " },
      }),
    ).rejects.toThrow(/comment or criterion note is required/i);

    const savedSnapshot = await judgeA.submitGrade({
      itemId: "ITEM-1",
      judgeName: "JudgeA",
      judgeId: "judge-a-wave2",
      scores: { "criterion-1": 8 },
      comment: "",
      criterionComments: { "criterion-1": "  Strong structure  " },
    });
    expect(savedSnapshot.grades[0]?.criterionComments).toEqual({
      "criterion-1": "Strong structure",
    });

    const backup = await hostTransport.exportBackup();
    expect(backup.grades[0]?.criterionComments).toEqual({
      "criterion-1": "Strong structure",
    });

    const lockA = await judgeA.acquireLock("ITEM-1", "JudgeA", "judge-a-wave2");
    expect(lockA.acquired).toBe(true);

    const concurrentSnapshot = await hostTransport.updateRules({
      ...savedSnapshot.config.rules,
      itemLockMode: "concurrent",
    });
    expect(concurrentSnapshot.locks).toHaveLength(0);

    const concurrentLockB = await judgeB.acquireLock(
      "ITEM-1",
      "JudgeB",
      "judge-b-wave2",
    );
    expect(concurrentLockB.acquired).toBe(true);
    expect(concurrentLockB.snapshot?.locks).toHaveLength(0);

    await judgeA.leaveRoom();
    await judgeB.leaveRoom();
    await hostTransport.leaveRoom();
  });

  it("supports Wave 3 deleteItem cascade, concurrent orphan grade 404 prevention, text-only rubric updates, and 401 disconnect status", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-srv-w3-"));
    tempDirs.push(dataDir);

    const server = new LocalServer({ port: 0, dataDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();

    const hostTransport = new HttpRoomTransport({ baseUrl });
    const judgeTransport = new HttpRoomTransport({ baseUrl });
    const mediaBytes = new TextEncoder().encode("wave3-media-bytes");

    const created = await hostTransport.createRoom({
      roomId: "http-wave3-room",
      title: "HTTP Wave 3 Room",
      hostName: "HostAdmin",
      hostId: "host-w3",
      password: "room-password",
      hostPassword: "host-password",
      rules: {
        ...createDefaultRoomRules(),
        itemLockMode: "single",
      },
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "W3-1",
          name: "Alpha Submission",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "alpha.txt",
          metadata: {},
          media: null,
        },
        {
          id: "W3-2",
          name: "Beta Submission",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
      ],
      mediaEntries: [
        {
          itemId: "W3-1",
          fileName: "alpha.txt",
          mimeType: "text/plain",
          bytes: mediaBytes,
        },
      ],
    });

    await judgeTransport.joinRoom({
      roomId: "http-wave3-room",
      judgeName: "JudgeW3",
      judgeId: "judge-w3",
      password: "room-password",
    });
    expect(judgeTransport.getConnectionStatus()).toBe("connected");

    await judgeTransport.acquireLock("W3-1", "JudgeW3", "judge-w3");
    await expect(hostTransport.deleteItem("W3-1")).rejects.toThrow(
      /Lock grading/i,
    );

    await judgeTransport.submitGrade({
      itemId: "W3-1",
      judgeName: "JudgeW3",
      judgeId: "judge-w3",
      scores: { "criterion-1": 9 },
      comment: "Initial review",
    });

    await judgeTransport.acquireLock("W3-2", "JudgeW3", "judge-w3");
    const lockedSnapshot = await hostTransport.updateRules({
      ...created.config.rules,
      gradingLocked: true,
    });
    expect(lockedSnapshot.locks).toHaveLength(0);

    const afterDelete = await hostTransport.deleteItem("W3-1");
    expect(afterDelete.items.map((item) => item.id)).toEqual(["W3-2"]);
    expect(afterDelete.grades).toHaveLength(0);
    await expect(hostTransport.fetchMedia("W3-1")).rejects.toThrow(/404/);

    await hostTransport.updateRules({
      ...created.config.rules,
      gradingLocked: false,
      itemLockMode: "concurrent",
    });

    await expect(
      judgeTransport.submitGrade({
        itemId: "W3-1",
        judgeName: "JudgeW3",
        judgeId: "judge-w3",
        scores: { "criterion-1": 6 },
        comment: "Orphan grade attempt",
      }),
    ).rejects.toThrow(/not found/i);

    await judgeTransport.submitGrade({
      itemId: "W3-2",
      judgeName: "JudgeW3",
      judgeId: "judge-w3",
      scores: { "criterion-1": 5 },
      comment: "Before rescale",
    });

    const textEditedUnlocked = await hostTransport.updateRubric({
      ...created.config.rubric,
      criteria: created.config.rubric.criteria.map((criterion) => ({
        ...criterion,
        name: "Clarified Unlocked Name",
      })),
    });
    expect(textEditedUnlocked.config.rubric.criteria[0]?.name).toBe(
      "Clarified Unlocked Name",
    );

    await expect(
      hostTransport.updateRubric({
        ...created.config.rubric,
        criteria: created.config.rubric.criteria.map((criterion) => ({
          ...criterion,
          maxScore: 20,
        })),
      }),
    ).rejects.toThrow(/Lock grading/i);

    await expect(
      hostTransport.updateItems(
        [
          ...textEditedUnlocked.items,
          {
            id: "W3-NEW",
            name: "Blocked While Unlocked",
            email: "",
            tag: "",
            externalUrl: "",
            fileReference: "",
            metadata: {},
            media: null,
          },
        ],
        [],
      ),
    ).rejects.toThrow(/Lock grading/i);

    await hostTransport.updateRules({
      ...created.config.rules,
      gradingLocked: true,
      itemLockMode: "concurrent",
    });

    const updatedRubricSnapshot = await hostTransport.updateRubric(
      {
        ...created.config.rubric,
        criteria: created.config.rubric.criteria.map((criterion) => ({
          ...criterion,
          name: "Updated Criterion Name",
          notes: "Updated Criterion Notes",
          maxScore: 20,
        })),
      },
      "scale",
    );
    expect(updatedRubricSnapshot.config.rubric.criteria[0]?.name).toBe(
      "Updated Criterion Name",
    );
    expect(updatedRubricSnapshot.grades[0]?.scores["criterion-1"]).toBe(1);
    expect(updatedRubricSnapshot.grades[0]?.totalScore).toBe(1);

    await server.stop();
    const restartedServer = new LocalServer({ port: 0, dataDir });
    activeServers.push(restartedServer);
    const restarted = await restartedServer.start();

    const expiredClient = new HttpRoomTransport({ baseUrl: restarted.baseUrl });
    await expiredClient.joinRoom({
      roomId: "http-wave3-room",
      judgeName: "JudgeW3",
      judgeId: "judge-w3",
      password: "room-password",
    });
    expect(expiredClient.getConnectionStatus()).toBe("connected");

    await restartedServer.stop();
    const server3 = new LocalServer({ port: 0, dataDir });
    activeServers.push(server3);
    const restarted3 = await server3.start();
    const statuses: string[] = [];
    expiredClient.subscribeConnectionStatus((status) => {
      statuses.push(status);
    });
    const staleBase = (expiredClient as unknown as { baseUrl: string }).baseUrl;
    expect(staleBase).toBe(restarted.baseUrl);
    (expiredClient as unknown as { baseUrl: string }).baseUrl =
      restarted3.baseUrl;

    await expect(expiredClient.getSnapshot()).rejects.toThrow(
      /Invalid or expired room session/i,
    );
    expect(expiredClient.getConnectionStatus()).toBe("disconnected");
    expect(statuses).toContain("disconnected");

    await hostTransport.leaveRoom();
    await judgeTransport.leaveRoom();
    await expiredClient.leaveRoom();
  });

  it("persists sparse scores and forces average aggregation when allowBlankScores is enabled", async () => {
    const dataDir = mkdtempSync(
      path.join(os.tmpdir(), "grade-deck-blank-srv-"),
    );
    tempDirs.push(dataDir);

    const server = new LocalServer({ port: 0, dataDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();

    const hostTransport = new HttpRoomTransport({ baseUrl });
    await expect(
      hostTransport.createRoom({
        roomId: "http-blank-invalid",
        title: "Invalid Blank Room",
        hostName: "Host",
        password: "room-password",
        hostPassword: "host-password",
        rules: {
          ...createDefaultRoomRules(),
          allowBlankScores: true,
          aggregation: "sum",
        },
        rubric: createMultiCriteriaTestRubric(),
        items: [
          {
            id: "BLANK-1",
            name: "Sparse Submission",
            email: "",
            tag: "",
            externalUrl: "",
            fileReference: "",
            metadata: {},
            media: null,
          },
        ],
        mediaEntries: [],
      }),
    ).rejects.toThrow(/average/i);

    const created = await hostTransport.createRoom({
      roomId: "http-blank-room",
      title: "HTTP Blank Scores Room",
      hostName: "Host",
      password: "room-password",
      hostPassword: "host-password",
      rules: {
        ...createDefaultRoomRules(),
        allowBlankScores: true,
        aggregation: "average",
      },
      rubric: createMultiCriteriaTestRubric(),
      items: [
        {
          id: "BLANK-1",
          name: "Sparse Submission",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
      ],
      mediaEntries: [],
    });
    expect(created.config.rules.allowBlankScores).toBe(true);
    expect(created.config.rules.aggregation).toBe("average");

    const judgeTransport = new HttpRoomTransport({ baseUrl });
    await judgeTransport.joinRoom({
      roomId: "http-blank-room",
      judgeName: "JudgePartial",
      judgeId: "judge-partial-http",
      password: "room-password",
    });

    await expect(
      judgeTransport.submitGrade({
        itemId: "BLANK-1",
        judgeName: "JudgePartial",
        judgeId: "judge-partial-http",
        scores: {},
        comment: "",
      }),
    ).rejects.toThrow(/Score at least one criterion/i);

    const submitted = await judgeTransport.submitGrade({
      itemId: "BLANK-1",
      judgeName: "JudgePartial",
      judgeId: "judge-partial-http",
      scores: { "hack-problem": 18, "hack-tech": 0 },
      comment: "Scored two criteria",
    });
    expect(submitted.grades[0]?.scores).toEqual({
      "hack-problem": 18,
      "hack-tech": 0,
    });
    expect(submitted.grades[0]?.totalScore).toBe(18);

    await judgeTransport.leaveRoom();
    await hostTransport.leaveRoom();
  });

  it("supports host disqualify and restore, blocks grading disqualified items, and loads legacy SQLite rows cleanly", async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "grade-deck-dq-srv-"));
    tempDirs.push(dataDir);

    const server = new LocalServer({ port: 0, dataDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();

    const hostTransport = new HttpRoomTransport({ baseUrl });
    const judgeTransport = new HttpRoomTransport({ baseUrl });

    const created = await hostTransport.createRoom({
      roomId: "http-dq-room",
      title: "DQ Room",
      hostName: "HostAdmin",
      hostId: "host-dq",
      password: "room-password",
      hostPassword: "host-password",
      rules: createDefaultRoomRules(),
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "DQ-1",
          name: "Candidate One",
          email: "one@example.test",
          tag: "A",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
      ],
      mediaEntries: [],
    });

    await judgeTransport.joinRoom({
      roomId: "http-dq-room",
      judgeName: "JudgeDQ",
      judgeId: "judge-dq",
      password: "room-password",
    });

    await judgeTransport.submitGrade({
      itemId: "DQ-1",
      judgeName: "JudgeDQ",
      judgeId: "judge-dq",
      scores: { "criterion-1": 80 },
      comment: "Initial score",
    });

    await judgeTransport.acquireLock("DQ-1", "JudgeDQ", "judge-dq");

    await expect(
      hostTransport.setItemDisqualification("DQ-1", true, "   "),
    ).rejects.toThrow(/reason/i);

    const dqSnapshot = await hostTransport.setItemDisqualification(
      "DQ-1",
      true,
      "Absent",
    );
    expect(dqSnapshot.items[0]?.disqualified).toBe(true);
    expect(dqSnapshot.items[0]?.disqualifiedReason).toBe("Absent");
    expect(dqSnapshot.locks).toHaveLength(0);

    await expect(
      judgeTransport.acquireLock("DQ-1", "JudgeDQ", "judge-dq"),
    ).rejects.toThrow(/disqualified/i);

    await expect(
      judgeTransport.submitGrade({
        itemId: "DQ-1",
        judgeName: "JudgeDQ",
        judgeId: "judge-dq",
        scores: { "criterion-1": 70 },
        comment: "Blocked",
      }),
    ).rejects.toThrow(/disqualified/i);

    const firstCreatedItem = created.items[0];
    if (firstCreatedItem === undefined) {
      throw new Error("Expected created item.");
    }
    const editedSnapshot = await hostTransport.updateItems(
      [
        {
          ...firstCreatedItem,
          name: "Candidate One Edited",
        },
      ],
      [],
    );
    expect(editedSnapshot.items[0]?.name).toBe("Candidate One Edited");
    expect(editedSnapshot.items[0]?.disqualified).toBe(true);
    expect(editedSnapshot.items[0]?.disqualifiedReason).toBe("Absent");

    const restoredSnapshot = await hostTransport.setItemDisqualification(
      "DQ-1",
      false,
    );
    expect(restoredSnapshot.items[0]?.disqualified).toBeUndefined();
    expect(restoredSnapshot.items[0]?.disqualifiedReason).toBeUndefined();
    expect(restoredSnapshot.grades).toHaveLength(1);

    await judgeTransport.leaveRoom();
    await hostTransport.leaveRoom();
    await server.stop();

    const legacyDb = new DatabaseSync(path.join(dataDir, "rubric-grader.db"));
    const legacyPayload = JSON.stringify({
      id: "LEGACY-1",
      name: "Legacy Row",
      email: "legacy@example.test",
      tag: "Legacy",
      externalUrl: "",
      fileReference: "",
      metadata: {},
      media: null,
    });
    legacyDb
      .prepare(
        "INSERT INTO items (room_id, item_id, sort_order, payload_json) VALUES (?, ?, ?, ?)",
      )
      .run("http-dq-room", "LEGACY-1", 1, legacyPayload);
    legacyDb.close();

    const repo = new SqliteRoomRepository(dataDir);
    const loaded = repo.getSnapshot("http-dq-room");
    repo.close();
    expect(loaded).not.toBeNull();
    expect(loaded?.items.map((item) => item.id)).toEqual(["DQ-1", "LEGACY-1"]);
    expect(loaded?.items[1]?.disqualified).toBeUndefined();
  });

  it("enforces host, lock, and self guards when deleting judge grades and active locks", async () => {
    const dataDir = mkdtempSync(
      path.join(os.tmpdir(), "grade-deck-delete-judge-"),
    );
    tempDirs.push(dataDir);
    const server = new LocalServer({ port: 0, dataDir });
    activeServers.push(server);
    const { baseUrl } = await server.start();

    const hostTransport = new HttpRoomTransport({ baseUrl });
    const judgeATransport = new HttpRoomTransport({ baseUrl });
    const judgeBTransport = new HttpRoomTransport({ baseUrl });
    const rules = createDefaultRoomRules();

    await hostTransport.createRoom({
      roomId: "http-del-judge",
      title: "Delete Judge Room",
      hostName: "HostUser",
      hostId: "host-id-1",
      password: "room-password",
      hostPassword: "host-password",
      rules,
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "J-1",
          name: "Item One",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
        {
          id: "J-2",
          name: "Item Two",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
      ],
      mediaEntries: [],
    });

    await judgeATransport.joinRoom({
      roomId: "http-del-judge",
      judgeName: "JudgeA",
      judgeId: "judge-a-id",
      password: "room-password",
    });
    await judgeBTransport.joinRoom({
      roomId: "http-del-judge",
      judgeName: "JudgeB",
      judgeId: "judge-b-id",
      password: "room-password",
    });

    await judgeATransport.submitGrade({
      itemId: "J-1",
      judgeName: "JudgeA",
      judgeId: "judge-a-id",
      scores: { "criterion-1": 80 },
      comment: "A review",
    });
    await judgeATransport.acquireLock("J-2", "JudgeA", "judge-a-id");
    await judgeBTransport.submitGrade({
      itemId: "J-1",
      judgeName: "JudgeB",
      judgeId: "judge-b-id",
      scores: { "criterion-1": 90 },
      comment: "B review",
    });

    await expect(hostTransport.deleteJudge("judge-a-id")).rejects.toThrow(
      "Lock grading to delete judge data.",
    );

    await hostTransport.updateRules({ ...rules, gradingLocked: true });

    await expect(judgeBTransport.deleteJudge("judge-a-id")).rejects.toThrow();

    const afterDelete = await hostTransport.deleteJudge("judge-a-id");
    expect(afterDelete.grades).toHaveLength(1);
    expect(afterDelete.grades[0]?.judgeId).toBe("judge-b-id");
    expect(afterDelete.locks).toHaveLength(0);

    await hostTransport.updateRules({ ...rules, gradingLocked: false });
    await hostTransport.submitGrade({
      itemId: "J-1",
      judgeName: "Host",
      judgeId: "host-id-1",
      scores: { "criterion-1": 95 },
      comment: "Host review",
    });
    await hostTransport.acquireLock("J-2", "Host", "host-id-1");
    await hostTransport.updateRules({ ...rules, gradingLocked: true });

    const afterHostSelfDelete = await hostTransport.deleteJudge("host-id-1");
    expect(
      afterHostSelfDelete.grades.some((g) => g.judgeId === "host-id-1"),
    ).toBe(false);
    expect(afterHostSelfDelete.locks).toHaveLength(0);
    expect(afterHostSelfDelete.grades).toHaveLength(1);

    const judgeCTransport = new HttpRoomTransport({ baseUrl });
    await judgeCTransport.joinRoom({
      roomId: "http-del-judge",
      judgeName: "JudgeC",
      judgeId: "judge-c-id",
      password: "room-password",
    });
    await hostTransport.updateRules({ ...rules, gradingLocked: false });
    await judgeCTransport.acquireLock("J-2", "JudgeC", "judge-c-id");
    await hostTransport.updateRules({ ...rules, gradingLocked: true });

    const afterLockOnlyDelete = await hostTransport.deleteJudge("judge-c-id");
    expect(afterLockOnlyDelete.locks).toHaveLength(0);
    expect(afterLockOnlyDelete.grades).toHaveLength(1);

    await judgeCTransport.leaveRoom();
    await judgeATransport.leaveRoom();
    await judgeBTransport.leaveRoom();
    await hostTransport.leaveRoom();
  });
});
