/**
 * Purpose: Create separate Redis clients for the BullMQ queue (fail-fast API/recovery) and the BullMQ worker (blocking).
 * Called by: queue/receipt.queue.ts, and queue/receipt.worker.ts (Phase C).
 * Data source: process.env.REDIS_URL only. No other file reads REDIS_URL.
 * Awaits: Nothing synchronously; the returned ioredis clients open TCP/TLS connections asynchronously.
 * Downstream calls: ioredis Redis client connecting to local Redis (redis://) or Upstash Redis (rediss://).
 *
 * REDIS_URL stays on the server and never reaches the frontend.
 * A leak would let someone read, delete, or enqueue jobs and burn Gemini quota.
 */

// ioredis is BullMQ's Redis driver. Passing an explicit client instance also works in native ESM.
import { Redis } from "ioredis";

/** How long the API/recovery queue connection waits for a TCP/TLS handshake before failing fast. */
const QUEUE_CONNECT_TIMEOUT_MS = 3_000;

type ParsedRedisConfig = {
  url: string;
  useTls: boolean;
};

/**
 * Purpose: Read and validate REDIS_URL without ever echoing the URL or password in error messages.
 * Called by: createQueueConnection and createWorkerConnection.
 * Data source: process.env.REDIS_URL.
 * Awaits: Nothing.
 * Downstream calls: Standard URL parser.
 */
function readRedisConfig(): ParsedRedisConfig {
  const rawUrl = process.env.REDIS_URL?.trim();
  if (!rawUrl) {
    throw new Error("REDIS_URL is not configured");
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("REDIS_URL is not a valid URL");
  }

  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    throw new Error("REDIS_URL must start with redis:// or rediss://");
  }

  return {
    url: rawUrl,
    useTls: parsed.protocol === "rediss:",
  };
}

/**
 * Purpose: Build a fail-fast Redis connection for BullMQ Queue operations (enqueue and recovery).
 * Called by: queue/receipt.queue.ts when initializing the receipts queue.
 * Data source: readRedisConfig() from process.env.REDIS_URL.
 * Awaits: Nothing here; callers await BullMQ queue operations, which reject within ~3 seconds if Redis is unreachable.
 * Downstream calls: new Redis(url, options) from ioredis.
 *
 * Sharing this connection with the worker would break the upload route: the worker needs
 * maxRetriesPerRequest: null, which would make POST /api/receipts hang indefinitely during a Redis outage.
 * Setting retryStrategy to stop after the first failed connect ensures BullMQ's waitUntilReady rejects fast
 * instead of looping forever on a bad REDIS_URL.
 */
export function createQueueConnection(): Redis {
  const { url, useTls } = readRedisConfig();

  return new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: QUEUE_CONNECT_TIMEOUT_MS,
    retryStrategy: () => null,
    ...(useTls ? { tls: {} } : {}),
  });
}

/**
 * Purpose: Build a blocking-capable Redis connection for the BullMQ Worker.
 * Called by: queue/receipt.worker.ts (Phase C). Not started in Phase B.
 * Data source: readRedisConfig() from process.env.REDIS_URL.
 * Awaits: Nothing here; the BullMQ Worker holds long-lived blocking Redis commands on this connection.
 * Downstream calls: new Redis(url, options) from ioredis.
 *
 * BullMQ requires maxRetriesPerRequest: null on worker connections so blocking fetches do not error out.
 */
export function createWorkerConnection(): Redis {
  const { url, useTls } = readRedisConfig();

  return new Redis(url, {
    maxRetriesPerRequest: null,
    ...(useTls ? { tls: {} } : {}),
  });
}
