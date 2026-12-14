-- How applicants' pages look: dark by default, light, or the applicant's own setting.
ALTER TABLE "User" ADD COLUMN "publicTheme" TEXT NOT NULL DEFAULT 'dark';
