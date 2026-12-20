import "dotenv/config";
import express from "express";
import cors from "cors";
import { closeReceiptQueue } from "./queue/receipt.queue.js";
import { startReceiptWorker } from "./queue/receipt.worker.js";
import { startReceiptRecovery } from "./queue/recovery.js";
import { createReceipt, getReceipt, listReceipts, readUpdateBody, updateReceipt } from "./receipts/receipts.controller.js";
import { uploadImage } from "./receipts/upload.js";
import { attachSession } from "./session.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
// FRONTEND_URL is the production name. CLIENT_ORIGIN stays as a local fallback.
const CONFIGURED_ORIGIN =
  process.env.FRONTEND_URL ?? process.env.CLIENT_ORIGIN ?? "http://localhost:5173";

/**
 * Purpose: Trust the first proxy hop so Express sees the original HTTPS request.
 * Called by: Express itself, when reading req.secure and req.protocol.
 * Data source: The X-Forwarded-* headers Render adds in front of this process.
 * Awaits: Nothing.
 * Downstream calls: None. Without this, a Secure cookie can be dropped behind Render's TLS proxy.
 */
app.set("trust proxy", 1);

/**
 * Purpose: Decide whether this browser origin may read API responses that carry the session cookie.
 * Called by: the cors middleware, on every browser request.
 * Data source: The Origin header, and CLIENT_ORIGIN from the environment.
 * Awaits: Nothing.
 * Downstream calls: None. A true result becomes Access-Control-Allow-Origin set to that exact origin.
 *
 * Vite starts on 5173 and moves to 5174, 5175, and so on when the port is taken.
 * With credentials, the header must match the page origin character for character, so a
 * localhost port other than 5173 is still allowed. FRONTEND_URL covers the deployed site.
 */
function isAllowedOrigin(origin: string | undefined): boolean {
  if (origin === undefined || origin === CONFIGURED_ORIGIN) {
    return true;
  }

  try {
    const url = new URL(origin);
    const localHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return url.protocol === "http:" && localHost;
  } catch {
    return false;
  }
}

/**
 * Purpose: Allow the Vite app to send the session cookie.
 * Called by: every browser request, before the routes.
 * Data source: isAllowedOrigin.
 * Awaits: Nothing.
 * Downstream calls: The cors package. credentials is required or the browser will drop the cookie.
 * A rejected origin gets no allow header, so the browser hides the response from the page.
 */
app.use(
  cors({
    origin(origin, callback) {
      if (isAllowedOrigin(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
  }),
);

app.get("/api/health", (_req, res) => {
  res.json({ message: "backend is running" });
});

const receipts = express.Router();
receipts.use(attachSession);
receipts.get("/", listReceipts);
receipts.get("/:id", getReceipt);
receipts.patch("/:id", readUpdateBody, updateReceipt);
receipts.post("/", uploadImage, createReceipt);
app.use("/api/receipts", receipts);

let receiptWorker: ReturnType<typeof startReceiptWorker> | null = null;
try {
  receiptWorker = startReceiptWorker();
} catch (error) {
  console.error("Receipt worker could not start; HTTP server will still listen", error);
}

let receiptRecovery: ReturnType<typeof startReceiptRecovery> | null = null;
try {
  receiptRecovery = startReceiptRecovery();
} catch (error) {
  console.error("Receipt recovery could not start; HTTP server will still listen", error);
}

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server is running on 0.0.0.0:${PORT}`);
});

let shuttingDown = false;

/**
 * Purpose: Gracefully stop the recovery timer, stop accepting HTTP connections, wait for the worker to finish or release active jobs, then close the queue connection.
 * Called by: Node SIGTERM and SIGINT signal handlers registered below.
 * Data source: Module-level receiptRecovery, receiptWorker, and HTTP server instances.
 * Awaits: receiptWorker.close() (so an in-flight job can finish or be released instead of stalling), then closeReceiptQueue().
 *   process.exit is never called before worker.close() resolves.
 * Downstream calls: receiptRecovery.stop, server.close, receiptWorker.close, closeReceiptQueue, process.exit.
 */
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down receipt recovery, worker, and queue`);

  receiptRecovery?.stop();
  server.close();

  let exitCode = 0;

  if (receiptWorker) {
    try {
      await receiptWorker.close();
    } catch (error) {
      exitCode = 1;
      console.error("Error closing receipt worker", error);
    }
  }

  try {
    await closeReceiptQueue();
  } catch (error) {
    exitCode = 1;
    console.error("Error closing receipt queue", error);
  }

  process.exit(exitCode);
}

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});
