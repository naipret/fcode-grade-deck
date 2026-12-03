import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LocalServer } from "../server/LocalServer";
import { createDefaultRoomRules } from "../src/config/DefaultRules";
import { cloneRubricPreset } from "../src/config/RubricPresets";
import { HttpRoomTransport } from "../src/repository/HttpRoomTransport";
import { probeLocalServerHealth } from "../src/repository/TransportFactory";
import { hashRoomPassword } from "../src/util/CryptoHelper";

const tempDirs: string[] = [];
const activeServers: LocalServer[] = [];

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
    const dataDir = mkdtempSync(path.join(os.tmpdir(), "fcode-rubric-srv-"));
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
      rules,
      rubric: cloneRubricPreset("blank-custom"),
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

    const judgeTransport = new HttpRoomTransport({ baseUrl });
    await expect(
      judgeTransport.joinRoom({
        roomId: "http-room-1",
        judgeName: "JudgeAlpha",
        password: "bad-password",
      }),
    ).rejects.toThrow();

    await judgeTransport.joinRoom({
      roomId: "http-room-1",
      judgeName: "JudgeAlpha",
      password: "server-password",
    });

    const passwordHash = await hashRoomPassword(
      "http-room-1",
      "server-password",
    );
    const rangeResponse = await fetch(
      `${baseUrl}/api/rooms/http-room-1/items/CAND-01/media`,
      {
        headers: {
          "X-Room-Password-Hash": passwordHash,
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
      `${baseUrl}/api/rooms/http-room-1/events?auth=${encodeURIComponent(passwordHash)}`,
      { signal: sseController.signal },
    );
    expect(sseResponse.status).toBe(200);
    const sseReader = sseResponse.body?.getReader();
    expect(sseReader).toBeDefined();
    if (sseReader !== undefined) {
      const firstChunk = await sseReader.read();
      const firstText = new TextDecoder().decode(firstChunk.value);
      expect(firstText).toContain("event: snapshot");
    }
    sseController.abort();

    const lockA = await judgeTransport.acquireLock("CAND-01", "JudgeAlpha");
    expect(lockA.acquired).toBe(true);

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
          passwordHash,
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

    const afterDelete = await hostTransport.deleteGrade(
      "CAND-01",
      "CAND-01:judgealpha",
    );
    expect(afterDelete.grades).toHaveLength(1);

    const backup = await hostTransport.exportBackup();
    expect(backup.config.roomId).toBe("http-room-1");
    expect(backup.grades).toHaveLength(1);

    const fetchedMedia = await judgeTransport.fetchMedia("CAND-01");
    expect(fetchedMedia.bytes.byteLength).toBe(mediaPayload.byteLength);

    await hostTransport.deleteStoredRoom("http-room-1");
    const roomsAfterDelete = await judgeTransport.listStoredRooms();
    expect(roomsAfterDelete).toHaveLength(0);

    await hostTransport.leaveRoom();
    await judgeTransport.leaveRoom();
    await judgeBeta.leaveRoom();
  });
});
