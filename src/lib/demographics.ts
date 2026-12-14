/**
 * The voluntary demographics survey: the questions, their answers and the
 * rules for reporting them. Pure. The categories follow the US EEO-1 and
 * federal contractor self-identification forms, since the survey is meant for
 * US roles. Every question has "I'd rather not say", every answer is
 * optional, and nothing here is ever shown next to an applicant.
 */

export type SurveyQuestion = { key: "gender" | "ethnicity" | "veteran" | "disability"; label: string; options: { value: string; label: string }[] };

const DECLINE = { value: "decline", label: "I'd rather not say" };

export const SURVEY: SurveyQuestion[] = [
  {
    key: "gender",
    label: "Gender",
    options: [{ value: "woman", label: "Woman" }, { value: "man", label: "Man" }, { value: "nonbinary", label: "Non-binary" }, { value: "other", label: "Another gender" }, DECLINE],
  },
  {
    key: "ethnicity",
    label: "Race or ethnicity",
    options: [
      { value: "hispanic_latino", label: "Hispanic or Latino" },
      { value: "white", label: "White" },
      { value: "black", label: "Black or African American" },
      { value: "asian", label: "Asian" },
      { value: "native_hawaiian_pacific", label: "Native Hawaiian or Other Pacific Islander" },
      { value: "american_indian_alaska", label: "American Indian or Alaska Native" },
      { value: "two_or_more", label: "Two or more races" },
      DECLINE,
    ],
  },
  {
    key: "veteran",
    label: "Veteran status",
    options: [{ value: "protected_veteran", label: "I identify as a protected veteran" }, { value: "not_veteran", label: "I'm not a protected veteran" }, DECLINE],
  },
  {
    key: "disability",
    label: "Disability",
    options: [{ value: "yes", label: "Yes, I have a disability (or have had one)" }, { value: "no", label: "No, I don't have a disability" }, DECLINE],
  },
];

export const SURVEY_INTRO =
  "This survey is voluntary and separate from your application. The people reviewing applications never see your answers, which are only counted together to check that hiring is fair. Skipping it, or any question, changes nothing.";

/** Groups smaller than this show as "fewer than 5", so a count can't point at one person. */
export const MIN_GROUP = 5;

/** Keep only known answers; anything else counts as skipped. */
export function cleanSurvey(raw: Record<string, unknown>): Record<SurveyQuestion["key"], string> {
  const out = { gender: "", ethnicity: "", veteran: "", disability: "" };
  for (const q of SURVEY) {
    const v = String(raw[q.key] ?? "");
    if (q.options.some((o) => o.value === v)) out[q.key] = v;
  }
  return out;
}

/** A count as the report shows it: the number, or "fewer than 5" for a small group (0 stays 0). */
export function shownCount(n: number): number | string {
  return n > 0 && n < MIN_GROUP ? `fewer than ${MIN_GROUP}` : n;
}
