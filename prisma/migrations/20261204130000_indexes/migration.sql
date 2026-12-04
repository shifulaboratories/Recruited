-- Indexes for what the app filters on (plan 3.2.2): applications by date for
-- "applied this week", by person for "also applied to", unsent drafts, and the
-- retention sweep's closed jobs. Additive only.
CREATE INDEX "Application_userId_createdAt_idx" ON "Application"("userId", "createdAt");
CREATE INDEX "Application_candidateId_idx" ON "Application"("candidateId");
CREATE INDEX "Message_userId_status_idx" ON "Message"("userId", "status");
CREATE INDEX "Job_closedAt_idx" ON "Job"("closedAt");
