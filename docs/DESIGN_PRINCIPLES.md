# Software Design Principles Specification

This document describes how SOLID principles, Separation of Concerns, DRY, KISS, and YAGNI govern `grade-deck`.

---

## 1. SOLID Principles

### Single Responsibility Principle

Each module owns one cohesive responsibility:

1. `ScoringEngine` computes grade totals, aggregation rules, and visibility filtering without transport or DOM awareness.
2. `DiffEngine` calculates total and per-criterion spreads across submitted reviews.
3. `LockManager` manages lock expiration, renewal, and lowest-count random assignment.
4. `PdfSanitizer` strips leading garbage bytes prior to `%PDF-` without reading files from disk.
5. `FilenameMatcher` normalizes Vietnamese diacritics, punctuation, and uppercase extensions to pair media files with submission items.
6. `SqliteRoomRepository` encapsulates `node:sqlite` queries and disk media paths without HTTP parsing.

### Open and Closed Principle

Operational behavior is parameterized through `RoomRules` and `Rubric` definitions rather than hardcoded cohort or competition branches. Conditional grading instructions live exclusively inside criterion `description` and `notes` fields.

### Interface Segregation Principle

Controllers and React views depend solely on `IRoomTransport` rather than concrete WebRTC or HTTP transport internals. `P2PRoomTransport` accepts narrow `IP2PNetworkProvider` and `IndexedDBStore` collaborators so unit tests run without live relays.

### Dependency Inversion Principle

Transport selection occurs exclusively in `TransportFactory.ts`, which probes `/api/health` and injects the active `IRoomTransport` implementation into `RoomController` at startup.

---

## 2. Core Engineering Constraints

### Separation of Concerns

Browser presentation under `src/view` contains no raw SQL, WebRTC signaling logic, or spreadsheet binary formatting. Server persistence under `server/` contains no React or browser DOM dependencies.

### Keep It Simple, Stupid

1. Media binaries load strictly on demand when a judge opens an item rather than preloading all files on room join.
2. Unsupported binary attachments render a clean download card, while common document, image, audio, and video formats render inline without external servers.
3. Localhost mode relies on Hono over Node.js 24 built-in `node:http` and `node:sqlite` with zero external database servers or reverse proxies.
