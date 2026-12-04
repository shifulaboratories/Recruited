/**
 * Starters: a role to begin from, for the jobs small teams hire first. Each is a
 * description, a short application form, what makes an A, and the boards the
 * role is usually posted on. Pure, so tools/rules.test.mjs can check every
 * starter's form against the question format.
 *
 * What a starter never carries is anything only the team can know: pay, hours,
 * time zone, the company's name. The description says "Pay and hours: to be
 * set" until someone sets them, and no question is a must-have until the team
 * marks it one (invariant 8: ask, don't invent).
 */
import type { FormQuestion } from "@/lib/forms";

export type Starter = {
  key: string;
  name: string;
  /** One line for the picker. */
  blurb: string;
  title: string;
  employmentType: string;
  workplace: string;
  description: string;
  rubric: string;
  /** Questions in the form format; ids are fixed so a starter's form validates. */
  questions: Partial<FormQuestion>[];
  /** Listings made as drafts alongside the careers page one. */
  boards: string[];
};

const LINKS: Partial<FormQuestion> = { id: "links", label: "A link to your LinkedIn, portfolio or past work", type: "url", required: false };

export const STARTERS: Starter[] = [
  {
    key: "support",
    name: "Customer support",
    blurb: "Answers customers by email and chat.",
    title: "Customer support specialist",
    employmentType: "full_time",
    workplace: "remote",
    description: [
      "## What you'll do",
      "",
      "- Answer customers by email and chat, clearly and kindly",
      "- Solve what you can on the first reply, and hand the rest to the right person with what they need",
      "- Notice the questions that keep coming back, and help us fix the reason",
      "",
      "## What we're looking for",
      "",
      "- You've worked in a support inbox before",
      "- Your written English is clear and warm",
      "",
      "## Pay and hours",
      "",
      "To be set.",
    ].join("\n"),
    rubric: "Writes clearly and kindly in the open answer, has run a support inbox before, and reads the post (the answer is about us, not a template).",
    questions: [
      { id: "support_before", label: "Have you worked in a customer support inbox before?", type: "yes_no", required: true },
      { id: "hard_reply", label: "A customer writes that they were charged twice and they're angry. Write your first reply.", type: "long_text", required: true, maxWords: 150 },
      LINKS,
    ],
    boards: ["onlinejobs_ph", "linkedin"],
  },
  {
    key: "ops_va",
    name: "Operations VA",
    blurb: "Keeps the admin, inbox and calendar running.",
    title: "Operations virtual assistant",
    employmentType: "full_time",
    workplace: "remote",
    description: [
      "## What you'll do",
      "",
      "- Keep the inbox, calendar and shared documents in order",
      "- Follow up on what's waiting, so nothing falls through",
      "- Write down how things are done, so the next person can do them too",
      "",
      "## What we're looking for",
      "",
      "- You've supported a founder or a small team before",
      "- You're organised without being told to be",
      "",
      "## Pay and hours",
      "",
      "To be set.",
    ].join("\n"),
    rubric: "Has supported a founder or small team, names the tools they've used, and the open answer shows how they keep track of things.",
    questions: [
      { id: "supported_before", label: "Have you supported a founder or a small team before?", type: "yes_no", required: true },
      { id: "tools", label: "Which tools do you use every day for this work?", type: "short_text", required: true },
      { id: "keep_track", label: "How do you keep track of ten things that are each waiting on someone else?", type: "long_text", required: true, maxWords: 150 },
      LINKS,
    ],
    boards: ["onlinejobs_ph", "upwork"],
  },
  {
    key: "bookkeeper",
    name: "Bookkeeper",
    blurb: "Keeps the books and closes the month.",
    title: "Bookkeeper",
    employmentType: "part_time",
    workplace: "remote",
    description: [
      "## What you'll do",
      "",
      "- Record income and expenses and reconcile the accounts",
      "- Close the month and send a short summary of where things stand",
      "- Keep receipts and records tidy for the accountant",
      "",
      "## What we're looking for",
      "",
      "- You've kept the books for a small business",
      "- You know the accounting software we use, or one like it",
      "",
      "## Pay and hours",
      "",
      "To be set.",
    ].join("\n"),
    rubric: "Has kept the books for a small business, knows the software, and describes a real reconciliation problem and how they solved it.",
    questions: [
      { id: "books_before", label: "Have you kept the books for a small business before?", type: "yes_no", required: true },
      { id: "software", label: "Which accounting software have you used?", type: "multi_choice", required: true, options: ["QuickBooks", "Xero", "FreshBooks", "Wave", "Something else"] },
      { id: "reconciliation", label: "Tell us about a reconciliation that didn't balance and how you found out why.", type: "long_text", required: true, maxWords: 200 },
    ],
    boards: ["onlinejobs_ph", "upwork"],
  },
  {
    key: "engineer",
    name: "Software engineer",
    blurb: "Builds and ships the product.",
    title: "Software engineer",
    employmentType: "full_time",
    workplace: "remote",
    description: [
      "## What you'll do",
      "",
      "- Build features from the first sketch to production",
      "- Fix what breaks, and make it less likely to break again",
      "- Work closely with the people who use what you build",
      "",
      "## What we're looking for",
      "",
      "- You've shipped software people use",
      "- You can explain a technical decision in plain words",
      "",
      "## Pay and hours",
      "",
      "To be set.",
    ].join("\n"),
    rubric: "Has shipped software people use, links to real work, and explains a decision and its tradeoff plainly.",
    questions: [
      { id: "shipped", label: "Link to something you built that people use, and say what your part was.", type: "long_text", required: true, maxWords: 200 },
      { id: "decision", label: "Describe a technical decision you'd make differently now, and why.", type: "long_text", required: true, maxWords: 200 },
      { id: "github", label: "Your GitHub or portfolio", type: "url", required: false },
    ],
    boards: ["linkedin", "wellfound"],
  },
  {
    key: "sales",
    name: "Sales",
    blurb: "Finds customers and closes deals.",
    title: "Sales representative",
    employmentType: "full_time",
    workplace: "remote",
    description: [
      "## What you'll do",
      "",
      "- Find and reach the customers we're a fit for",
      "- Run the calls, follow up, and close",
      "- Tell us what you hear, so the product and the pitch get better",
      "",
      "## What we're looking for",
      "",
      "- You've carried a target before",
      "- You write a cold email people answer",
      "",
      "## Pay and hours",
      "",
      "To be set.",
    ].join("\n"),
    rubric: "Has carried a target and says how they did against it, and the cold email is short, specific and about the customer.",
    questions: [
      { id: "target_before", label: "Have you carried a sales target before?", type: "yes_no", required: true },
      { id: "against_target", label: "How did you do against your last target?", type: "short_text", required: true },
      { id: "cold_email", label: "Write a short cold email to a company you think we should sell to.", type: "long_text", required: true, maxWords: 150 },
      LINKS,
    ],
    boards: ["linkedin", "indeed"],
  },
];

export function starterByKey(key: string): Starter | undefined {
  return STARTERS.find((s) => s.key === key);
}
