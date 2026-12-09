-- DropIndex
DROP INDEX "Purchase_supplierId_createdAt_idx";

-- DropIndex
DROP INDEX "PurchaseItem_purchaseId_idx";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "preferences" TEXT;

-- CreateTable
CREATE TABLE "WorkspaceSetting" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "pharmacyName" TEXT NOT NULL DEFAULT 'PharmaSense',
    "expiryWarningDays" INTEGER NOT NULL DEFAULT 30,
    "forecastWindowDays" INTEGER NOT NULL DEFAULT 7,
    "forecastHorizonDays" INTEGER NOT NULL DEFAULT 7,
    "replenishmentWindowDays" INTEGER NOT NULL DEFAULT 30,
    "replenishmentTargetDays" INTEGER NOT NULL DEFAULT 14,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" INTEGER,

    CONSTRAINT "WorkspaceSetting_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "WorkspaceSetting" ADD CONSTRAINT "WorkspaceSetting_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
