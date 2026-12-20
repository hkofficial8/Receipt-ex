-- Async queue schema prep: add PENDING status, store mimeType for background workers,
-- and index (status, createdAT) for recovery queries.
-- Existing rows are finished and never re-run, so they are backfilled with image/jpeg.

ALTER TYPE "ReceiptStatus" ADD VALUE 'PENDING';

ALTER TABLE "Receipt" ADD COLUMN "mimeType" TEXT;

UPDATE "Receipt" SET "mimeType" = 'image/jpeg' WHERE "mimeType" IS NULL;

ALTER TABLE "Receipt" ALTER COLUMN "mimeType" SET NOT NULL;

CREATE INDEX "Receipt_status_createdAT_idx" ON "Receipt"("status", "createdAT");
