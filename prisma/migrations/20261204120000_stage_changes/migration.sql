-- Each move between stages, for reports. Additive.
CREATE TABLE "StageChange" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "from" "Stage" NOT NULL,
    "to" "Stage" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StageChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StageChange_userId_at_idx" ON "StageChange"("userId", "at");
CREATE INDEX "StageChange_applicationId_idx" ON "StageChange"("applicationId");
ALTER TABLE "StageChange" ADD CONSTRAINT "StageChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StageChange" ADD CONSTRAINT "StageChange_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
