-- AlterTable
ALTER TABLE "Offer" ADD COLUMN     "acceptedName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "answeredBy" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "token" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Offer_token_key" ON "Offer"("token");

