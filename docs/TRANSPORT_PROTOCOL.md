# Transport Protocol Specification

This specification documents the WebRTC peer-to-peer protocol implemented by `P2PRoomTransport` and the HTTP plus Server-Sent Events protocol implemented by `LocalServer` and `HttpRoomTransport`.

---

## 1. Password Derivation and Authentication

Both transports derive a room-scoped digest before transmitting credentials:

```text
passwordHash = sha256("fcode-rubric-grader:" + roomId + ":" + password)
```

In P2P mode, Trystero encrypts DataChannels end-to-end using the room password, and `P2PRoomTransport` executes an additional SHA-256 challenge handshake:

1. A joining peer sends `challenge_req` with a unique `requestId`.
2. The host replies with `challenge_res` carrying a random 16-byte hexadecimal `nonce`.
3. The peer computes `proof = sha256(passwordHash + ":" + nonce)` and sends `join_req`.
4. The host verifies `proof` in constant time, marks the peer ID verified, and returns `join_ok` with the current `RoomSnapshot`.

---

## 2. P2P Control and Chunked Media Channels

`P2PRoomTransport` registers two Trystero action channels: `ctrl` for Zod-validated JSON messages and `media` for binary `Uint8Array` slices.

| Message Type    | Direction     | Purpose                                                          |
| --------------- | ------------- | ---------------------------------------------------------------- |
| `lock_req`      | Peer to Host  | Requests an exclusive soft-lock for `itemId` and `judgeName`     |
| `heartbeat_req` | Peer to Host  | Extends lock `expiresAt` by `rules.lockTimeoutSeconds`           |
| `unlock_req`    | Peer to Host  | Releases an active soft-lock held by `judgeName`                 |
| `grade_req`     | Peer to Host  | Upserts a grade keyed by `(itemId, judgeName)` and releases lock |
| `media_req`     | Peer to Host  | Requests on-demand binary transfer for `itemId`                  |
| `snapshot_sync` | Host to Peers | Broadcasts updated `RoomSnapshot` after any room state mutation  |

Media transfers split binaries into fixed `65536`-byte (`64 KB`) chunks via `media`. Each chunk carries `MediaChunkMetadata` (`requestId`, `itemId`, `fileName`, `mimeType`, `totalBytes`, `chunkIndex`, `totalChunks`). Clients update progress callbacks per chunk and cache assembled bytes locally in memory so reopening an item requires zero additional transfers.

---

## 3. HTTP REST and SSE Endpoints (`LocalServer`)

Authenticated room endpoints read the SHA-256 password digest from the `X-Room-Password-Hash` header, except `GET /api/rooms/:roomId/events` which reads `?auth=<passwordHash>` and `POST /api/rooms/:roomId/items/:itemId/unlock` which also accepts `passwordHash` inside a `navigator.sendBeacon` JSON payload.

| Method   | Route                                              | Behavior                                                      |
| -------- | -------------------------------------------------- | ------------------------------------------------------------- |
| `GET`    | `/api/health`                                      | Returns `{ ok: true, mode: "http", version: 1 }`              |
| `GET`    | `/api/rooms`                                       | Lists stored rooms with item and grade counts                 |
| `POST`   | `/api/rooms`                                       | Creates or replaces a room configuration and initial items    |
| `POST`   | `/api/rooms/:roomId/join`                          | Verifies `passwordHash` and returns `RoomSnapshot`            |
| `GET`    | `/api/rooms/:roomId/snapshot`                      | Returns current `RoomSnapshot` with pruned locks              |
| `PATCH`  | `/api/rooms/:roomId/rules`                         | Updates `RoomRules` and broadcasts SSE `snapshot` event       |
| `PUT`    | `/api/rooms/:roomId/items`                         | Replaces room `SubmissionItem` list and broadcasts SSE update |
| `POST`   | `/api/rooms/:roomId/items/:itemId/lock`            | Acquires soft-lock if unlocked or expired                     |
| `POST`   | `/api/rooms/:roomId/items/:itemId/heartbeat`       | Extends lock expiration for the active holder                 |
| `POST`   | `/api/rooms/:roomId/items/:itemId/unlock`          | Releases lock for judge or host override (`sendBeacon`-safe)  |
| `PUT`    | `/api/rooms/:roomId/items/:itemId/grades`          | Performs idempotent upsert keyed by `(itemId, judgeName)`     |
| `DELETE` | `/api/rooms/:roomId/items/:itemId/grades/:gradeId` | Removes a submitted judge grade                               |
| `PUT`    | `/api/rooms/:roomId/items/:itemId/media`           | Writes raw media bytes to `./data/<roomId>/media/`            |
| `GET`    | `/api/rooms/:roomId/items/:itemId/media`           | Streams media bytes with HTTP `Range` (`206 Partial Content`) |
| `GET`    | `/api/rooms/:roomId/backup`                        | Returns portable `RoomBackup` JSON                            |
| `GET`    | `/api/rooms/:roomId/events`                        | Opens SSE stream emitting `event: snapshot` updates           |
