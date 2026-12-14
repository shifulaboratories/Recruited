-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "referredById" TEXT;

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "evergreen" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "refCode" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "User_refCode_key" ON "User"("refCode");

