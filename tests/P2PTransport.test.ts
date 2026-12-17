import { describe, expect, it, vi } from "vitest";
import { createDefaultRoomRules } from "../src/config/DefaultRules";
import {
  createMultiCriteriaTestRubric,
  createSimpleTestRubric,
} from "./helpers/TestRubrics";
import { IndexedDBStore } from "../src/repository/IndexedDBStore";
import {
  P2P_MEDIA_CHUNK_BYTES,
  type IP2PNetworkProvider,
  type IP2PRoomConnection,
  type P2PDataPayload,
  type P2PJoinOptions,
  type P2PJsonValue,
} from "../src/repository/P2PProtocol";
import { P2PRoomTransport } from "../src/repository/P2PRoomTransport";
import {
  decodeP2PNetworkConfig,
  encodeP2PNetworkConfig,
  buildShareableRoomUrl,
  parseAppHash,
  parseP2PNetworkConfigInput,
} from "../src/view/RouterHelper";

interface BusPeerRecord {
  peerId: string;
  receivers: Map<
    string,
    (data: P2PDataPayload, senderId: string, metadata?: P2PJsonValue) => void
  >;
  joinHandlers: ((peerId: string) => void)[];
  leaveHandlers: ((peerId: string) => void)[];
}

class InMemoryP2PNetworkProvider implements IP2PNetworkProvider {
  private readonly rooms = new Map<string, Map<string, BusPeerRecord>>();
  private peerCounter = 0;

  public connect(options: P2PJoinOptions): IP2PRoomConnection {
    this.peerCounter += 1;
    const selfId = `peer-${String(this.peerCounter)}`;
    const roomKey = `${options.roomId}:${options.password}`;
    let roomPeers = this.rooms.get(roomKey);
    if (roomPeers === undefined) {
      roomPeers = new Map<string, BusPeerRecord>();
      this.rooms.set(roomKey, roomPeers);
    }

    const record: BusPeerRecord = {
      peerId: selfId,
      receivers: new Map(),
      joinHandlers: [],
      leaveHandlers: [],
    };
    roomPeers.set(selfId, record);

    const existingPeerIds = Array.from(roomPeers.keys()).filter(
      (id) => id !== selfId,
    );

    queueMicrotask(() => {
      for (const otherId of existingPeerIds) {
        const other = roomPeers.get(otherId);
        if (other !== undefined) {
          for (const handler of other.joinHandlers) {
            handler(selfId);
          }
          for (const handler of record.joinHandlers) {
            handler(otherId);
          }
        }
      }
    });

    const activePeers = roomPeers;
    return {
      makeAction<T extends P2PDataPayload>(
        namespace: string,
      ): [
        (
          data: T,
          targetPeers?: string | string[] | null,
          metadata?: P2PJsonValue,
        ) => Promise<unknown[]>,
        (
          receiver: (data: T, peerId: string, metadata?: P2PJsonValue) => void,
        ) => void,
      ] {
        const send = (
          data: T,
          targetPeers?: string | string[] | null,
          metadata?: P2PJsonValue,
        ): Promise<unknown[]> => {
          const targets = resolveTargetPeerIds(
            activePeers,
            selfId,
            targetPeers,
          );
          queueMicrotask(() => {
            for (const targetId of targets) {
              const target = activePeers.get(targetId);
              const receiver = target?.receivers.get(namespace);
              if (receiver !== undefined) {
                const payloadCopy =
                  data instanceof Uint8Array
                    ? data.slice()
                    : (structuredClone(data) as P2PDataPayload);
                receiver(payloadCopy, selfId, metadata);
              }
            }
          });
          return Promise.resolve([]);
        };

        const listen = (
          receiver: (data: T, peerId: string, metadata?: P2PJsonValue) => void,
        ): void => {
          record.receivers.set(
            namespace,
            receiver as (
              data: P2PDataPayload,
              senderId: string,
              metadata?: P2PJsonValue,
            ) => void,
          );
        };

        return [send, listen];
      },
      onPeerJoin(listener): void {
        record.joinHandlers.push(listener);
      },
      onPeerLeave(listener): void {
        record.leaveHandlers.push(listener);
      },
      getPeers(): Record<string, unknown> {
        const result: Record<string, unknown> = {};
        for (const id of activePeers.keys()) {
          if (id !== selfId) {
            result[id] = {};
          }
        }
        return result;
      },
      leave(): Promise<void> {
        activePeers.delete(selfId);
        for (const other of activePeers.values()) {
          for (const handler of other.leaveHandlers) {
            handler(selfId);
          }
        }
        return Promise.resolve();
      },
    };
  }
}

function resolveTargetPeerIds(
  peers: Map<string, BusPeerRecord>,
  selfId: string,
  targetPeers?: string | string[] | null,
): string[] {
  if (typeof targetPeers === "string") {
    return [targetPeers];
  }
  if (Array.isArray(targetPeers)) {
    return targetPeers;
  }
  return Array.from(peers.keys()).filter((id) => id !== selfId);
}

describe("P2PRoomTransport", () => {
  it("round-trips validated relay and ICE config through share links and pasted input", () => {
    const config = {
      p2pRelays: ["wss://relay.example.test"],
      iceServers: [{ urls: "stun:stun.example.test:3478" }],
    };
    const encoded = encodeP2PNetworkConfig(config);
    expect(decodeP2PNetworkConfig(encoded)).toEqual(config);
    expect(parseAppHash(`#/room/test-room?cfg=${encoded}`)).toEqual({
      name: "room",
      roomId: "test-room",
      section: "dashboard",
      rawQuery: `cfg=${encoded}`,
      networkConfig: config,
    });
    expect(
      parseP2PNetworkConfigInput(
        `https://grader.example/#/room/test-room?cfg=${encoded}`,
      ),
    ).toEqual(config);
    expect(parseP2PNetworkConfigInput(JSON.stringify(config))).toEqual(config);
    expect(
      parseP2PNetworkConfigInput("https://grader.example/#/room/test-room"),
    ).not.toBeNull();
    expect(decodeP2PNetworkConfig("not-valid")).toBeNull();
  });

  it("keeps default share links short and encodes custom network settings", () => {
    vi.stubGlobal("window", {
      location: { origin: "https://grader.example", pathname: "/app" },
    });
    try {
      const defaults = createDefaultRoomRules();
      expect(buildShareableRoomUrl("room-1", defaults)).toBe(
        "https://grader.example/app#/room/room-1",
      );
      expect(
        buildShareableRoomUrl("room-1", { ...defaults, p2pRelays: [] }),
      ).toBe("https://grader.example/app#/room/room-1");
      const customRules = {
        ...defaults,
        p2pRelays: ["wss://custom-relay.example.test"],
      };
      expect(buildShareableRoomUrl("room-1", customRules)).toContain("?cfg=");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("authenticates via SHA-256, streams 64 KB chunked media with cache, and handles locks, late submissions, and host restore", async () => {
    const provider = new InMemoryP2PNetworkProvider();
    const hostStore = new IndexedDBStore(null);
    let currentTime = 10000;

    const hostTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: hostStore,
      nowProvider: (): number => currentTime,
    });

    const largeBytes = new Uint8Array(P2P_MEDIA_CHUNK_BYTES * 3 + 512);
    largeBytes.set(new TextEncoder().encode("%PDF-1.7\n"));
    for (let index = 16; index < largeBytes.length; index += 1) {
      largeBytes[index] = index % 251;
    }

    const rules = {
      ...createDefaultRoomRules(),
      judgesPerItem: 1,
      lockTimeoutSeconds: 30,
    };

    await hostTransport.createRoom({
      roomId: "p2p-room-1",
      title: "P2P Synthetic Room",
      hostName: "HostUser",
      password: "secret-password",
      hostPassword: "host-secret-password",
      rules,
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "SUB-1",
          name: "Synthetic Candidate",
          email: "sub1@example.test",
          tag: "Group 1",
          externalUrl: "",
          fileReference: "SUB-1.pdf",
          metadata: {},
          media: {
            fileName: "SUB-1.pdf",
            mimeType: "application/pdf",
            byteLength: largeBytes.byteLength,
            kind: "pdf",
          },
        },
      ],
      mediaEntries: [
        {
          itemId: "SUB-1",
          fileName: "SUB-1.pdf",
          mimeType: "application/pdf",
          bytes: largeBytes,
        },
      ],
    });

    const wrongPassPeer = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
      requestTimeoutMs: 500,
    });
    await expect(
      wrongPassPeer.joinRoom({
        roomId: "p2p-room-1",
        judgeName: "Intruder",
        password: "wrong-password",
      }),
    ).rejects.toThrow();

    const judgeOne = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });
    const joinedSnapshot = await judgeOne.joinRoom({
      roomId: "p2p-room-1",
      judgeName: "JudgeOne",
      judgeId: "judge-one-id",
      password: "secret-password",
    });
    expect(joinedSnapshot.items).toHaveLength(1);

    const progressUpdates: number[] = [];
    const mediaResult = await judgeOne.fetchMedia("SUB-1", (received) => {
      progressUpdates.push(received);
    });
    expect(mediaResult.bytes.byteLength).toBe(largeBytes.byteLength);
    expect(progressUpdates.length).toBeGreaterThanOrEqual(4);
    expect(progressUpdates.at(-1)).toBe(largeBytes.byteLength);

    const cachedUpdates: number[] = [];
    const cachedResult = await judgeOne.fetchMedia("SUB-1", (received) => {
      cachedUpdates.push(received);
    });
    expect(cachedResult.bytes.byteLength).toBe(largeBytes.byteLength);
    expect(cachedUpdates).toEqual([largeBytes.byteLength]);

    const lockOne = await judgeOne.acquireLock("SUB-1", "JudgeOne");
    expect(lockOne.acquired).toBe(true);

    const judgeTwo = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });
    await judgeTwo.joinRoom({
      roomId: "p2p-room-1",
      judgeName: "JudgeTwo",
      judgeId: "judge-two-id",
      password: "secret-password",
    });

    const sameNameJudgeOne = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });
    const sameNameJudgeTwo = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });
    await sameNameJudgeOne.joinRoom({
      roomId: "p2p-room-1",
      judgeName: "Minh",
      judgeId: "judge-minh-a4f2",
      password: "secret-password",
    });
    await sameNameJudgeTwo.joinRoom({
      roomId: "p2p-room-1",
      judgeName: "Minh",
      judgeId: "judge-minh-b7c9",
      password: "secret-password",
    });
    await sameNameJudgeOne.submitGrade({
      itemId: "SUB-1",
      judgeName: "Minh",
      judgeId: "judge-minh-a4f2",
      scores: { "criterion-1": 60 },
      comment: "First same-name review",
    });
    const sameNameResult = await sameNameJudgeTwo.submitGrade({
      itemId: "SUB-1",
      judgeName: "Minh",
      judgeId: "judge-minh-b7c9",
      scores: { "criterion-1": 65 },
      comment: "Second same-name review",
    });
    const sameNameGrades = sameNameResult.grades.filter(
      (grade) => grade.judgeName === "Minh",
    );
    expect(sameNameGrades).toHaveLength(2);
    expect(new Set(sameNameGrades.map((grade) => grade.id)).size).toBe(2);
    expect(
      (await judgeOne.getSnapshot()).grades.some(
        (grade) => grade.judgeId === "judge-minh-b7c9",
      ),
    ).toBe(true);

    const conflictLock = await judgeTwo.acquireLock("SUB-1", "JudgeTwo");
    expect(conflictLock.acquired).toBe(false);
    expect(conflictLock.holder).toBe("JudgeOne");

    currentTime += 35000;
    const takeoverLock = await judgeTwo.acquireLock("SUB-1", "JudgeTwo");
    expect(takeoverLock.acquired).toBe(true);

    await judgeTwo.submitGrade({
      itemId: "SUB-1",
      judgeName: "JudgeTwo",
      scores: { "criterion-1": 80 },
      comment: "Completed within timeout",
    });

    const lateSubmitted = await judgeOne.submitGrade({
      itemId: "SUB-1",
      judgeName: "JudgeOne",
      scores: { "criterion-1": 75 },
      comment: "Late offline submission",
    });
    expect(lateSubmitted.grades).toHaveLength(4);

    const upserted = await judgeOne.submitGrade({
      itemId: "SUB-1",
      judgeName: "JudgeOne",
      scores: { "criterion-1": 82 },
      comment: "Updated idempotent retry",
    });
    expect(upserted.grades).toHaveLength(4);
    expect(
      upserted.grades.find((grade) => grade.judgeName === "JudgeOne")
        ?.totalScore,
    ).toBe(82);

    await hostTransport.deleteGrade("SUB-1", "SUB-1:judge-one-id");
    const afterDelete = await hostTransport.getSnapshot();
    expect(afterDelete.grades).toHaveLength(3);

    await expect(
      judgeTwo.authenticateHost("host-secret-password"),
    ).rejects.toThrow("Host elevation is only supported in Server mode.");
    await expect(
      judgeTwo.updateRules({ ...rules, passCutoff: 77 }),
    ).rejects.toThrow();

    const hostUpdated = await hostTransport.updateRules({
      ...rules,
      passCutoff: 77,
    });
    expect(hostUpdated.config.rules.passCutoff).toBe(77);
    expect(hostUpdated.onlineJudges?.length).toBeGreaterThanOrEqual(2);

    await judgeOne.acquireLock("SUB-1", "JudgeOne");
    const unlockedAll = await hostTransport.releaseAllLocks();
    expect(unlockedAll.locks).toHaveLength(0);

    await hostTransport.updateRules({
      ...rules,
      passCutoff: 77,
      gradingLocked: true,
    });
    await expect(judgeTwo.acquireLock("SUB-1", "JudgeTwo")).rejects.toThrow(
      "Grading is locked by the host.",
    );

    await hostTransport.leaveRoom();
    const restored = await hostTransport.restoreHostRoom(
      "p2p-room-1",
      "host-secret-password",
    );
    expect(restored.config.roomId).toBe("p2p-room-1");
    expect(restored.grades).toHaveLength(3);

    await judgeOne.leaveRoom();
    await judgeTwo.leaveRoom();
    await sameNameJudgeOne.leaveRoom();
    await sameNameJudgeTwo.leaveRoom();
    await hostTransport.leaveRoom();

    await expect(
      hostTransport.deleteStoredRoom("p2p-room-1"),
    ).rejects.toThrow();
    await expect(
      hostTransport.deleteStoredRoom("p2p-room-1", "wrong-host-password"),
    ).rejects.toThrow();
    await hostTransport.deleteStoredRoom("p2p-room-1", "host-secret-password");
    expect(await hostTransport.listStoredRooms()).toHaveLength(0);
    await expect(
      hostTransport.restoreHostRoom("p2p-room-1", "host-secret-password"),
    ).rejects.toThrow();
  });

  it("registers hostId in presence and rejects spoofed peer judgeId on host actions", async () => {
    const provider = new InMemoryP2PNetworkProvider();
    const hostStore = new IndexedDBStore(null);
    const hostTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: hostStore,
    });

    const created = await hostTransport.createRoom({
      roomId: "p2p-spoof-room",
      title: "P2P Spoof Protection",
      hostName: "HostDisplay",
      hostId: "host-uuid-999",
      password: "room-password",
      hostPassword: "host-password",
      rules: createDefaultRoomRules(),
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "SUB-1",
          name: "Synthetic Candidate",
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

    expect(created.onlineJudges?.[0]?.judgeId).toBe("host-uuid-999");

    const peerTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });
    await peerTransport.joinRoom({
      roomId: "p2p-spoof-room",
      judgeName: "PeerJudge",
      judgeId: "peer-uuid-111",
      password: "room-password",
    });

    await expect(
      peerTransport.acquireLock("SUB-1", "PeerJudge", "spoofed-uuid-222"),
    ).rejects.toThrow("Judge identity does not match authenticated peer.");
    await expect(
      peerTransport.heartbeatLock("SUB-1", "PeerJudge", "spoofed-uuid-222"),
    ).rejects.toThrow("Judge identity does not match authenticated peer.");
    await expect(
      peerTransport.releaseLock(
        "SUB-1",
        "PeerJudge",
        false,
        "spoofed-uuid-222",
      ),
    ).rejects.toThrow("Judge identity does not match authenticated peer.");
    await expect(
      peerTransport.submitGrade({
        itemId: "SUB-1",
        judgeName: "PeerJudge",
        judgeId: "spoofed-uuid-222",
        scores: { "criterion-1": 8 },
        comment: "Spoofed",
      }),
    ).rejects.toThrow("Judge identity does not match authenticated peer.");

    await peerTransport.leaveRoom();
    await hostTransport.leaveRoom();

    const restored = await hostTransport.restoreHostRoom(
      "p2p-spoof-room",
      "host-password",
      "host-uuid-999",
    );
    expect(restored.onlineJudges?.[0]?.judgeId).toBe("host-uuid-999");

    await hostTransport.leaveRoom();
  });

  it("enforces Wave 2 criterionComments, allowNegativeScores, requireComment, and concurrent mode over P2P", async () => {
    const provider = new InMemoryP2PNetworkProvider();
    const hostTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });

    await hostTransport.createRoom({
      roomId: "p2p-wave2-room",
      title: "P2P Wave 2 Room",
      hostName: "Host",
      hostId: "host-wave2-id",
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
          id: "SUB-1",
          name: "Candidate One",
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

    const peerTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });
    await peerTransport.joinRoom({
      roomId: "p2p-wave2-room",
      judgeName: "PeerJudge",
      judgeId: "peer-wave2-id",
      password: "room-password",
    });

    await expect(
      peerTransport.submitGrade({
        itemId: "SUB-1",
        judgeName: "PeerJudge",
        judgeId: "peer-wave2-id",
        scores: { "criterion-1": -1 },
        comment: "Negative",
      }),
    ).rejects.toThrow(/at least 0/i);

    await expect(
      peerTransport.submitGrade({
        itemId: "SUB-1",
        judgeName: "PeerJudge",
        judgeId: "peer-wave2-id",
        scores: { "criterion-1": 8 },
        comment: "",
      }),
    ).rejects.toThrow(/comment or criterion note is required/i);

    const submitted = await peerTransport.submitGrade({
      itemId: "SUB-1",
      judgeName: "PeerJudge",
      judgeId: "peer-wave2-id",
      scores: { "criterion-1": 9 },
      comment: "",
      criterionComments: { "criterion-1": "  Great clarity  " },
    });
    expect(submitted.grades[0]?.criterionComments).toEqual({
      "criterion-1": "Great clarity",
    });

    await peerTransport.acquireLock("SUB-1", "PeerJudge", "peer-wave2-id");
    const updatedRulesSnapshot = await hostTransport.updateRules({
      ...submitted.config.rules,
      itemLockMode: "concurrent",
    });
    expect(updatedRulesSnapshot.locks).toHaveLength(0);

    const concurrentLock = await peerTransport.acquireLock(
      "SUB-1",
      "PeerJudge",
      "peer-wave2-id",
    );
    expect(concurrentLock.acquired).toBe(true);
    expect(concurrentLock.snapshot?.locks).toHaveLength(0);

    await peerTransport.leaveRoom();
    await hostTransport.leaveRoom();
  });

  it("supports Wave 3 deleteItem, orphan grade prevention, text-only rubric updates, and host disconnect status", async () => {
    const provider = new InMemoryP2PNetworkProvider();
    const hostStore = new IndexedDBStore(null);
    const hostTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: hostStore,
    });
    const peerTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });

    const statuses: string[] = [];
    const unsubscribeStatus = peerTransport.subscribeConnectionStatus(
      (status) => {
        statuses.push(status);
      },
    );

    const mediaBytes = new TextEncoder().encode("synthetic-media");
    const created = await hostTransport.createRoom({
      roomId: "p2p-wave3-room",
      title: "P2P Wave 3 Room",
      hostName: "Host",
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
          id: "DEL-1",
          name: "First Item",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "first.txt",
          metadata: {},
          media: {
            fileName: "first.txt",
            mimeType: "text/plain",
            byteLength: mediaBytes.byteLength,
            kind: "binary",
          },
        },
        {
          id: "DEL-2",
          name: "Second Item",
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
          itemId: "DEL-1",
          fileName: "first.txt",
          mimeType: "text/plain",
          bytes: mediaBytes,
        },
      ],
    });

    await peerTransport.joinRoom({
      roomId: "p2p-wave3-room",
      judgeName: "JudgeOne",
      judgeId: "judge-w3",
      password: "room-password",
    });
    expect(peerTransport.getConnectionStatus()).toBe("connected");
    expect(statuses).toContain("connected");

    await peerTransport.acquireLock("DEL-1", "JudgeOne", "judge-w3");
    await expect(hostTransport.deleteItem("DEL-1")).rejects.toThrow(
      /Lock grading/i,
    );

    await peerTransport.submitGrade({
      itemId: "DEL-1",
      judgeName: "JudgeOne",
      judgeId: "judge-w3",
      scores: { "criterion-1": 8 },
      comment: "Reviewed before deletion",
    });

    await peerTransport.acquireLock("DEL-2", "JudgeOne", "judge-w3");
    const lockedSnapshot = await hostTransport.updateRules({
      ...created.config.rules,
      gradingLocked: true,
    });
    expect(lockedSnapshot.locks).toHaveLength(0);

    const afterDelete = await hostTransport.deleteItem("DEL-1");
    expect(afterDelete.items.map((item) => item.id)).toEqual(["DEL-2"]);
    expect(afterDelete.grades).toHaveLength(0);
    expect(
      await hostStore.loadMediaEntry("p2p-wave3-room", "DEL-1"),
    ).toBeNull();

    await hostTransport.updateRules({
      ...created.config.rules,
      gradingLocked: false,
      itemLockMode: "concurrent",
    });

    await expect(
      peerTransport.submitGrade({
        itemId: "DEL-1",
        judgeName: "JudgeOne",
        judgeId: "judge-w3",
        scores: { "criterion-1": 7 },
        comment: "Orphan attempt",
      }),
    ).rejects.toThrow(/not found/i);

    await peerTransport.submitGrade({
      itemId: "DEL-2",
      judgeName: "JudgeOne",
      judgeId: "judge-w3",
      scores: { "criterion-1": 5 },
      comment: "Before rescale",
    });

    await hostTransport.updateRules({
      ...created.config.rules,
      gradingLocked: true,
      itemLockMode: "concurrent",
    });

    await expect(
      hostTransport.updateRubric({
        ...created.config.rubric,
        criteria: [],
      }),
    ).rejects.toThrow(/too_small|>=1/i);

    const updatedRubricSnapshot = await hostTransport.updateRubric(
      {
        ...created.config.rubric,
        criteria: created.config.rubric.criteria.map((criterion) => ({
          ...criterion,
          name: "Clarified Criterion",
          notes: "Updated note",
          maxScore: 20,
        })),
      },
      "scale",
    );
    expect(updatedRubricSnapshot.config.rubric.criteria[0]?.name).toBe(
      "Clarified Criterion",
    );
    expect(updatedRubricSnapshot.grades[0]?.scores["criterion-1"]).toBe(1);

    await new Promise((resolve) => setTimeout(resolve, 20));
    const peerSnapshot = await peerTransport.getSnapshot();
    expect(peerSnapshot.items.map((item) => item.id)).toEqual(["DEL-2"]);
    expect(peerSnapshot.config.rubric.criteria[0]?.name).toBe(
      "Clarified Criterion",
    );
    expect(peerSnapshot.grades[0]?.scores["criterion-1"]).toBe(1);

    await hostTransport.leaveRoom();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(peerTransport.getConnectionStatus()).toBe("disconnected");
    expect(statuses[statuses.length - 1]).toBe("disconnected");

    unsubscribeStatus();
    await peerTransport.leaveRoom();
  });

  it("persists sparse scores and forces average aggregation when allowBlankScores is enabled over P2P", async () => {
    const provider = new InMemoryP2PNetworkProvider();
    const hostTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });

    const created = await hostTransport.createRoom({
      roomId: "p2p-blank-room",
      title: "P2P Blank Scores Room",
      hostName: "Host",
      hostId: "host-blank-id",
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
          id: "P2P-BLANK-1",
          name: "Sparse Candidate",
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

    const peerTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });
    await peerTransport.joinRoom({
      roomId: "p2p-blank-room",
      judgeName: "PeerPartial",
      judgeId: "peer-partial-id",
      password: "room-password",
    });

    await expect(
      peerTransport.submitGrade({
        itemId: "P2P-BLANK-1",
        judgeName: "PeerPartial",
        judgeId: "peer-partial-id",
        scores: {},
        comment: "",
      }),
    ).rejects.toThrow(/Score at least one criterion/i);

    const submitted = await peerTransport.submitGrade({
      itemId: "P2P-BLANK-1",
      judgeName: "PeerPartial",
      judgeId: "peer-partial-id",
      scores: { "hack-problem": 20, "hack-pitch": 0 },
      comment: "Partial P2P review",
    });
    expect(submitted.grades[0]?.scores).toEqual({
      "hack-problem": 20,
      "hack-pitch": 0,
    });
    expect(submitted.grades[0]?.totalScore).toBe(20);

    await peerTransport.leaveRoom();
    await hostTransport.leaveRoom();
  });

  it("supports host disqualify and restore over P2P while blocking peer grading and preserving grades", async () => {
    const provider = new InMemoryP2PNetworkProvider();
    const hostTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
      requestTimeoutMs: 2000,
    });
    const peerTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
      requestTimeoutMs: 2000,
    });

    await hostTransport.createRoom({
      roomId: "p2p-dq-room",
      title: "P2P DQ Room",
      hostName: "HostDQ",
      hostId: "host-dq",
      password: "room-password",
      hostPassword: "host-password",
      rules: createDefaultRoomRules(),
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "P2P-DQ-1",
          name: "Candidate P2P",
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

    await peerTransport.joinRoom({
      roomId: "p2p-dq-room",
      judgeName: "PeerDQ",
      judgeId: "peer-dq",
      password: "room-password",
    });

    await peerTransport.submitGrade({
      itemId: "P2P-DQ-1",
      judgeName: "PeerDQ",
      judgeId: "peer-dq",
      scores: { "criterion-1": 85 },
      comment: "Good work",
    });

    await peerTransport.acquireLock("P2P-DQ-1", "PeerDQ", "peer-dq");
    const dqSnapshot = await hostTransport.setItemDisqualification(
      "P2P-DQ-1",
      true,
      "Violation",
    );
    expect(dqSnapshot.items[0]?.disqualified).toBe(true);
    expect(dqSnapshot.locks).toHaveLength(0);

    await new Promise((resolve) => setTimeout(resolve, 20));
    const peerAfterDq = await peerTransport.getSnapshot();
    expect(peerAfterDq.items[0]?.disqualified).toBe(true);
    expect(peerAfterDq.items[0]?.disqualifiedReason).toBe("Violation");

    await expect(
      peerTransport.submitGrade({
        itemId: "P2P-DQ-1",
        judgeName: "PeerDQ",
        judgeId: "peer-dq",
        scores: { "criterion-1": 50 },
        comment: "Blocked",
      }),
    ).rejects.toThrow(/disqualified/i);

    const restored = await hostTransport.setItemDisqualification(
      "P2P-DQ-1",
      false,
    );
    expect(restored.items[0]?.disqualified).toBeUndefined();
    expect(restored.grades).toHaveLength(1);

    await peerTransport.leaveRoom();
    await hostTransport.leaveRoom();
  });

  it("rejects peer acquireLock and heartbeatLock cleanly when item is disqualified", async () => {
    const provider = new InMemoryP2PNetworkProvider();
    const hostTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
      requestTimeoutMs: 2000,
    });
    const peerTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
      requestTimeoutMs: 2000,
    });

    await hostTransport.createRoom({
      roomId: "p2p-dq-lock-room",
      title: "P2P DQ Lock Room",
      hostName: "HostLockDQ",
      hostId: "host-lock-dq",
      password: "room-password",
      hostPassword: "host-password",
      rules: createDefaultRoomRules(),
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "P2P-DQ-LOCK-1",
          name: "Disqualified Lock Item",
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

    await peerTransport.joinRoom({
      roomId: "p2p-dq-lock-room",
      judgeName: "PeerLockDQ",
      judgeId: "peer-lock-dq",
      password: "room-password",
    });

    await hostTransport.setItemDisqualification(
      "P2P-DQ-LOCK-1",
      true,
      "Rule breach",
    );

    await expect(
      peerTransport.acquireLock("P2P-DQ-LOCK-1", "PeerLockDQ", "peer-lock-dq"),
    ).rejects.toThrow("This submission has been disqualified.");

    await expect(
      peerTransport.heartbeatLock(
        "P2P-DQ-LOCK-1",
        "PeerLockDQ",
        "peer-lock-dq",
      ),
    ).rejects.toThrow("This submission has been disqualified.");

    await peerTransport.leaveRoom();
    await hostTransport.leaveRoom();
  });

  it("deletes a judge's grades and active locks in P2P mode with lock and self guards", async () => {
    const provider = new InMemoryP2PNetworkProvider();
    const hostTransport = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });
    const peerA = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });
    const peerB = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });
    const rules = createDefaultRoomRules();

    await hostTransport.createRoom({
      roomId: "p2p-del-judge",
      title: "P2P Delete Judge",
      hostName: "HostPeer",
      hostId: "p2p-host-id",
      password: "room-password",
      hostPassword: "host-password",
      rules,
      rubric: createSimpleTestRubric(),
      items: [
        {
          id: "PJ-1",
          name: "First Item",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
        {
          id: "PJ-2",
          name: "Second Item",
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

    await peerA.joinRoom({
      roomId: "p2p-del-judge",
      judgeName: "PeerA",
      judgeId: "peer-a-id",
      password: "room-password",
    });
    await peerB.joinRoom({
      roomId: "p2p-del-judge",
      judgeName: "PeerB",
      judgeId: "peer-b-id",
      password: "room-password",
    });

    await peerA.submitGrade({
      itemId: "PJ-1",
      judgeName: "PeerA",
      judgeId: "peer-a-id",
      scores: { "criterion-1": 70 },
      comment: "PeerA grade",
    });
    await peerA.acquireLock("PJ-2", "PeerA", "peer-a-id");
    await peerB.submitGrade({
      itemId: "PJ-1",
      judgeName: "PeerB",
      judgeId: "peer-b-id",
      scores: { "criterion-1": 85 },
      comment: "PeerB grade",
    });

    await expect(hostTransport.deleteJudge("peer-a-id")).rejects.toThrow(
      "Lock grading to delete judge data.",
    );

    await hostTransport.updateRules({ ...rules, gradingLocked: true });

    await expect(peerB.deleteJudge("peer-a-id")).rejects.toThrow();

    const hostSnap = await hostTransport.deleteJudge("peer-a-id");
    expect(hostSnap.grades).toHaveLength(1);
    expect(hostSnap.grades[0]?.judgeId).toBe("peer-b-id");
    expect(hostSnap.locks).toHaveLength(0);

    await hostTransport.updateRules({ ...rules, gradingLocked: false });
    await hostTransport.submitGrade({
      itemId: "PJ-1",
      judgeName: "Host",
      judgeId: "p2p-host-id",
      scores: { "criterion-1": 92 },
      comment: "Host review",
    });
    await hostTransport.acquireLock("PJ-2", "Host", "p2p-host-id");
    await hostTransport.updateRules({ ...rules, gradingLocked: true });

    const afterHostSelfDelete = await hostTransport.deleteJudge("p2p-host-id");
    expect(
      afterHostSelfDelete.grades.some((g) => g.judgeId === "p2p-host-id"),
    ).toBe(false);
    expect(afterHostSelfDelete.locks).toHaveLength(0);
    expect(afterHostSelfDelete.grades).toHaveLength(1);

    const peerBSnap = await peerB.getSnapshot();
    expect(peerBSnap.grades).toHaveLength(1);
    expect(peerBSnap.grades[0]?.judgeId).toBe("peer-b-id");
    expect(peerBSnap.locks).toHaveLength(0);

    const peerC = new P2PRoomTransport({
      networkProvider: provider,
      store: new IndexedDBStore(null),
    });
    await peerC.joinRoom({
      roomId: "p2p-del-judge",
      judgeName: "PeerC",
      judgeId: "peer-c-id",
      password: "room-password",
    });
    await hostTransport.updateRules({ ...rules, gradingLocked: false });
    await peerC.acquireLock("PJ-2", "PeerC", "peer-c-id");
    await hostTransport.updateRules({ ...rules, gradingLocked: true });

    const afterLockOnlyDelete = await hostTransport.deleteJudge("peer-c-id");
    expect(afterLockOnlyDelete.locks).toHaveLength(0);
    expect(afterLockOnlyDelete.grades).toHaveLength(1);
    const peerBAfterLockDelete = await peerB.getSnapshot();
    expect(peerBAfterLockDelete.locks).toHaveLength(0);

    await peerC.leaveRoom();
    await peerA.leaveRoom();
    await peerB.leaveRoom();
    await hostTransport.leaveRoom();
  });
});
