-- AlterTable
ALTER TABLE "Candidate" ADD COLUMN     "otherEmails" TEXT[] DEFAULT ARRAY[]::TEXT[];

