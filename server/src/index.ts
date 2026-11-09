import "dotenv/config";
import express from "express";
import cors from "cors";
import { createReceipt, getReceipt, listReceipts, readUpdateBody, updateReceipt } from "./receipts/receipts.controller.js";
import { uploadImage } from "./receipts/upload.js";
import { attachSession } from "./session.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const CONFIGURED_ORIGIN = process.env.CLIENT_ORIGIN ?? "http://localhost:5173";

/**
 * Purpose: Decide whether this browser origin may read API responses that carry the session cookie.
 * Called by: the cors middleware, on every browser request.
 * Data source: The Origin header, and CLIENT_ORIGIN from the environment.
 * Awaits: Nothing.
 * Downstream calls: None. A true result becomes Access-Control-Allow-Origin set to that exact origin.
 *
 * Vite starts on 5173 and moves to 5174, 5175, and so on when the port is taken.
 * With credentials, the header must match the page origin character for character, so a
 * localhost port other than 5173 is still allowed. CLIENT_ORIGIN covers the deployed site.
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

app.listen(PORT, () => {
  console.log(`Server is running at http://localhost:${PORT}`);
});
