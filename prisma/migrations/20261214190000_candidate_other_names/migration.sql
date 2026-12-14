-- AlterTable
ALTER TABLE "Candidate" ADD COLUMN     "otherNames" TEXT[] DEFAULT ARRAY[]::TEXT[];
