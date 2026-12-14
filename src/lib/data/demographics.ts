import { db } from "@/lib/db";
import { requireJob } from "@/lib/data/jobs";
import { SURVEY, MIN_GROUP, shownCount } from "@/lib/demographics";

/**
 * The voluntary demographics survey as counts only: for each question, how
 * many chose each answer among everyone who answered, those who reached an
 * interview, and those hired. Any group smaller than five shows as "fewer than
 * 5", and nothing here names, links or orders anyone. There is no per-applicant
 * read of this table anywhere. userId first.
 */
export async function demographicsReport(userId: string, jobId?: string) {
  const job = jobId ? await requireJob(userId, jobId) : null;
  const rows = await db.demographicAnswer.findMany({
    where: { userId, ...(job ? { jobId: job.id } : {}), application: { archivedAt: null, job: { archivedAt: null } } },
    select: { gender: true, ethnicity: true, veteran: true, disability: true, application: { select: { stage: true, stageChanges: { where: { to: { in: ["INTERVIEW", "OFFER", "HIRED"] } }, select: { to: true }, take: 3 } } } },
  });
  const applied = job
    ? await db.application.count({ where: { userId, jobId: job.id, archivedAt: null } })
    : await db.application.count({ where: { userId, archivedAt: null, job: { archivedAt: null, demographicsSurvey: true } } });
  const interviewed = rows.filter((r) => r.application.stageChanges.length > 0 || ["INTERVIEW", "OFFER", "HIRED"].includes(r.application.stage));
  const hired = rows.filter((r) => r.application.stage === "HIRED");
  const tally = (set: typeof rows, key: (typeof SURVEY)[number]["key"], value: string) => shownCount(set.filter((r) => r[key] === value).length);
  return {
    job: job ? { id: job.id, title: job.title } : null,
    /** Applications to jobs that offer the survey (or to this job), and how many answered it. */
    applications: applied,
    answered: shownCount(rows.length),
    note: `Counts under ${MIN_GROUP} show as "fewer than ${MIN_GROUP}", so no count points at one person. Answers are voluntary and self-reported; read gaps between stages as a question to look into, not a finding.`,
    questions: SURVEY.map((q) => ({
      question: q.label,
      answers: q.options.map((o) => ({
        answer: o.label,
        answered: tally(rows, q.key, o.value),
        reachedInterview: tally(interviewed, q.key, o.value),
        hired: tally(hired, q.key, o.value),
      })),
      skipped: shownCount(rows.filter((r) => !r[q.key]).length),
    })),
  };
}
