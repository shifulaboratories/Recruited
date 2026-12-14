-- Calendar invites, booking confirmations and reminders. Additive.
-- AlterEnum
ALTER TYPE "MessageKind" ADD VALUE 'CONFIRMATION';
ALTER TYPE "MessageKind" ADD VALUE 'REMINDER';

-- AlterTable
ALTER TABLE "Candidate" ADD COLUMN "timeZone" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Interview" ADD COLUMN "remindedFor" TIMESTAMP(3);
ALTER TABLE "Mailbox" ADD COLUMN "reminderOn" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Message" ADD COLUMN "interviewId" TEXT;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE SET NULL ON UPDATE CASCADE;
