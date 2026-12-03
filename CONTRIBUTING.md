# Contributing Guidelines

This document defines version control practices, commit message standards, and pre-commit verification for `fcode-rubric-grader`.

---

## 1. Git Workflow on `main`

Development takes place directly on the `main` branch through atomic commits. Each commit encapsulates one cohesive module, feature, or documentation update so changes remain easy to inspect and revert.

---

## 2. Commit Message Standards

All commit messages must follow Conventional Commits enforced automatically by Commitlint (`commitlint.config.ts`) and Husky (`.husky/commit-msg`):

```text
<type>[optional scope][!]: <description>

[optional body]

[optional footer(s)]
```

### Allowed Commit Types

| Type       | Usage                                                     |
| ---------- | --------------------------------------------------------- |
| `feat`     | Adds a user-facing feature, preset, or transport endpoint |
| `fix`      | Resolves a runtime bug, lock edge case, or UI defect      |
| `docs`     | Updates documentation or TSDoc comments                   |
| `style`    | Applies Prettier formatting or whitespace adjustments     |
| `refactor` | Restructures code without altering external behavior      |
| `perf`     | Improves execution throughput or memory profile           |
| `test`     | Adds or updates Vitest unit and integration suites        |
| `build`    | Updates build pipeline or dependencies                    |
| `ci`       | Modifies GitHub Actions workflows                         |
| `chore`    | Performs repository or tooling maintenance                |

---

## 3. Automated Git Hooks and Quality Checks

Husky binds `.husky/pre-commit` and `.husky/commit-msg` directly to Git so every `git commit` executes these checks:

1. `npm run format:check` verifies that all files match `.prettierrc`. Run `npm run format` before staging fixes.
2. `npm run lint` runs ESLint with `typescript-eslint` type checking enabled (`projectService: true`).
3. `commitlint` validates the commit message header against Conventional Commits rules.

Before pushing changes, run `npm run test` and `npm run build` to verify all Vitest suites pass and Vite emits `dist/` cleanly. Keep `.agents/`, `data/`, and `logs/` untracked.
