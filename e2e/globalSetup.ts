import { rmSync } from "node:fs";

/**
 * Clears the isolated E2E server data directory before each Playwright run.
 */
export default function globalSetup(): void {
  rmSync("./data/e2e-run", { recursive: true, force: true });
}
