-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "demographicsSurvey" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "DemographicAnswer" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "gender" TEXT NOT NULL DEFAULT '',
    "ethnicity" TEXT NOT NULL DEFAULT '',
    "veteran" TEXT NOT NULL DEFAULT '',
    "disability" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DemographicAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DemographicAnswer_applicationId_key" ON "DemographicAnswer"("applicationId");

-- CreateIndex
CREATE INDEX "DemographicAnswer_userId_jobId_idx" ON "DemographicAnswer"("userId", "jobId");

-- AddForeignKey
ALTER TABLE "DemographicAnswer" ADD CONSTRAINT "DemographicAnswer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemographicAnswer" ADD CONSTRAINT "DemographicAnswer_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;

