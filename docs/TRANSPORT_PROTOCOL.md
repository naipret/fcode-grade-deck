# Transport Protocol Specification

This specification documents the WebRTC peer-to-peer protocol implemented by `P2PRoomTransport` and the HTTP plus Server-Sent Events protocol implemented by `LocalServer` and `HttpRoomTransport`.

---

## 1. Password Derivation and Authentication

Both credentials use a room-scoped digest before transmission:

```text
passwordHash = sha256("fcode-rubric-grader:" + roomId + ":" + password)
```

`Room Password` authorizes judges to join. `Host Password` authorizes host restore and administrative operations. The HTTP join route validates only the room digest. Host-only routes validate only the host digest, with a legacy fallback for databases created before host passwords were introduced. Neither digest appears in a public `RoomSnapshot` or `RoomBackup`.

In P2P mode, Trystero uses the room digest as its channel encryption key. `P2PRoomTransport` also executes a SHA-256 challenge handshake:

1. A joining peer sends `challenge_req` with a unique `requestId`.
2. The host replies with `challenge_res` carrying a random 16-byte hexadecimal `nonce`.
3. The peer computes `proof = sha256(passwordHash + ":" + nonce)` and sends `join_req`.
4. The host verifies `proof` in constant time, marks the peer ID verified, and returns `join_ok` with the current `RoomSnapshot`.

Host restore validates the host digest stored in IndexedDB and reconnects with the separately stored room digest. Host discovery challenges every currently connected peer and every peer that joins until a peer returns a valid challenge response.

---

## 2. P2P Control and Chunked Media Channels

`P2PRoomTransport` registers two Trystero action channels: `ctrl` for Zod-validated JSON messages and `media` for binary `Uint8Array` slices.

| Message Type       | Direction     | Purpose                                                            |
| ------------------ | ------------- | ------------------------------------------------------------------ |
| `lock_req`         | Peer to Host  | Requests an exclusive soft-lock using `judgeId`                    |
| `heartbeat_req`    | Peer to Host  | Extends lock `expiresAt` by `rules.lockTimeoutSeconds`             |
| `unlock_req`       | Peer to Host  | Releases a lock (`forceHost` requires verified host authorization) |
| `host_auth_req`    | Peer to Host  | Verifies `hostPasswordHash` to elevate a peer to co-host authority |
| `rules_req`        | Peer to Host  | Requests a room rules update from an authorized co-host peer       |
| `delete_grade_req` | Peer to Host  | Requests grade deletion from an authorized co-host peer            |
| `grade_req`        | Peer to Host  | Upserts a grade keyed by `(itemId, judgeId)` and releases the lock |
| `media_req`        | Peer to Host  | Requests on-demand binary transfer for `itemId`                    |
| `locks_delta`      | Host to Peers | Replaces the active lock list                                      |
| `grade_upsert`     | Host to Peers | Adds or replaces one grade and updates the lock list               |
| `grade_delete`     | Host to Peers | Removes one grade by ID                                            |
| `rules_update`     | Host to Peers | Replaces room rules                                                |
| `items_update`     | Host to Peers | Replaces submission items                                          |
| `peers_update`     | Host to Peers | Updates the connected peer count                                   |

Media transfers split binaries into fixed `65536`-byte (`64 KB`) chunks via `media`. Each chunk carries `MediaChunkMetadata` (`requestId`, `itemId`, `fileName`, `mimeType`, `totalBytes`, `chunkIndex`, `totalChunks`). Clients update progress callbacks per chunk and cache assembled bytes locally in memory so reopening an item requires zero additional transfers.

---

## 3. HTTP REST and SSE Endpoints (`LocalServer`)

Room operations accept `X-Room-Password-Hash`; host operations accept `X-Host-Password-Hash`. The join route accepts the room digest unless `asHost` is true, in which case it accepts only the host digest. Event streams accept either digest through `?auth=<passwordHash>`. A normal unlock can send the room digest in a `navigator.sendBeacon` JSON payload. Forced host unlock requires the host digest. JSON request bodies are limited to 10 MB and media uploads are limited to 50 MB.

| Method   | Route                                              | Behavior                                                          |
| -------- | -------------------------------------------------- | ----------------------------------------------------------------- |
| `GET`    | `/api/health`                                      | Returns `{ ok: true, mode: "http", version: 1 }`                  |
| `GET`    | `/api/rooms`                                       | Lists stored rooms with item and grade counts                     |
| `POST`   | `/api/rooms`                                       | Creates a room and returns `409` if the room ID already exists    |
| `POST`   | `/api/rooms/:roomId/join`                          | Verifies room or explicit host credentials and returns a snapshot |
| `GET`    | `/api/rooms/:roomId/snapshot`                      | Returns current `RoomSnapshot` with pruned locks                  |
| `PATCH`  | `/api/rooms/:roomId/rules`                         | Host-only update and `rules_update` event                         |
| `PUT`    | `/api/rooms/:roomId/items`                         | Host-only replacement and `items_update` event                    |
| `POST`   | `/api/rooms/:roomId/items/:itemId/lock`            | Acquires soft-lock if unlocked or expired                         |
| `POST`   | `/api/rooms/:roomId/items/:itemId/heartbeat`       | Extends lock expiration for the active holder                     |
| `POST`   | `/api/rooms/:roomId/items/:itemId/unlock`          | Releases lock for judge or host override (`sendBeacon`-safe)      |
| `PUT`    | `/api/rooms/:roomId/items/:itemId/grades`          | Performs idempotent upsert keyed by `(itemId, judgeId)`           |
| `DELETE` | `/api/rooms/:roomId/items/:itemId/grades/:gradeId` | Host-only grade deletion                                          |
| `PUT`    | `/api/rooms/:roomId/items/:itemId/media`           | Host-only upload to `./data/<roomId>/media/`                      |
| `GET`    | `/api/rooms/:roomId/items/:itemId/media`           | Streams media bytes with HTTP `Range` (`206 Partial Content`)     |
| `GET`    | `/api/rooms/:roomId/backup`                        | Returns portable `RoomBackup` JSON                                |
| `GET`    | `/api/rooms/:roomId/events`                        | Opens SSE stream with an initial snapshot and subsequent deltas   |

SSE emits `locks_delta`, `grade_upsert`, `grade_delete`, `rules_update`, `items_update`, and `peers_update` after the initial snapshot. Heartbeats return the acquisition result without broadcasting an event.
