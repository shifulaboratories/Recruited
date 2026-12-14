-- Queries that took 500 ms or more, for instance health. SQL only, never values.
CREATE TABLE "SlowQuery" (
    "id" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "ms" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SlowQuery_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SlowQuery_createdAt_idx" ON "SlowQuery"("createdAt");
