import { LocalServer } from "./LocalServer";

const DEFAULT_PORT = 4173;

async function startCliServer(): Promise<void> {
  const rawPort = process.env.PORT;
  const port =
    rawPort !== undefined && Number.isFinite(Number(rawPort))
      ? Number(rawPort)
      : DEFAULT_PORT;
  const host = process.env.HOST ?? "127.0.0.1";
  const dataDir = process.env.DATA_DIR ?? "./data";
  const rawRateLimit = process.env.AUTH_RATE_LIMIT_MAX;
  const authRateLimitMax =
    rawRateLimit !== undefined &&
    Number.isInteger(Number(rawRateLimit)) &&
    Number(rawRateLimit) > 0
      ? Number(rawRateLimit)
      : undefined;

  const server = new LocalServer({
    port,
    host,
    dataDir,
    ...(authRateLimitMax !== undefined ? { authRateLimitMax } : {}),
  });
  const bound = await server.start();
  process.stdout.write(
    `Local grading server listening at ${bound.baseUrl} (data directory: ${dataDir})\n`,
  );

  const shutdown = (): void => {
    void server.stop().then(() => {
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void startCliServer();
