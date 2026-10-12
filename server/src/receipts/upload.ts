/**
 * Purpose: Reject a bad upload before storage, the database, or Gemini run.
 * Called by: POST /api/receipts, as middleware in front of createReceipt.
 * Data source: The multipart field named image.
 * Awaits: Multer reading the whole file into memory. A 5 MB cap stops the buffer from growing further.
 * Downstream calls: multer.memoryStorage. Nothing is written to disk.
 */

import type { NextFunction, Request, Response } from "express";
import multer, { MulterError } from "multer";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

export class UploadRejected extends Error {
  /**
   * Purpose: Signal a file Multer should refuse with HTTP 400.
   * Called by: the fileFilter below.
   * Data source: A safe message for the browser.
   * Awaits: Nothing.
   * Downstream calls: None.
   */
  constructor(message: string) {
    super(message);
    this.name = "UploadRejected";
  }
}

const parseImage = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES },
  fileFilter(_req, file, callback) {
    if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
      callback(null, true);
      return;
    }

    callback(new UploadRejected("Image must be jpeg, png, webp, heic, or heif"));
  },
}).single("image");

/**
 * Purpose: Parse the image field and turn Multer failures into a 400 response.
 * Called by: POST /api/receipts.
 * Data source: The incoming multipart body.
 * Awaits: Multer consuming the upload stream.
 * Downstream calls: createReceipt, via next(), only when req.file is present or the body had no file.
 * A missing file is a 400 from the controller, because Multer treats that as success with no file.
 */
export function uploadImage(req: Request, res: Response, next: NextFunction): void {
  parseImage(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }

    res.status(400).json({ error: uploadErrorMessage(error) });
  });
}

/**
 * Purpose: Map a Multer failure to a short message.
 * Called by: uploadImage.
 * Data source: The error Multer passed to its callback.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function uploadErrorMessage(error: unknown): string {
  if (error instanceof UploadRejected) {
    return error.message;
  }

  if (error instanceof MulterError && error.code === "LIMIT_FILE_SIZE") {
    return "Image must be 5 MB or smaller";
  }

  return "Upload could not be read";
}
