-- The daily brief by email, per person, and webhooks out (Slack or JSON). Additive.
-- AlterTable
ALTER TABLE "User" ADD COLUMN "briefEmail" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "briefHour" INTEGER NOT NULL DEFAULT 8,
ADD COLUMN "briefSentOn" TEXT NOT NULL DEFAULT '',
ADD COLUMN "timeZone" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "Webhook" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'json',
    "events" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "secret" TEXT NOT NULL,
    "lastAt" TIMESTAMP(3),
    "lastStatus" INTEGER,
    "lastError" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Webhook_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Webhook_userId_idx" ON "Webhook"("userId");

-- AddForeignKey
ALTER TABLE "Webhook" ADD CONSTRAINT "Webhook_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
