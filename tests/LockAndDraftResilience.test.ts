import { describe, expect, it, vi } from "vitest";
import { createDefaultRoomRules } from "../src/config/DefaultRules";
import { createSimpleTestRubric } from "./helpers/TestRubrics";
import {
  acquireItemLock,
  heartbeatItemLock,
  pruneExpiredLocks,
  releaseItemLock,
  selectNextRandomItem,
} from "../src/controller/LockManager";
import { RoomController } from "../src/controller/RoomController";
import type {
  GradeRecord,
  RoomSnapshot,
  SubmissionItem,
} from "../src/model/DomainTypes";
import type { IRoomTransport } from "../src/repository/IRoomTransport";
import { IndexedDBStore } from "../src/repository/IndexedDBStore";
import {
  clearDraft,
  loadOrCreateJudgeId,
  loadDraft,
  saveDraft,
  type KeyValueStorage,
} from "../src/util/DraftStorage";

function createMemoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem(key): string | null {
      return map.get(key) ?? null;
    },
    setItem(key, value): void {
      map.set(key, value);
    },
    removeItem(key): void {
      map.delete(key);
    },
  };
}

function makeItem(id: string): SubmissionItem {
  return {
    id,
    name: `Candidate ${id}`,
    email: "",
    tag: "",
    externalUrl: "",
    fileReference: "",
    metadata: {},
    media: null,
  };
}

describe("LockManager and Random Assignment", () => {
  it("acquires, refreshes via heartbeat, expires on timeout, and allows host unlock", () => {
    const firstAcquire = acquireItemLock([], "ITEM-1", "JudgeA", 180, 1000);
    expect(firstAcquire.acquired).toBe(true);

    const conflict = acquireItemLock(
      firstAcquire.locks,
      "ITEM-1",
      "JudgeB",
      180,
      20000,
    );
    expect(conflict.acquired).toBe(false);
    expect(conflict.holder).toBe("JudgeA");

    const refreshed = heartbeatItemLock(
      conflict.locks,
      "ITEM-1",
      "JudgeA",
      180,
      100000,
    );
    expect(refreshed.acquired).toBe(true);
    expect(refreshed.locks[0]?.expiresAt).toBe(280000);

    const afterTimeout = pruneExpiredLocks(refreshed.locks, 281000);
    expect(afterTimeout).toHaveLength(0);

    const hostForced = releaseItemLock(refreshed.locks, "ITEM-1", "Host", true);
    expect(hostForced).toHaveLength(0);
  });

  it("does not treat judges with the same name as the same lock owner", () => {
    const firstLock = acquireItemLock(
      [],
      "ITEM-1",
      "Minh",
      180,
      1000,
      "id-one",
    );
    const otherJudge = acquireItemLock(
      firstLock.locks,
      "ITEM-1",
      "Minh",
      180,
      2000,
      "id-two",
    );
    expect(otherJudge.acquired).toBe(false);
    expect(otherJudge.holder).toBe("Minh");
  });

  it("selects items prioritizing fewest reviews, ungraded by current judge, and unlocked", () => {
    const rules = { ...createDefaultRoomRules(), judgesPerItem: 2 };
    const items = [makeItem("A"), makeItem("B"), makeItem("C"), makeItem("D")];
    const grades: GradeRecord[] = [
      {
        id: "A:j1",
        itemId: "A",
        judgeName: "Judge1",
        scores: {},
        totalScore: 80,
        comment: "",
        submittedAt: 100,
        updatedAt: 100,
      },
      {
        id: "A:j2",
        itemId: "A",
        judgeName: "Judge2",
        scores: {},
        totalScore: 85,
        comment: "",
        submittedAt: 101,
        updatedAt: 101,
      },
      {
        id: "B:j1",
        itemId: "B",
        judgeName: "Judge1",
        scores: {},
        totalScore: 70,
        comment: "",
        submittedAt: 102,
        updatedAt: 102,
      },
    ];
    const locks = acquireItemLock([], "D", "Judge2", 180, 1000).locks;

    const chosen = selectNextRandomItem(
      items,
      grades,
      locks,
      "Judge1",
      rules,
      2000,
      () => 0,
    );
    expect(chosen?.id).toBe("C");

    const nextForJudge1 = selectNextRandomItem(
      items,
      [
        ...grades,
        {
          id: "C:j2",
          itemId: "C",
          judgeName: "Judge2",
          scores: {},
          totalScore: 60,
          comment: "",
          submittedAt: 105,
          updatedAt: 105,
        },
      ],
      locks,
      "Judge1",
      rules,
      2000,
      () => 0,
    );
    expect(nextForJudge1?.id).toBe("C");
  });
});

describe("DraftStorage and Retry Banner Flow", () => {
  it("persists a stable judge ID in storage", () => {
    const storage = createMemoryStorage();
    const first = loadOrCreateJudgeId(storage);
    expect(loadOrCreateJudgeId(storage)).toBe(first);
    expect(first).toMatch(/^[0-9a-f-]{32,36}$/);
  });

  it("persists and restores drafts keyed by roomId, itemId, and judgeName", () => {
    const storage = createMemoryStorage();
    saveDraft(
      {
        roomId: "room-1",
        itemId: "ITEM-1",
        judgeName: "Alice",
        scores: { c1: 42 },
        comment: "In progress",
        updatedAt: 5000,
      },
      storage,
    );

    const restored = loadDraft("room-1", "ITEM-1", "Alice", storage);
    expect(restored?.scores.c1).toBe(42);
    expect(restored?.comment).toBe("In progress");

    expect(loadDraft("room-1", "ITEM-1", "Bob", storage)).toBeNull();
    clearDraft("room-1", "ITEM-1", "Alice", storage);
    expect(loadDraft("room-1", "ITEM-1", "Alice", storage)).toBeNull();
  });

  it("loads legacy name-keyed drafts using the new judge identity", () => {
    const storage = createMemoryStorage();
    saveDraft(
      {
        roomId: "room-legacy",
        itemId: "ITEM-1",
        judgeName: "Minh",
        scores: { c1: 10 },
        comment: "Legacy draft",
        updatedAt: 100,
      },
      storage,
    );
    expect(
      loadDraft("room-legacy", "ITEM-1", "Minh", storage, "new-id")?.comment,
    ).toBe("Legacy draft");
    clearDraft("room-legacy", "ITEM-1", "Minh", storage, "new-id");
    expect(loadDraft("room-legacy", "ITEM-1", "Minh", storage)).toBeNull();
  });

  it("keeps draft intact on submission failure and clears draft when Retry succeeds", async () => {
    const memoryStorage = createMemoryStorage();
    vi.stubGlobal("localStorage", memoryStorage);

    const snapshot: RoomSnapshot = {
      config: {
        roomId: "room-retry",
        title: "Retry Test",
        hostName: "Host",
        createdAt: 1,
        rules: createDefaultRoomRules(),
        rubric: createSimpleTestRubric(),
      },
      items: [makeItem("ITEM-9")],
      grades: [],
      locks: [],
      connectedPeers: 0,
      hostOnline: true,
    };

    let shouldFail = true;
    const stubTransport: IRoomTransport = {
      mode: "p2p",
      createRoom: () => Promise.resolve(snapshot),
      restoreHostRoom: () => Promise.resolve(snapshot),
      joinRoom: () => Promise.resolve(snapshot),
      authenticateHost: () => Promise.resolve(snapshot),
      leaveRoom: () => Promise.resolve(),
      getSnapshot: () => Promise.resolve(snapshot),
      listStoredRooms: () => Promise.resolve([]),
      deleteStoredRoom: () => Promise.resolve(),
      updateRules: () => Promise.resolve(snapshot),
      updateRubric: () => Promise.resolve(snapshot),
      updateItems: () => Promise.resolve(snapshot),
      deleteItem: () => Promise.resolve(snapshot),
      setItemDisqualification: () => Promise.resolve(snapshot),
      acquireLock: () => Promise.resolve({ acquired: true, snapshot }),
      heartbeatLock: () => Promise.resolve({ acquired: true, snapshot }),
      releaseLock: () => Promise.resolve(snapshot),
      releaseLockBeacon: () => undefined,
      releaseAllLocks: () => Promise.resolve(snapshot),
      submitGrade: (request) => {
        if (shouldFail) {
          return Promise.reject(new Error("Temporary disconnect"));
        }
        return Promise.resolve({
          ...snapshot,
          grades: [
            {
              id: `${request.itemId}:${request.judgeName.toLowerCase()}`,
              itemId: request.itemId,
              judgeName: request.judgeName,
              scores: request.scores,
              totalScore: 88,
              comment: request.comment,
              submittedAt: 100,
              updatedAt: 100,
            },
          ],
        });
      },
      deleteGrade: () => Promise.resolve(snapshot),
      deleteJudge: () => Promise.resolve(snapshot),
      fetchMedia: () => Promise.reject(new Error("No media attached")),
      exportBackup: () =>
        Promise.resolve({
          version: 1,
          exportedAt: 1,
          config: snapshot.config,
          items: snapshot.items,
          grades: snapshot.grades,
        }),
      subscribe: () => (): void => undefined,
      getConnectionStatus: () => "connected",
      subscribeConnectionStatus: () => (): void => undefined,
    };

    const controller = new RoomController(stubTransport);
    controller.saveLocalDraft({
      roomId: "room-retry",
      itemId: "ITEM-9",
      judgeName: "JudgeX",
      scores: { "criterion-1": 88 },
      comment: "Draft saved before failure",
      updatedAt: 1000,
    });

    await expect(
      controller.submitGradeWithDraftCleanup("room-retry", {
        itemId: "ITEM-9",
        judgeName: "JudgeX",
        scores: { "criterion-1": 88 },
        comment: "Draft saved before failure",
      }),
    ).rejects.toThrow("Temporary disconnect");

    expect(
      controller.loadLocalDraft("room-retry", "ITEM-9", "JudgeX")?.comment,
    ).toBe("Draft saved before failure");

    shouldFail = false;
    const saved = await controller.submitGradeWithDraftCleanup("room-retry", {
      itemId: "ITEM-9",
      judgeName: "JudgeX",
      scores: { "criterion-1": 88 },
      comment: "Draft saved before failure",
    });
    expect(saved.grades).toHaveLength(1);
    expect(
      controller.loadLocalDraft("room-retry", "ITEM-9", "JudgeX"),
    ).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("IndexedDBStore migration and media handling", () => {
  it("moves legacy config credentials out of public config and reads File media one entry at a time", async () => {
    const store = new IndexedDBStore(null);
    const config: RoomSnapshot["config"] = {
      roomId: "legacy-room",
      title: "Legacy Room",
      hostName: "Host",
      passwordHash: "legacy-room-hash",
      createdAt: 10,
      rules: createDefaultRoomRules(),
      rubric: createSimpleTestRubric(),
    };
    await store.saveRoomState({
      roomId: "legacy-room",
      config,
      items: [],
      grades: [],
      updatedAt: 10,
    });
    const stored = await store.loadRoomState("legacy-room");
    expect(stored?.passwordHash).toBe("legacy-room-hash");
    expect(stored?.config).not.toHaveProperty("passwordHash");

    await store.saveMediaEntries("legacy-room", [
      {
        itemId: "ITEM-1",
        fileName: "ITEM-1.pdf",
        mimeType: "application/pdf",
        file: new Blob(["%PDF-1.7"]),
      },
    ]);
    const media = await store.loadMediaEntry("legacy-room", "ITEM-1");
    expect(media?.bytes).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(media?.bytes)).toBe("%PDF-1.7");
  });

  it("excludes disqualified items from selectNextRandomItem auto-assignment", () => {
    const picked = selectNextRandomItem(
      [
        {
          id: "DQ-1",
          name: "Disqualified Candidate",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
          disqualified: true,
          disqualifiedReason: "Absent",
        },
        {
          id: "ACTIVE-1",
          name: "Active Candidate",
          email: "",
          tag: "",
          externalUrl: "",
          fileReference: "",
          metadata: {},
          media: null,
        },
      ],
      [],
      [],
      "Judge",
      createDefaultRoomRules(),
      1000,
      () => 0,
    );
    expect(picked?.id).toBe("ACTIVE-1");
  });
});
