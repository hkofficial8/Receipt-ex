/**
 * Purpose: Map HTTP for receipt list, detail, and upload. No Prisma, Storage, or Gemini calls live here.
 * Called by: the receipts router in index.ts.
 * Data source: req.file, res.locals.sessionId, and the receipt service.
 * Awaits: The service methods. Upload waits through storage and Gemini because processUpload does.
 * Downstream calls: processUpload, listReceiptsForSession, getReceiptForSession.
 */

import type { NextFunction, Request, Response } from "express";
import express from "express";
import { sessionIdFrom } from "../session.js";
import type { ReceiptJson } from "./receipt.presenter.js";
import {
  getReceiptForSession,
  listReceiptsForSession,
  processUpload,
  type ProcessUploadResult,
} from "./receipt.service.js";
import {
  parseReceiptUpdate,
  updateReceiptForSession,
  type UpdateReceiptResult,
} from "./receipt.update.js";

const INCOMPLETE_MESSAGE = "The receipt was saved, but its final result could not be stored";
const NOT_SAVED_MESSAGE = "Failed to store the receipt";
const UPDATE_FAILED_MESSAGE = "Could not save the correction";

/**
 * Purpose: Turn a processUpload result into a status code and body.
 * Called by: createReceipt, and by unit tests.
 * Data source: The service result. created includes the receipt. incomplete includes the id.
 *   not_saved has no id, because no row exists.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
export function uploadResponse(result: ProcessUploadResult): {
  statusCode: 201 | 500;
  body: ReceiptJson | { error: string; id: string; status: "PROCESSING" } | { error: string };
} {
  if (result.outcome === "created") {
    return { statusCode: 201, body: result.receipt };
  }

  if (result.outcome === "incomplete") {
    return {
      statusCode: 500,
      body: {
        error: INCOMPLETE_MESSAGE,
        id: result.id,
        status: result.status,
      },
    };
  }

  return { statusCode: 500, body: { error: NOT_SAVED_MESSAGE } };
}

/**
 * Purpose: List receipts for the browser that sent the cookie.
 * Called by: GET /api/receipts.
 * Data source: The session id. The query does not see other sessions.
 * Awaits: listReceiptsForSession, one database read. The response waits for that query.
 * Downstream calls: listReceiptsForSession.
 */
export async function listReceipts(_req: Request, res: Response): Promise<void> {
  try {
    const receipts = await listReceiptsForSession(sessionIdFrom(res));
    res.json(receipts);
  } catch (error) {
    console.error("Database query failed:", error);
    res.status(500).json({ error: "Failed to fetch receipts" });
  }
}

/**
 * Purpose: Return one receipt owned by this browser.
 * Called by: GET /api/receipts/:id.
 * Data source: The route id and the session id.
 * Awaits: getReceiptForSession. That is one database read, then one Storage sign call of up to 15 seconds.
 *   The browser waits. The detail pane shows a skeleton during that wait.
 * Downstream calls: getReceiptForSession.
 * Missing and not-owned both return 404 with the same body, so a guessed id is not confirmed.
 */
export async function getReceipt(req: Request, res: Response): Promise<void> {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  if (id.length === 0) {
    res.status(404).json({ error: "Receipt not found" });
    return;
  }

  try {
    const receipt = await getReceiptForSession(sessionIdFrom(res), id);
    if (!receipt) {
      res.status(404).json({ error: "Receipt not found" });
      return;
    }

    res.json(receipt);
  } catch (error) {
    console.error("Database query failed:", error);
    res.status(500).json({ error: "Failed to fetch the receipt" });
  }
}

/**
 * Purpose: Accept an image and return the saved receipt, or an error that says whether a row exists.
 * Called by: POST /api/receipts, after uploadImage.
 * Data source: req.file from Multer, and the session id.
 * Awaits: processUpload. That waits on storage, the insert, Gemini for up to 60 seconds, and the final save.
 *   The browser's request stays open. A spinner belongs on the client during this wait.
 * Downstream calls: processUpload, then uploadResponse.
 */
/**
 * Purpose: Turn an update result into a status code and body.
 * Called by: updateReceipt, and by unit tests.
 * Data source: The service result. updated includes the receipt. not_found and not_editable write nothing.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
export function updateResponse(result: UpdateReceiptResult): {
  statusCode: 200 | 404 | 409 | 500;
  body: ReceiptJson | { error: string };
} {
  if (result.outcome === "updated") {
    return { statusCode: 200, body: result.receipt };
  }
  if (result.outcome === "not_found") {
    return { statusCode: 404, body: { error: "Receipt not found" } };
  }
  if (result.outcome === "not_editable") {
    return { statusCode: 409, body: { error: "Only a finished receipt can be edited" } };
  }
  return { statusCode: 500, body: { error: UPDATE_FAILED_MESSAGE } };
}

/**
 * Purpose: Parse a JSON correction and reject a body that is not JSON.
 * Called by: PATCH /api/receipts/:id, before updateReceipt.
 * Data source: The request body.
 * Awaits: express.json reading the body. A bad body becomes 400 and the database is not called.
 * Downstream calls: express.json.
 */
export function readUpdateBody(req: Request, res: Response, next: NextFunction): void {
  express.json({ limit: "100kb" })(req, res, (error: unknown) => {
    if (error) {
      res.status(400).json({ error: "The correction could not be read" });
      return;
    }
    next();
  });
}

/**
 * Purpose: Save a correction for one receipt owned by this browser.
 * Called by: PATCH /api/receipts/:id, after readUpdateBody.
 * Data source: The JSON body and the session id. id, status, session, and image path are not writable.
 * Awaits: updateReceiptForSession. That waits on one database transaction, then a short image sign.
 *   The browser waits. The form stays open until the response. A failure does not show Edited.
 * Downstream calls: parseReceiptUpdate, then updateReceiptForSession.
 */
export async function updateReceipt(req: Request, res: Response): Promise<void> {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  if (id.length === 0) {
    res.status(404).json({ error: "Receipt not found" });
    return;
  }

  const parsed = parseReceiptUpdate(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.message });
    return;
  }

  try {
    const result = await updateReceiptForSession(sessionIdFrom(res), id, parsed.value);
    const response = updateResponse(result);
    res.status(response.statusCode).json(response.body);
  } catch (error) {
    console.error("Receipt update failed", error);
    res.status(500).json({ error: UPDATE_FAILED_MESSAGE });
  }
}

export async function createReceipt(req: Request, res: Response): Promise<void> {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: "Choose a receipt image" });
    return;
  }

  try {
    const result = await processUpload(
      { buffer: file.buffer, mimeType: file.mimetype },
      sessionIdFrom(res),
    );
    const response = uploadResponse(result);
    res.status(response.statusCode).json(response.body);
  } catch (error) {
    console.error("Receipt upload failed", error);
    res.status(500).json({ error: NOT_SAVED_MESSAGE });
  }
}
