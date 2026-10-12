-- Store money as integer paise (1 rupee = 100 paise).
-- Existing decimal-rupee values, if any, are converted. NULL stays NULL.

ALTER TABLE "Receipt" ADD COLUMN "subtotal" INTEGER;
ALTER TABLE "Receipt" ADD COLUMN "tax" INTEGER;

ALTER TABLE "Receipt"
ALTER COLUMN "total" TYPE INTEGER USING ROUND("total" * 100)::INTEGER;

ALTER TABLE "ReceiptItem"
ALTER COLUMN "price" TYPE INTEGER USING ROUND("price" * 100)::INTEGER;
