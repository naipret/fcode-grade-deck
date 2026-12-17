# System Architecture and Data Model

This document defines package boundaries, dual-mode transport routing, IndexedDB storage, and the SQLite schema for `grade-deck`.

---

## 1. Layered Package Architecture

Source modules are organized into six frontend layers under `src/` and a dedicated localhost backend under `server/`.

| Layer         | Directory        | Responsibility                                                                                                                        | Prohibited Dependencies                  |
| ------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Configuration | `src/config`     | Supplies default `RoomRules`, JSON import and export, centralized `AppLimits`, and `RuleHelpText`                                     | Transport I/O or DOM rendering           |
| Domain Model  | `src/model`      | Declares domain entities (`RoomConfig`, `Rubric`, `SubmissionItem`, `GradeRecord`)                                                    | Network, IndexedDB, SQLite, or React DOM |
| Repository    | `src/repository` | Defines `IRoomTransport`, `IndexedDBStore`, `P2PRoomTransport`, and `HttpRoomTransport`                                               | React components or workbook formatting  |
| Controller    | `src/controller` | Enforces `ScoringEngine`, `DiffEngine`, `LockManager`, and `ExcelExporter`                                                            | Trystero, `fetch`, or SQLite internals   |
| View          | `src/view`       | Renders hash-routed React and DaisyUI pages (`HomePage`, `HostSetupWizard`, `DashboardView`, `GradingView`, `DiffView`, `ManageView`) | Direct P2P packets or SQL queries        |
| Utilities     | `src/util`       | Performs SHA-256 hashing, PDF `%PDF-` sanitization, file matching, CSV and XLSX parsing                                               | Remote transport state mutations         |
| Server        | `server/`        | Serves Hono REST endpoints, session auth, SSE streams, Range media downloads, and static `dist/` assets                               | React or browser-only WebRTC globals     |

`vite.server.config.ts` bundles `server/index.ts` and its shared dependencies into a standalone Node.js 24 entrypoint at `dist-server/index.js`. The automated `Latest Release` workflow packages `dist/`, `dist-server/`, `README.md`, `LICENSE`, and a minimal runtime `package.json` so deployments execute `node dist-server/index.js` without installing `node_modules/`.

### Shared UI and Configuration Registry

Reusable presentation primitives reside under `src/view/components/` (`CharacterCount`, `ConfirmDialog`, `CriterionFormModal`, `DisqualifyItemDialog`, `DisqualifyToggleButton`, `FileDownloadHelper`, `FormFieldHeader`, `HelpTooltip`, `ItemGradeActionButton`, `ModalDialog`, `PasswordInput`, `ReorderButtons`, `RoomRulesFormFields`, `RubricImportModal`, `SectionCard`, `SortableHeader`, `StatCard`, `StatusBadge`, `SubmissionFormModal`, `SubmissionImportModal`, `TablePaginationFooter`, `TableSortHelper`, `TableToolbar`, `TabularExportModal`, `TabularImportHelper`, `TooltipWrapper`), and shared rule tooltip strings reside in `src/config/RuleHelpText.ts`. Views consume these shared registries instead of duplicating table sort headers, toolbars, badges, modals, rule forms, tooltips, or help copy.

---

## 2. Dual-Mode Execution Model

On application startup, `TransportFactory.createTransport` sends `GET /api/health` with a 1200-millisecond timeout:

1. When `LocalServer` responds `{ ok: true, mode: "http" }`, the application mounts `HttpRoomTransport` backed by SQLite and disk media streaming.
2. When no local server responds, such as on GitHub Pages or static cloud hosting, the application mounts `P2PRoomTransport` backed by Trystero WebRTC and `IndexedDBStore`.

---

## 3. SQLite Database Schema (`server/SqliteRoomRepository.ts`)

`SqliteRoomRepository` opens `./data/rubric-grader.db` with `PRAGMA journal_mode = WAL`, `PRAGMA busy_timeout = 5000`, and `PRAGMA foreign_keys = ON`. Binary media files reside on disk at `./data/<roomId>/media/` with path-traversal verification.

### Table `rooms`

| Column               | SQLite Type | Constraints   | Description                          |
| -------------------- | ----------- | ------------- | ------------------------------------ |
| `room_id`            | `TEXT`      | `PRIMARY KEY` | URL-safe room identifier             |
| `title`              | `TEXT`      | `NOT NULL`    | Display title of the grading room    |
| `host_name`          | `TEXT`      | `NOT NULL`    | Display name of the room host        |
| `password_hash`      | `TEXT`      | `NOT NULL`    | Room-scoped SHA-256 password digest  |
| `host_password_hash` | `TEXT`      | `NOT NULL`    | Host-scoped SHA-256 password digest  |
| `created_at`         | `INTEGER`   | `NOT NULL`    | Unix epoch timestamp in milliseconds |
| `rules_json`         | `TEXT`      | `NOT NULL`    | Serialized `RoomRules` JSON          |
| `rubric_json`        | `TEXT`      | `NOT NULL`    | Serialized `Rubric` JSON             |

### Table `items`

| Column         | SQLite Type | Constraints | Description                              |
| -------------- | ----------- | ----------- | ---------------------------------------- |
| `room_id`      | `TEXT`      | `NOT NULL`  | Foreign key referencing `rooms(room_id)` |
| `item_id`      | `TEXT`      | `NOT NULL`  | Submission identifier                    |
| `sort_order`   | `INTEGER`   | `NOT NULL`  | Zero-based dataset row order             |
| `payload_json` | `TEXT`      | `NOT NULL`  | Serialized `SubmissionItem` JSON         |

### Table `grades`

| Column         | SQLite Type | Constraints | Description                              |
| -------------- | ----------- | ----------- | ---------------------------------------- |
| `grade_id`     | `TEXT`      | `NOT NULL`  | Composite identifier (`itemId:judgeKey`) |
| `room_id`      | `TEXT`      | `NOT NULL`  | Foreign key referencing `rooms(room_id)` |
| `item_id`      | `TEXT`      | `NOT NULL`  | Target submission identifier             |
| `judge_key`    | `TEXT`      | `NOT NULL`  | Lowercase trimmed judge key for upsert   |
| `judge_name`   | `TEXT`      | `NOT NULL`  | Judge display name                       |
| `judge_id`     | `TEXT`      | `NOT NULL`  | Stable browser identity                  |
| `scores_json`  | `TEXT`      | `NOT NULL`  | Map of criterion IDs to numeric scores   |
| `total_score`  | `REAL`      | `NOT NULL`  | Computed grade total                     |
| `comment`      | `TEXT`      | `NOT NULL`  | Optional judge feedback text             |
| `submitted_at` | `INTEGER`   | `NOT NULL`  | Initial submission timestamp             |
| `updated_at`   | `INTEGER`   | `NOT NULL`  | Last upsert timestamp                    |

### Table `locks`

| Column              | SQLite Type | Constraints | Description                              |
| ------------------- | ----------- | ----------- | ---------------------------------------- |
| `room_id`           | `TEXT`      | `NOT NULL`  | Foreign key referencing `rooms(room_id)` |
| `item_id`           | `TEXT`      | `NOT NULL`  | Locked submission identifier             |
| `judge_name`        | `TEXT`      | `NOT NULL`  | Judge holding the soft-lock              |
| `judge_id`          | `TEXT`      | `NOT NULL`  | Stable browser identity                  |
| `acquired_at`       | `INTEGER`   | `NOT NULL`  | Lock creation timestamp                  |
| `expires_at`        | `INTEGER`   | `NOT NULL`  | Expiration deadline in milliseconds      |
| `last_heartbeat_at` | `INTEGER`   | `NOT NULL`  | Latest heartbeat renewal timestamp       |

### Table `media_files`

| Column        | SQLite Type | Constraints | Description                              |
| ------------- | ----------- | ----------- | ---------------------------------------- |
| `room_id`     | `TEXT`      | `NOT NULL`  | Foreign key referencing `rooms(room_id)` |
| `item_id`     | `TEXT`      | `NOT NULL`  | Target submission identifier             |
| `file_name`   | `TEXT`      | `NOT NULL`  | Original uploaded file name              |
| `stored_name` | `TEXT`      | `NOT NULL`  | Sanitized file name inside media folder  |
| `mime_type`   | `TEXT`      | `NOT NULL`  | Resolved MIME type                       |
| `byte_length` | `INTEGER`   | `NOT NULL`  | File size in bytes                       |

Schema initialization adds missing host password and judge identity columns to existing databases. Room and host password digests remain in storage and are excluded from public snapshots and backups.
