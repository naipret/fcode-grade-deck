# Software Design Patterns Specification

This document identifies the recurring structural and behavioral patterns implemented across `fcode-rubric-grader`.

---

## 1. Transport Strategy and Factory (`IRoomTransport`, `TransportFactory`)

`IRoomTransport` defines one asynchronous contract for room lifecycle, locks, grade submission, media transfer, and live state subscription. `TransportFactory.createTransport` probes `GET /api/health` on startup and instantiates `HttpRoomTransport` when a localhost server responds or `P2PRoomTransport` when hosted as a static bundle.

---

## 2. Repository Pattern (`IndexedDBStore`, `SqliteRoomRepository`)

Host persistence is encapsulated behind dedicated storage repositories. `IndexedDBStore` persists browser host rooms, grades, and media blobs across page reloads while maintaining an in-memory fallback for non-browser test runners. `SqliteRoomRepository` executes parameterized `StatementSync` queries against `node:sqlite` in `WAL` journal mode and stores binary media files under `./data/<roomId>/media/`.

---

## 3. Scoring Strategy (`ScoringEngine`)

`ScoringEngine.aggregateScores` applies the configured `AggregationMode` (`average`, `trimmed_mean`, or `sum`) over visible judge totals. `ScoringEngine.filterVisibleGrades` enforces `public` versus `blind` visibility rules consistently across dashboard rows, diff tables, and workbook exports.

---

## 4. Observer Subscription (`subscribe`, SSE, and DataChannel Broadcasts)

`RoomWorkspacePage` subscribes to `RoomController.subscribe` for snapshot updates. In HTTP mode, `HttpRoomTransport` receives `snapshot` events over `EventSource` from `/api/rooms/:roomId/events`. In P2P mode, the host peer broadcasts `snapshot_sync` packets to all authenticated peers after every state mutation.

---

## 5. Idempotent Upsert and Draft Resilience

Grade persistence keys every review by `(itemId, judgeName)` in both `P2PRoomTransport` and `SqliteRoomRepository`. Unsaved edits continuously persist to `localStorage` via `DraftStorage` keyed by `(roomId, itemId, judgeName)` so network disconnects, page reloads, and retry attempts never duplicate or discard a judge's evaluation.
