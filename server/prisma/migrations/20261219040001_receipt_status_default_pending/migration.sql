-- Switch new Receipt rows to default to PENDING.
-- Runs in a separate migration because PostgreSQL requires new enum values
-- added via ALTER TYPE ... ADD VALUE to be committed before they can be used.

ALTER TABLE "Receipt" ALTER COLUMN "status" SET DEFAULT 'PENDING';
