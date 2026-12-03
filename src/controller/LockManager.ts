import type {
  GradeRecord,
  ItemLock,
  RoomRules,
  SubmissionItem,
} from "../model/DomainTypes";

/**
 * Result of attempting to acquire or refresh a soft-lock on an item.
 */
export interface LockMutationResult {
  acquired: boolean;
  locks: ItemLock[];
  holder?: string;
}

/**
 * Removes expired locks based on the provided epoch millisecond timestamp.
 *
 * @param locks current active lock list
 * @param now current epoch timestamp in milliseconds
 * @returns non-expired locks
 */
export function pruneExpiredLocks(
  locks: readonly ItemLock[],
  now: number,
): ItemLock[] {
  return locks.filter((lock) => lock.expiresAt > now);
}

/**
 * Attempts to acquire or renew an exclusive soft-lock for a judge on an item.
 *
 * @param locks current lock array
 * @param itemId target submission item identifier
 * @param judgeName requesting judge display name
 * @param timeoutSeconds lock expiration window in seconds
 * @param now current epoch timestamp in milliseconds
 * @returns updated lock list and acquisition outcome
 */
export function acquireItemLock(
  locks: readonly ItemLock[],
  itemId: string,
  judgeName: string,
  timeoutSeconds: number,
  now: number,
): LockMutationResult {
  const activeLocks = pruneExpiredLocks(locks, now);
  const existing = activeLocks.find((lock) => lock.itemId === itemId);
  const normalizedJudge = judgeName.trim().toLowerCase();

  if (
    existing !== undefined &&
    existing.judgeName.trim().toLowerCase() !== normalizedJudge
  ) {
    return {
      acquired: false,
      locks: activeLocks,
      holder: existing.judgeName,
    };
  }

  const expiresAt = now + timeoutSeconds * 1000;
  const updatedLock: ItemLock = {
    itemId,
    judgeName: judgeName.trim(),
    acquiredAt: existing !== undefined ? existing.acquiredAt : now,
    expiresAt,
    lastHeartbeatAt: now,
  };

  const remaining = activeLocks.filter((lock) => lock.itemId !== itemId);
  return {
    acquired: true,
    locks: [...remaining, updatedLock],
    holder: updatedLock.judgeName,
  };
}

/**
 * Extends the expiration time of an existing lock held by the specified judge.
 *
 * @param locks current lock array
 * @param itemId target submission item identifier
 * @param judgeName judge display name sending the heartbeat
 * @param timeoutSeconds lock expiration window in seconds
 * @param now current epoch timestamp in milliseconds
 * @returns updated lock list and renewal outcome
 */
export function heartbeatItemLock(
  locks: readonly ItemLock[],
  itemId: string,
  judgeName: string,
  timeoutSeconds: number,
  now: number,
): LockMutationResult {
  const activeLocks = pruneExpiredLocks(locks, now);
  const existing = activeLocks.find((lock) => lock.itemId === itemId);
  const normalizedJudge = judgeName.trim().toLowerCase();

  if (existing === undefined) {
    return acquireItemLock(activeLocks, itemId, judgeName, timeoutSeconds, now);
  }
  if (existing.judgeName.trim().toLowerCase() !== normalizedJudge) {
    return {
      acquired: false,
      locks: activeLocks,
      holder: existing.judgeName,
    };
  }

  const refreshed: ItemLock = {
    ...existing,
    expiresAt: now + timeoutSeconds * 1000,
    lastHeartbeatAt: now,
  };
  const remaining = activeLocks.filter((lock) => lock.itemId !== itemId);
  return {
    acquired: true,
    locks: [...remaining, refreshed],
    holder: refreshed.judgeName,
  };
}

/**
 * Releases a lock held by the specified judge or forcibly when invoked by the host.
 *
 * @param locks current lock array
 * @param itemId target submission item identifier
 * @param judgeName requesting judge display name
 * @param forceHost whether the caller is forcing an administrative host unlock
 * @returns updated lock array
 */
export function releaseItemLock(
  locks: readonly ItemLock[],
  itemId: string,
  judgeName: string,
  forceHost = false,
): ItemLock[] {
  const normalizedJudge = judgeName.trim().toLowerCase();
  return locks.filter((lock) => {
    if (lock.itemId !== itemId) {
      return true;
    }
    if (forceHost) {
      return false;
    }
    return lock.judgeName.trim().toLowerCase() !== normalizedJudge;
  });
}

/**
 * Selects the next random item prioritizing fewest completed reviews, ungraded by judgeName, and unlocked.
 *
 * @param items room submission items
 * @param grades submitted room grades
 * @param locks active room locks
 * @param judgeName current judge display name
 * @param rules active room rules
 * @param now current epoch timestamp in milliseconds
 * @param randomFn optional deterministic random source for tests
 * @returns selected SubmissionItem or null when all eligible items are complete or locked
 */
export function selectNextRandomItem(
  items: readonly SubmissionItem[],
  grades: readonly GradeRecord[],
  locks: readonly ItemLock[],
  judgeName: string,
  rules: RoomRules,
  now = Date.now(),
  randomFn: () => number = Math.random,
): SubmissionItem | null {
  const activeLocks = pruneExpiredLocks(locks, now);
  const normalizedJudge = judgeName.trim().toLowerCase();

  const lockedByOtherIds = new Set(
    activeLocks
      .filter((lock) => lock.judgeName.trim().toLowerCase() !== normalizedJudge)
      .map((lock) => lock.itemId),
  );

  const gradesByItem = new Map<string, GradeRecord[]>();
  for (const grade of grades) {
    const existing = gradesByItem.get(grade.itemId);
    if (existing !== undefined) {
      existing.push(grade);
    } else {
      gradesByItem.set(grade.itemId, [grade]);
    }
  }

  const eligible: { item: SubmissionItem; count: number }[] = [];
  for (const item of items) {
    if (lockedByOtherIds.has(item.id)) {
      continue;
    }
    const itemGrades = gradesByItem.get(item.id) ?? [];
    if (itemGrades.length >= rules.judgesPerItem) {
      continue;
    }
    const alreadyGraded = itemGrades.some(
      (grade) => grade.judgeName.trim().toLowerCase() === normalizedJudge,
    );
    if (alreadyGraded) {
      continue;
    }
    eligible.push({ item, count: itemGrades.length });
  }

  if (eligible.length === 0) {
    return null;
  }

  const lowestCount = eligible.reduce(
    (minCount, entry) => Math.min(minCount, entry.count),
    Number.POSITIVE_INFINITY,
  );
  const lowestTier = eligible
    .filter((entry) => entry.count === lowestCount)
    .map((entry) => entry.item);

  const chosenIndex = Math.min(
    lowestTier.length - 1,
    Math.floor(randomFn() * lowestTier.length),
  );
  return lowestTier[chosenIndex] ?? null;
}
