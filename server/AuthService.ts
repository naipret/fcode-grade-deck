import {
  AUTH_RATE_LIMIT_MAX_ATTEMPTS,
  AUTH_RATE_LIMIT_WINDOW_MS,
} from "../src/config/AppLimits";
import { generateNonce } from "../src/util/CryptoHelper";

/**
 * Authenticated room session bound to an opaque random token.
 */
export interface SessionRecord {
  token: string;
  roomId: string;
  judgeId: string;
  judgeName: string;
  isHost: boolean;
  createdAt: number;
}

/**
 * Sliding-window per-IP rate limiter protecting authentication endpoints.
 */
export class AuthRateLimiter {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly nowProvider: () => number;
  private readonly attemptsByIp = new Map<string, number[]>();

  public constructor(
    maxAttempts = AUTH_RATE_LIMIT_MAX_ATTEMPTS,
    windowMs = AUTH_RATE_LIMIT_WINDOW_MS,
    nowProvider: () => number = Date.now,
  ) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.nowProvider = nowProvider;
  }

  public check(ipAddress: string): {
    allowed: boolean;
    retryAfterSeconds: number;
  } {
    const now = this.nowProvider();
    const cutoff = now - this.windowMs;
    const recent = (this.attemptsByIp.get(ipAddress) ?? []).filter(
      (timestamp) => timestamp > cutoff,
    );
    if (recent.length >= this.maxAttempts) {
      const oldest = recent[0] ?? now;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - now) / 1000),
      );
      this.attemptsByIp.set(ipAddress, recent);
      return { allowed: false, retryAfterSeconds };
    }
    recent.push(now);
    this.attemptsByIp.set(ipAddress, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

/**
 * In-memory session token store for LocalServer room authentication.
 */
export class AuthService {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly nowProvider: () => number;

  public constructor(nowProvider: () => number = Date.now) {
    this.nowProvider = nowProvider;
  }

  public issueSession(params: {
    roomId: string;
    judgeId: string;
    judgeName: string;
    isHost: boolean;
  }): SessionRecord {
    const token = generateNonce(32);
    const record: SessionRecord = {
      token,
      roomId: params.roomId,
      judgeId: params.judgeId,
      judgeName: params.judgeName,
      isHost: params.isHost,
      createdAt: this.nowProvider(),
    };
    this.sessions.set(token, record);
    return record;
  }

  public getSession(token: string): SessionRecord | null {
    return this.sessions.get(token) ?? null;
  }

  public elevateSession(token: string): SessionRecord | null {
    const existing = this.sessions.get(token);
    if (existing === undefined) {
      return null;
    }
    const updated: SessionRecord = {
      ...existing,
      isHost: true,
    };
    this.sessions.set(token, updated);
    return updated;
  }

  public revokeSession(token: string): void {
    this.sessions.delete(token);
  }

  public revokeRoomSessions(roomId: string): void {
    for (const [token, record] of this.sessions.entries()) {
      if (record.roomId === roomId) {
        this.sessions.delete(token);
      }
    }
  }
}
