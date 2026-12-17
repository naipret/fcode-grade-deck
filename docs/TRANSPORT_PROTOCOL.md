# Transport Protocol Specification

This specification documents the WebRTC peer-to-peer protocol implemented by `P2PRoomTransport` and the HTTP plus Server-Sent Events protocol implemented by `LocalServer` and `HttpRoomTransport`.

---

## 1. Password Derivation and Authentication

Both credentials use a room-scoped digest before transmission:

```text
passwordHash = pbkdf2_sha256(password, salt = "grade-deck:" + roomId, iterations = 100000, bits = 256)
```

`Room Password` authorizes judges to join. `Host Password` authorizes host restore and administrative operations in Localhost mode. In P2P mode, only the browser that created or restored the room acts as Primary Host, and remote peers never elevate to co-host. Neither digest appears in a public `RoomSnapshot` or `RoomBackup`.

In P2P mode, Trystero uses `P2P_APP_ID = "grade-deck-v2"` and the room digest as its channel encryption key. `P2PRoomTransport` also executes a SHA-256 challenge handshake:

1. A joining peer sends `challenge_req` with a unique `requestId`.
2. The host replies with `challenge_res` carrying a random 16-byte hexadecimal `nonce`.
3. The peer computes `proof = sha256(passwordHash + ":" + nonce)` and sends `join_req` with its `judgeId` and `displayName`.
4. The host verifies `proof` in constant time, marks the peer ID verified, records online judge presence, and returns `join_ok` with a viewer-filtered `RoomSnapshot` (enforcing Blind Mode via `filterSnapshotForViewer`).

Host restore validates the host digest stored in IndexedDB and reconnects with the separately stored room digest. Host discovery challenges every currently connected peer and every peer that joins until a peer returns a valid challenge response.

---

## 2. P2P Control and Chunked Media Channels

`P2PRoomTransport` registers two Trystero action channels: `ctrl` for Zod-validated JSON messages and `media` for binary `Uint8Array` slices.

| Message Type    | Direction     | Purpose                                                                 |
| --------------- | ------------- | ----------------------------------------------------------------------- |
| `lock_req`      | Peer to Host  | Requests an exclusive soft-lock using `judgeId`                         |
| `heartbeat_req` | Peer to Host  | Extends lock `expiresAt` by `rules.lockTimeoutSeconds`                  |
| `unlock_req`    | Peer to Host  | Releases a lock owned by the active `judgeId`                           |
| `grade_req`     | Peer to Host  | Upserts a grade keyed by `(itemId, judgeId)` and releases the lock      |
| `media_req`     | Peer to Host  | Requests on-demand binary transfer for `itemId`                         |
| `locks_delta`   | Host to Peers | Replaces the active lock list                                           |
| `grade_upsert`  | Host to Peers | Broadcasts an upserted grade (omitted for other judges in Blind Mode)   |
| `grade_delete`  | Host to Peers | Removes one grade by ID                                                 |
| `judge_delete`  | Host to Peers | Removes all grades and active locks belonging to one judge              |
| `rules_update`  | Host to Peers | Replaces room rules (including `gradingLocked` and `assignmentMode`)    |
| `rubric_update` | Host to Peers | Updates rubric text fields while keeping criterion IDs and bounds fixed |
| `items_update`  | Host to Peers | Replaces submission items                                               |
| `item_delete`   | Host to Peers | Removes one submission item, its grades, locks, and cached media        |
| `peers_update`  | Host to Peers | Updates `peerCount` and `onlineJudges` presence list                    |

Media transfers split binaries into fixed `65536`-byte (`64 KB`) chunks via `media`. Each chunk carries `MediaChunkMetadata` (`requestId`, `itemId`, `fileName`, `mimeType`, `totalBytes`, `chunkIndex`, `totalChunks`). Clients update progress callbacks per chunk and cache assembled bytes locally in memory so reopening an item requires zero additional transfers.

---

## 3. HTTP REST and SSE Endpoints (`LocalServer`)

`LocalServer` runs on `Hono` and `@hono/node-server` with same-origin CORS protection and per-IP sliding-window `AuthRateLimiter` (20 failed or auth attempts per 60 seconds returning HTTP `429`). Upon `join` or `restore`, `AuthService` issues an opaque 32-byte random Bearer session token bound to `{ roomId, role, judgeId, displayName }`. Subsequent REST routes accept `Authorization: Bearer <token>`, SSE accepts `?token=<token>`, and `navigator.sendBeacon` unlock requests pass `{ judgeId, token }` in JSON. In Blind Mode, `LocalServer` filters `RoomSnapshot` and `grade_upsert` events per SSE subscriber so non-host judges receive only their own grades plus aggregate `gradeCountsByItem`. JSON request bodies are limited to 10 MB and media uploads are limited to 50 MB.

| Method   | Route                                              | Behavior                                                                       |
| -------- | -------------------------------------------------- | ------------------------------------------------------------------------------ |
| `GET`    | `/api/health`                                      | Returns `{ ok: true, mode: "http", version: 1 }`                               |
| `GET`    | `/api/rooms`                                       | Lists stored rooms with item and grade counts                                  |
| `POST`   | `/api/rooms`                                       | Creates a room and returns `409` if the room ID already exists                 |
| `POST`   | `/api/rooms/restore`                               | Restores a room from `RoomBackup` JSON with host credentials                   |
| `POST`   | `/api/rooms/:roomId/join`                          | Verifies room or host credentials and issues a Bearer session token            |
| `POST`   | `/api/rooms/:roomId/host-auth`                     | Verifies host credentials and elevates session role to `host`                  |
| `POST`   | `/api/rooms/:roomId/leave`                         | Ends the caller session and updates `onlineJudges` presence                    |
| `DELETE` | `/api/rooms/:roomId`                               | Host-only room deletion                                                        |
| `GET`    | `/api/rooms/:roomId/snapshot`                      | Returns viewer-filtered `RoomSnapshot` with pruned locks                       |
| `PUT`    | `/api/rooms/:roomId/rules`                         | Host-only update of `RoomRules` (`gradingLocked`, `assignmentMode`, and rules) |
| `PUT`    | `/api/rooms/:roomId/rubric`                        | Host-only text-only update of `Rubric` with structural invariant validation    |
| `PUT`    | `/api/rooms/:roomId/items`                         | Host-only addition or replacement and `items_update` event                     |
| `DELETE` | `/api/rooms/:roomId/items/:itemId`                 | Host-only submission deletion with lock check and cascade cleanup              |
| `POST`   | `/api/rooms/:roomId/unlock-all`                    | Host-only release of all active locks                                          |
| `POST`   | `/api/rooms/:roomId/items/:itemId/lock`            | Acquires soft-lock if unlocked or expired (blocked when grading locked)        |
| `POST`   | `/api/rooms/:roomId/items/:itemId/heartbeat`       | Extends lock expiration for the active holder                                  |
| `POST`   | `/api/rooms/:roomId/items/:itemId/unlock`          | Releases lock for judge or host override (`sendBeacon`-safe)                   |
| `POST`   | `/api/rooms/:roomId/items/:itemId/grades`          | Performs idempotent upsert keyed by `(itemId, judgeId)`                        |
| `DELETE` | `/api/rooms/:roomId/items/:itemId/grades/:gradeId` | Host-only grade deletion                                                       |
| `DELETE` | `/api/rooms/:roomId/judges`                        | Host-only removal of all grades and active locks for a judge (requires lock)   |
| `PUT`    | `/api/rooms/:roomId/items/:itemId/media`           | Host-only upload to `./data/<roomId>/media/`                                   |
| `GET`    | `/api/rooms/:roomId/items/:itemId/media`           | Streams media bytes with HTTP `Range` (`206 Partial Content`)                  |
| `GET`    | `/api/rooms/:roomId/backup`                        | Host-only export of portable `RoomBackup` JSON                                 |
| `GET`    | `/api/rooms/:roomId/events`                        | Opens SSE stream with viewer-filtered initial snapshot and deltas              |

SSE emits `locks_delta`, `grade_upsert`, `grade_delete`, `rules_update`, `rubric_update`, `items_update`, `item_delete`, and `peers_update` after the initial snapshot. Heartbeats return the acquisition result without broadcasting an event.
