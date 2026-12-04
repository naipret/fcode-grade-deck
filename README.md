# GradeDeck

`grade-deck` is a dual-mode collaborative rubric grading web application written in 100% TypeScript. Teams can deploy the static bundle on GitHub Pages using serverless WebRTC peer-to-peer rooms (`Trystero` plus `IndexedDB`) or run the included Node.js 24 and `node:sqlite` server locally over HTTP and Server-Sent Events.

---

## Key Capabilities

1. Dual-mode `IRoomTransport` architecture automatically detects `GET /api/health` on load to switch between `HttpRoomTransport` and `P2PRoomTransport`.
2. Flexible `.xlsx` and `.csv` dataset importer provides automatic column mapping (`ID`, `Name`, `Email`, `Tag`, `External URL`, `File Reference`) and `FilenameMatcher` pairing with uppercase `.PDF`, Vietnamese diacritics, spaces, `&`, en-dash, and `ID` prefixes.
3. Lazy-loaded on-demand media previews support PDF (`pdfjs-dist`), Word (`.docx`), Excel and CSV spreadsheets, text and source code, images, audio, video, ZIP archive inspection, and external URL embeds.
4. Collaborative workflow includes random or manual assignment, soft-locks with heartbeats and configurable timeouts, `navigator.sendBeacon` unload release, `localStorage` draft auto-save, idempotent `(itemId, judgeName)` grade upsert, per-item and global diff views, host management panel, and two-sheet `.xlsx` export (`Summary` and `CriteriaDetail`).

---

## Requirements

- Node.js `>= 24`
- `npm`

---

## Quick Start

Install dependencies:

```bash
npm install
```

Run the frontend in browser P2P mode:

```bash
npm run dev
```

Run the localhost Node.js and SQLite server after building `dist/` and `dist-server/`:

```bash
npm run build
npm run start
```

Or run directly from the prebuilt `Latest Release` archive without installing dependencies:

```bash
node dist-server/index.js
```

Verify formatting, linting, tests, and production build:

```bash
npm run format:check
npm run lint
npm run test
npm run build
npm run test:e2e
```
