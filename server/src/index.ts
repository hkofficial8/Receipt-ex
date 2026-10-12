import "dotenv/config";
import express from "express";
import cors from "cors";
import { createReceipt, getReceipt, listReceipts } from "./receipts/receipts.controller.js";
import { uploadImage } from "./receipts/upload.js";
import { attachSession } from "./session.js";

const app = express();
const PORT = Number(process.env.PORT) || 3000;

/**
 * Purpose: Allow the Vite app to send the session cookie.
 * Called by: every browser request, before the routes.
 * Data source: CLIENT_ORIGIN, defaulting to the Vite dev server.
 * Awaits: Nothing.
 * Downstream calls: The cors package. credentials is required or the browser will drop the cookie.
 */
app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN ?? "http://localhost:5173",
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
receipts.post("/", uploadImage, createReceipt);
app.use("/api/receipts", receipts);

app.listen(PORT, () => {
  console.log(`Server is running at http://localhost:${PORT}`);
});
