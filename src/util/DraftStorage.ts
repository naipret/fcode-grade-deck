import { z } from "zod";
import type { GradeDraft } from "../model/DomainTypes";

const DRAFT_KEY_PREFIX = "grade-deck:draft:";
const JUDGE_NAME_KEY = "grade-deck:judge-name";
const JUDGE_ID_KEY = "grade-deck:judge-id";

const GradeDraftSchema = z.object({
  roomId: z.string().min(1),
  itemId: z.string().min(1),
  judgeName: z.string().min(1),
  judgeId: z.string().min(1).optional(),
  scores: z.record(z.string(), z.number()),
  comment: z.string(),
  criterionComments: z.record(z.string(), z.string()).optional(),
  updatedAt: z.number().int().nonnegative(),
});

/**
 * Minimal storage interface compatible with browser localStorage and test doubles.
 */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function resolveStorage(
  customStorage?: KeyValueStorage,
): KeyValueStorage | null {
  if (customStorage !== undefined) {
    return customStorage;
  }
  if (typeof globalThis.localStorage !== "undefined") {
    return globalThis.localStorage;
  }
  return null;
}

/**
 * Builds the deterministic storage key for a judge's unsaved draft on an item.
 *
 * @param roomId room identifier
 * @param itemId submission item identifier
 * @param judgeName judge display name
 * @returns formatted storage key
 */
export function buildDraftKey(
  roomId: string,
  itemId: string,
  judgeName: string,
  judgeId?: string,
): string {
  const normalizedId = judgeId?.trim().toLowerCase();
  const identity =
    normalizedId !== undefined && normalizedId.length > 0
      ? normalizedId
      : judgeName.trim().toLowerCase();
  return `${DRAFT_KEY_PREFIX}${roomId}:${itemId}:${identity}`;
}

/**
 * Loads the persistent browser identity or creates one when it is absent.
 *
 * @param customStorage optional storage override for unit testing
 * @returns stable judge identifier
 */
export function loadOrCreateJudgeId(customStorage?: KeyValueStorage): string {
  const storage = resolveStorage(customStorage);
  const existing = storage?.getItem(JUDGE_ID_KEY)?.trim();
  if (existing) {
    return existing;
  }
  const created = createJudgeId();
  storage?.setItem(JUDGE_ID_KEY, created);
  return created;
}

function createJudgeId(): string {
  const cryptoApi = Reflect.get(globalThis, "crypto") as Crypto | undefined;
  if (cryptoApi !== undefined && typeof cryptoApi.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (
    cryptoApi !== undefined &&
    typeof cryptoApi.getRandomValues === "function"
  ) {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/**
 * Persists an unsaved grading draft to storage.
 *
 * @param draft draft payload containing scores and comment
 * @param customStorage optional storage override for unit testing
 */
export function saveDraft(
  draft: GradeDraft,
  customStorage?: KeyValueStorage,
): void {
  const storage = resolveStorage(customStorage);
  if (storage === null) {
    return;
  }
  const key = buildDraftKey(
    draft.roomId,
    draft.itemId,
    draft.judgeName,
    draft.judgeId,
  );
  storage.setItem(key, JSON.stringify(draft));
}

/**
 * Loads a previously saved grading draft when present and valid.
 *
 * @param roomId room identifier
 * @param itemId submission item identifier
 * @param judgeName judge display name
 * @param customStorage optional storage override for unit testing
 * @returns validated GradeDraft or null when absent or corrupt
 */
export function loadDraft(
  roomId: string,
  itemId: string,
  judgeName: string,
  customStorage?: KeyValueStorage,
  judgeId?: string,
): GradeDraft | null {
  const storage = resolveStorage(customStorage);
  if (storage === null) {
    return null;
  }
  const key = buildDraftKey(roomId, itemId, judgeName, judgeId);
  const raw =
    storage.getItem(key) ??
    (judgeId !== undefined
      ? storage.getItem(buildDraftKey(roomId, itemId, judgeName))
      : null);
  if (raw === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = GradeDraftSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/**
 * Removes a saved grading draft after successful submission or explicit discard.
 *
 * @param roomId room identifier
 * @param itemId submission item identifier
 * @param judgeName judge display name
 * @param customStorage optional storage override for unit testing
 */
export function clearDraft(
  roomId: string,
  itemId: string,
  judgeName: string,
  customStorage?: KeyValueStorage,
  judgeId?: string,
): void {
  const storage = resolveStorage(customStorage);
  if (storage === null) {
    return;
  }
  const key = buildDraftKey(roomId, itemId, judgeName, judgeId);
  storage.removeItem(key);
  if (judgeId !== undefined) {
    storage.removeItem(buildDraftKey(roomId, itemId, judgeName));
  }
}

/**
 * Loads the persisted judge display name.
 *
 * @param customStorage optional storage override for unit testing
 * @returns trimmed judge display name or empty string
 */
export function loadJudgeName(customStorage?: KeyValueStorage): string {
  const storage = resolveStorage(customStorage);
  if (storage === null) {
    return "";
  }
  return storage.getItem(JUDGE_NAME_KEY)?.trim() ?? "";
}

/**
 * Saves the judge display name for future room sessions.
 *
 * @param judgeName display name entered by the user
 * @param customStorage optional storage override for unit testing
 */
export function saveJudgeName(
  judgeName: string,
  customStorage?: KeyValueStorage,
): void {
  const storage = resolveStorage(customStorage);
  if (storage === null) {
    return;
  }
  storage.setItem(JUDGE_NAME_KEY, judgeName.trim());
}
