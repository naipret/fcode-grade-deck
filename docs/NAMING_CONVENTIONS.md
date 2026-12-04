# Naming Conventions Specification

This specification defines identifier casing, architectural suffixes, and method prefixes enforced across `grade-deck`.

---

## 1. TypeScript Identifier Rules

| Element Type           | Case Convention    | Grammatical Form                               | Project Examples                                              |
| ---------------------- | ------------------ | ---------------------------------------------- | ------------------------------------------------------------- |
| Directory              | `lowercase`        | Single domain layer noun                       | `config`, `model`, `repository`, `controller`, `view`, `util` |
| File                   | `PascalCase`       | Matches primary exported module or component   | `ScoringEngine.ts`, `LocalServer.ts`, `DashboardView.tsx`     |
| Class and Interface    | `PascalCase`       | Singular noun phrase with architectural suffix | `P2PRoomTransport`, `SqliteRoomRepository`, `RoomController`  |
| Method and Function    | `camelCase`        | Imperative verb phrase                         | `computeGradeTotal`, `sanitizePdfBytes`, `matchFilesToItems`  |
| Variable and Parameter | `camelCase`        | Descriptive noun phrase without abbreviations  | `itemGrades`, `passwordHash`, `receivedBytes`                 |
| Constant               | `UPPER_SNAKE_CASE` | Uppercase words separated by underscores       | `P2P_MEDIA_CHUNK_BYTES`, `DEFAULT_P2P_RELAYS`                 |

Single-letter variable names and informal abbreviations such as `rnd`, `tmp`, or `res` are prohibited in TypeScript identifiers and documentation.

---

## 2. Architectural Suffixes by Layer

| Directory    | Required Suffix                                                     | Responsibility                                                         | Examples                                                        |
| ------------ | ------------------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| `config`     | `*Rules`, `*Limits`                                                 | Declares default room rules and centralized application limits         | `DefaultRules`, `AppLimits`                                     |
| `model`      | Domain noun or `*Schemas`                                           | Defines immutable domain types and Zod validation schemas              | `DomainTypes`, `DomainSchemas`                                  |
| `repository` | `*Transport`, `*Store`, `*Provider`, `*Factory`                     | Implements `IRoomTransport`, IndexedDB persistence, and transport init | `P2PRoomTransport`, `HttpRoomTransport`, `IndexedDBStore`       |
| `controller` | `*Engine`, `*Manager`, `*Exporter`, `*Controller`                   | Enforces scoring, diffing, lock assignment, and Excel workbook export  | `ScoringEngine`, `DiffEngine`, `LockManager`, `ExcelExporter`   |
| `view`       | `*View`, `*Page`, `*Wizard`, `*Pane`, `*Card`, `*Dialog`, `*Helper` | Renders React and DaisyUI pages, shared UI cards, and hash routing     | `DashboardView`, `GradingView`, `ManageView`, `HostSetupWizard` |
| `util`       | `*Helper`, `*Sanitizer`, `*Matcher`, `*Parser`                      | Provides stateless crypto, PDF sanitization, file matching, and CSV    | `CryptoHelper`, `PdfSanitizer`, `FilenameMatcher`               |

---

## 3. Method Verb and Predicate Prefixes

| Prefix                | Contract and Return Type                                    | Examples                                                       |
| --------------------- | ----------------------------------------------------------- | -------------------------------------------------------------- |
| `is*`, `has*`, `can*` | Side-effect-free predicate returning `boolean`              | `isPassScore`, `isPdfMedia`, `roomExists`                      |
| `find*`, `load*`      | Single-record lookup returning an entity or `null`          | `loadRoomState`, `loadDraft`, `findPdfHeaderOffset`            |
| `list*`               | Multi-record query returning an array                       | `listStoredRooms`, `listRooms`                                 |
| `build*`, `create*`   | Pure construction or initialization returning a value       | `buildResultsWorkbookBytes`, `createDefaultRoomRules`          |
| `parse*`, `infer*`    | Input validation and transformation returning typed structs | `parseTabularBytes`, `parseRubricCsv`, `inferColumnMapping`    |
| `compute*`, `select*` | Deterministic scoring, diffing, or random item selection    | `computeItemDiff`, `computeGlobalDiff`, `selectNextRandomItem` |
