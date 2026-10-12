-- Status and anonymous owner for synchronous processing.
-- The table is empty today. Any stray row gets a random session id so it is not visible to browsers.

CREATE TYPE "ReceiptStatus" AS ENUM ('PROCESSING', 'DONE', 'FAILED');

ALTER TABLE "Receipt" ADD COLUMN "status" "ReceiptStatus" NOT NULL DEFAULT 'PROCESSING';
ALTER TABLE "Receipt" ADD COLUMN "errorCode" TEXT;
ALTER TABLE "Receipt" ADD COLUMN "sessionId" TEXT;

UPDATE "Receipt" SET "sessionId" = gen_random_uuid()::text WHERE "sessionId" IS NULL;

ALTER TABLE "Receipt" ALTER COLUMN "sessionId" SET NOT NULL;

CREATE INDEX "Receipt_sessionId_idx" ON "Receipt"("sessionId");
