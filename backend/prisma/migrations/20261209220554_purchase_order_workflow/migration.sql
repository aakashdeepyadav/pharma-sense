-- AlterTable
ALTER TABLE "Purchase" ADD COLUMN     "orderedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PurchaseItem" ALTER COLUMN "batchNumber" DROP NOT NULL,
ALTER COLUMN "mfgDate" DROP NOT NULL,
ALTER COLUMN "expiryDate" DROP NOT NULL,
ALTER COLUMN "purchasePrice" DROP NOT NULL,
ALTER COLUMN "sellingPrice" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Supplier" ADD COLUMN     "email" TEXT;

-- Update date check so unreceived PO items may omit both dates, while received/dated items require both with expiryDate > mfgDate
ALTER TABLE "PurchaseItem"
  DROP CONSTRAINT IF EXISTS "PurchaseItem_date_order_check",
  ADD CONSTRAINT "PurchaseItem_date_order_check"
    CHECK (
      ("mfgDate" IS NULL AND "expiryDate" IS NULL)
      OR ("mfgDate" IS NOT NULL AND "expiryDate" IS NOT NULL AND "expiryDate" > "mfgDate")
    );
