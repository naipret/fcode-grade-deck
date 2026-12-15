# AGENTS.md

Repository guide for AI coding agents working on `grade-deck`.

## Overview

Dual-mode collaborative rubric grading web application in 100% TypeScript (`strict`, `noUncheckedIndexedAccess`), supporting serverless browser WebRTC peer-to-peer mode (`Trystero` plus `IndexedDB`) and localhost server mode (`node:http` plus `node:sqlite` in `WAL` journal mode on Node.js `>= 24`).

## Commands

Run these quality gates after any edit and confirm zero errors before reporting completion:

```bash
npm run format:check
npm run lint
npm run test
npm run build
npm run test:e2e
```

Run `npm run format` to apply Prettier formatting fixes, `npm run serve` to launch the localhost Node.js server from TypeScript source, and `npm run start` to run the bundled server (`dist-server/index.js`) after building.

## Boundaries

### Always

1. Read target source files, `package.json`, and the relevant files in `docs/` before designing or editing.
2. Cite only file paths, symbol names, behaviors, and command outputs directly observed in the current session.
3. Preserve layered dependencies defined in `docs/ARCHITECTURE_MODEL.md` and the zero-comment rule in `docs/CLEAN_CODE.md`.
4. Follow `docs/WRITING_STYLE.md` in all documentation and user interface labels.

### Never

1. Never read, inspect, copy, commit, or reference any file inside `.agents/` or private local datasets in tracked source files or unit tests.
2. Never place `.js` or `.mjs` files outside `node_modules/`.
3. Never place single-line (`//`) or inline block (`/* ... */`) comments inside `src/`, `server/`, or `tests/`.
4. Never join nouns or adjectives with slashes in documentation prose or user interface labels.
5. Never commit `data/`, `logs/`, `dist/`, `dist-server/`, or `.agents/`.

## Reference Index

| Area                        | Reference                                                         |
| --------------------------- | ----------------------------------------------------------------- |
| Scripts and runtime engines | `package.json`                                                    |
| Git workflow and commits    | `CONTRIBUTING.md`                                                 |
| Layered architecture        | `docs/ARCHITECTURE_MODEL.md`                                      |
| Shared UI and config        | `docs/ARCHITECTURE_MODEL.md#shared-ui-and-configuration-registry` |
| Transport and SSE contracts | `docs/TRANSPORT_PROTOCOL.md`                                      |
| Comment and TSDoc rules     | `docs/CLEAN_CODE.md`                                              |
| Naming standards            | `docs/NAMING_CONVENTIONS.md`                                      |
| Design principles           | `docs/DESIGN_PRINCIPLES.md`                                       |
| Design patterns             | `docs/DESIGN_PATTERNS.md`                                         |
| Prose and markdown style    | `docs/WRITING_STYLE.md`                                           |
