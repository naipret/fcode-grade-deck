# Clean Code Standards

This document defines comment discipline, TSDoc formatting, control-flow limits, and error handling across `fcode-rubric-grader`.

---

## 1. Comment Policy and TSDoc Requirements

### Zero Single-Line or Inline Block Comments

Single-line comments (`// ...`) and inline block comments (`/* ... */`) are strictly prohibited inside `.ts` and `.tsx` files under `src/`, `server/`, and `tests/`. Every block of logic must remain self-explanatory through clear naming and helper extraction.

### Plain-Text TSDoc Only

Public modules, classes, interfaces, type aliases, exported constants, and exported functions include a standard TSDoc block (`/** ... */`) written in clear English prose (`en-US`):

1. Omit HTML tags (`<p>`, `<ul>`, `<li>`, `<b>`, `<br>`) inside TSDoc blocks.
2. Document parameters with `@param`, return values with `@returns`, and thrown errors with `@throws`.

---

## 2. Control Flow and Method Decomposition

1. Keep functions focused on a single task at one abstraction level.
2. Limit control-flow nesting to at most three levels (`max-depth: 3`) by placing guard clauses and early returns at the top of each function.
3. Keep `explicit-function-return-type`, `explicit-member-accessibility`, `consistent-type-imports`, and `no-explicit-any` satisfied across every module.

---

## 3. Error Handling and Resilience

1. Validate untrusted external payloads including JSON backups, room rule imports, P2P messages, and HTTP request bodies using `Zod` schemas before state mutation.
2. Wrap multi-table SQLite updates inside explicit `BEGIN IMMEDIATE` and `COMMIT` transactions with `ROLLBACK` on error.
3. Preserve judge work in `localStorage` drafts before remote submission and expose a visible retry control whenever network or transport persistence fails.
4. Register `SIGINT` and `SIGTERM` shutdown handlers in `server/index.ts` to close SSE streams, the HTTP server, and the SQLite connection cleanly.
