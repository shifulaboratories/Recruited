-- A public form post carries an id the page made, so a double tap or a retry
-- after a lost response finds the first post instead of failing (plan 3.3.2).
ALTER TABLE "Application" ADD COLUMN "requestId" TEXT;
ALTER TABLE "Submission" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "Application_requestId_key" ON "Application"("requestId");
CREATE UNIQUE INDEX "Submission_requestId_key" ON "Submission"("requestId");
