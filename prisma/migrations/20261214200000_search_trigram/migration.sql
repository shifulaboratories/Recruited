-- Trigram indexes for finding an applicant by part of a name or email, and a
-- role by part of its title (ILIKE '%ana%'), so search stays quick past a few
-- thousand people. Optional: a host that won't install pg_trgm (it ships with
-- Postgres, but some managed services restrict extensions) keeps working
-- without them, just with a slower search. They are not in schema.prisma for
-- that reason.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX IF NOT EXISTS "Candidate_name_trgm_idx" ON "Candidate" USING gin ("name" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "Candidate_email_trgm_idx" ON "Candidate" USING gin ("email" gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS "Job_title_trgm_idx" ON "Job" USING gin ("title" gin_trgm_ops);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Skipping the search indexes: %', SQLERRM;
END
$$;
