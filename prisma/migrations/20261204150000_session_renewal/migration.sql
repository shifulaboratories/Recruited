-- Sessions renew on use and lapse after 14 idle days, capped at 90 from sign-in
-- (plan 3.4.5). Additive: existing sessions keep their expiry until next used.
ALTER TABLE "Session" ADD COLUMN "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Session" ADD COLUMN "userAgent" TEXT NOT NULL DEFAULT '';
