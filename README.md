# F-Code Rubric Grader

`fcode-rubric-grader` is a dual-mode collaborative rubric grading web application written in 100% TypeScript. Teams can deploy the static bundle on GitHub Pages using serverless WebRTC peer-to-peer rooms (`Trystero` plus `IndexedDB`) or run the included Node.js 24 and `node:sqlite` server locally over HTTP and Server-Sent Events.

---

## Key Capabilities

1. Dual-mode `IRoomTransport` architecture automatically detects `GET /api/health` on load to switch between `HttpRoomTransport` and `P2PRoomTransport`.
2. General-purpose rubric builder includes five built-in presets (`Blank Custom`, `Hackathon Project`, `Design and Poster`, `Essay and Article`, `Resume Review`), open-ended `?` negative penalties, quick preset score buttons, and CSV or JSON import and export.
3. Flexible `.xlsx` and `.csv` dataset importer provides automatic column mapping (`ID`, `Name`, `Email`, `Tag`, `External URL`, `File Reference`) and `FilenameMatcher` pairing with uppercase `.PDF`, Vietnamese diacritics, spaces, `&`, en-dash, and `ID` prefixes.
4. On-demand media delivery streams PDF documents with `%PDF-` leading-byte sanitization and `Open in New Tab`, zoomable images (`.png`, `.jpg`, `.jpeg`, `.webp`), HTML5 video (`.mp4`, `.webm`), external link cards, and download fallbacks for other binary files.
5. Collaborative workflow includes lowest-review-count random assignment, soft-locks with 60-second heartbeats and configurable timeouts, `navigator.sendBeacon` unload release, `localStorage` draft auto-save with a `Retry` banner, idempotent `(itemId, judgeName)` grade upsert, late submission acceptance, per-item and global diff views, and two-sheet `.xlsx` export (`Summary` and `CriteriaDetail`).

---

## Requirements

- Node.js `>= 24`
- `npm` or `pnpm`

---

## Quick Start

Install dependencies:

```bash
pnpm install
```

Run the frontend in browser P2P mode:

```bash
pnpm run dev
```

Run the localhost Node.js and SQLite server after building `dist/` and `dist-server/`:

```bash
pnpm run build
pnpm run start
```

Or run directly from the prebuilt `Latest Release` archive without installing dependencies:

```bash
npm start
```

Verify formatting, linting, tests, and production build:

```bash
pnpm run format:check
pnpm run lint
pnpm run test
pnpm run build
```
