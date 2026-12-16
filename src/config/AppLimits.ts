/**
 * Maximum character length for judge display names.
 */
export const MAX_JUDGE_NAME_LENGTH = 40;

/**
 * Maximum character length for room titles.
 */
export const MAX_ROOM_TITLE_LENGTH = 80;

/**
 * Maximum character length for room identifiers.
 */
export const MAX_ROOM_ID_LENGTH = 64;

/**
 * Maximum character length for submission identifiers.
 */
export const MAX_ITEM_ID_LENGTH = 32;

/**
 * Maximum character length for submission display names.
 */
export const MAX_ITEM_NAME_LENGTH = 80;

/**
 * Maximum character length for submission contact email addresses.
 */
export const MAX_ITEM_EMAIL_LENGTH = 120;

/**
 * Maximum character length for submission category tags.
 */
export const MAX_ITEM_TAG_LENGTH = 24;

/**
 * Maximum character length for external submission URLs.
 */
export const MAX_EXTERNAL_URL_LENGTH = 2048;

/**
 * Maximum character length for rubric criterion categories.
 */
export const MAX_CRITERION_CATEGORY_LENGTH = 60;

/**
 * Maximum character length for rubric criterion names.
 */
export const MAX_CRITERION_NAME_LENGTH = 80;

/**
 * Maximum character length for rubric criterion descriptions and notes.
 */
export const MAX_CRITERION_TEXT_LENGTH = 1000;

/**
 * Maximum character length for judge review comments.
 */
export const MAX_COMMENT_LENGTH = 2000;

/**
 * Maximum character length for per-criterion judge notes.
 */
export const MAX_CRITERION_COMMENT_LENGTH = 1000;

/**
 * Maximum character length for submission disqualification reasons.
 */
export const MAX_DISQUALIFY_REASON_LENGTH = 200;

/**
 * Minimum character length for room and host passwords.
 */
export const MIN_PASSWORD_LENGTH = 4;

/**
 * Maximum character length for room and host passwords.
 */
export const MAX_PASSWORD_LENGTH = 64;

/**
 * Minimum number of judges assigned per submission item.
 */
export const MIN_JUDGES_PER_ITEM = 1;

/**
 * Maximum number of judges assigned per submission item.
 */
export const MAX_JUDGES_PER_ITEM = 20;

/**
 * Minimum soft-lock expiration timeout in seconds.
 */
export const MIN_LOCK_TIMEOUT_SECONDS = 15;

/**
 * Maximum soft-lock expiration timeout in seconds.
 */
export const MAX_LOCK_TIMEOUT_SECONDS = 3600;

/**
 * Minimum lock heartbeat renewal interval in seconds.
 */
export const MIN_HEARTBEAT_INTERVAL_SECONDS = 5;

/**
 * Maximum lock heartbeat renewal interval in seconds.
 */
export const MAX_HEARTBEAT_INTERVAL_SECONDS = 600;

/**
 * Maximum JSON request body size accepted by LocalServer in bytes.
 */
export const MAX_JSON_BODY_BYTES = 10 * 1024 * 1024;

/**
 * Maximum binary media upload size accepted by LocalServer in bytes.
 */
export const MAX_MEDIA_BODY_BYTES = 50 * 1024 * 1024;

/**
 * Maximum authentication attempts permitted per IP within one sliding window.
 */
export const AUTH_RATE_LIMIT_MAX_ATTEMPTS = 20;

/**
 * Sliding-window duration in milliseconds for LocalServer authentication rate limiting.
 */
export const AUTH_RATE_LIMIT_WINDOW_MS = 60_000;
