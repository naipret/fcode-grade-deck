import { z } from "zod";
import type { GradeDraft } from "../model/DomainTypes";

const DRAFT_KEY_PREFIX = "fcode-rubric-grader:draft:";
const JUDGE_NAME_KEY = "fcode-rubric-grader:judge-name";

const GradeDraftSchema = z.object({
  roomId: z.string().min(1),
  itemId: z.string().min(1),
  judgeName: z.string().min(1),
  scores: z.record(z.string(), z.number()),
  comment: z.string(),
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
): string {
  return `${DRAFT_KEY_PREFIX}${roomId}:${itemId}:${judgeName.trim().toLowerCase()}`;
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
  const key = buildDraftKey(draft.roomId, draft.itemId, draft.judgeName);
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
): GradeDraft | null {
  const storage = resolveStorage(customStorage);
  if (storage === null) {
    return null;
  }
  const key = buildDraftKey(roomId, itemId, judgeName);
  const raw = storage.getItem(key);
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
): void {
  const storage = resolveStorage(customStorage);
  if (storage === null) {
    return;
  }
  const key = buildDraftKey(roomId, itemId, judgeName);
  storage.removeItem(key);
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
