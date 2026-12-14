-- AlterEnum
ALTER TYPE "MessageKind" ADD VALUE 'REPLY';

-- AlterEnum
ALTER TYPE "MessageStatus" ADD VALUE 'RECEIVED';

-- AlterTable
ALTER TABLE "Mailbox" ADD COLUMN     "imapCheckedAt" TIMESTAMP(3),
ADD COLUMN     "imapError" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "imapHost" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "imapLastUid" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "imapPort" INTEGER NOT NULL DEFAULT 993,
ADD COLUMN     "imapValidity" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "externalId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Message_userId_externalId_key" ON "Message"("userId", "externalId");

