-- Indexes for the two checks on every applicant page (applicantSignals in
-- src/lib/data/applications.ts): an answer word for word the same as another
-- applicant's, and a phone number or inbox shared with another applicant.
-- Without them both read every answer and every candidate in the workspace and
-- normalize each one, which at 30,000 applicants took a third of a second per
-- page. The expressions must stay exactly as the queries write them, or
-- Postgres won't use the index. Expression indexes can't be written in
-- schema.prisma, so they live only here; `prisma migrate diff` reports them as
-- extra, which is expected.
CREATE INDEX IF NOT EXISTS "Answer_userId_normalized_md5_idx"
  ON "Answer" ("userId", md5(btrim(regexp_replace(lower("value"), '[^[:alnum:]]+', ' ', 'g'))));

CREATE INDEX IF NOT EXISTS "Candidate_userId_phone_key_idx"
  ON "Candidate" ("userId", right(regexp_replace("phone", '[^0-9]', '', 'g'), 9));

CREATE INDEX IF NOT EXISTS "Candidate_userId_inbox_key_idx"
  ON "Candidate" ("userId", (CASE WHEN split_part("email", '@', 2) IN ('gmail.com', 'googlemail.com')
    THEN replace(split_part(split_part("email", '@', 1), '+', 1), '.', '') || '@gmail.com'
    ELSE split_part(split_part("email", '@', 1), '+', 1) || '@' || split_part("email", '@', 2) END));
