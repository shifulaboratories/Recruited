/**
 * How each kind of message to an applicant should be written, and the mailto
 * link that hands a draft to the person's own email. Pure module.
 */

export const MESSAGE_KINDS = ["SCREENING_INVITE", "INTERVIEW_INVITE", "REJECTION", "OFFER", "OTHER"] as const;
export type MessageKindName = (typeof MESSAGE_KINDS)[number];

export const KIND_LABEL: Record<MessageKindName | "RECEIPT" | "CONFIRMATION" | "REMINDER" | "REPLY", string> = {
  REPLY: "Reply",
  RECEIPT: "Receipt",
  CONFIRMATION: "Booking confirmation",
  REMINDER: "Reminder",
  SCREENING_INVITE: "Screening invite",
  INTERVIEW_INVITE: "Interview invite",
  REJECTION: "Rejection",
  OFFER: "Offer",
  OTHER: "Message",
};

/** What the assistant is told before it writes each kind. */
export const KIND_GUIDANCE: Record<MessageKindName, string[]> = {
  SCREENING_INVITE: [
    "Thank them for applying and name the role.",
    "Put their personal screening link on its own line; it identifies them, so it goes to this person only.",
    "Say how long the form takes and by when you'd like it back, if the person told you.",
    "If the form asks for files, say which ones so they can get them ready.",
  ],
  INTERVIEW_INVITE: [
    "Name the role, the format (video, phone, in person), the length and who they'll meet.",
    "Use the scheduled interview from prep_message for the time, format, length, link and who they'll meet. Where it has a bookingLink instead of a time, give them that link to pick a time themselves. Never invent a time.",
    "Give the time with its time zone, and the applicant's own if you know it.",
    "Say what, if anything, to prepare.",
    "When it's sent from the connected mailbox, a calendar invite for the interview goes with it; save_message takes interview_id when they have more than one round coming.",
  ],
  REJECTION: [
    "Short and kind: thank them, say plainly you're not moving forward, wish them well.",
    "Don't give a reason unless the person asked you to include one. Never mention how their answers were typed, pasted or written: provenance is not a reason to give an applicant.",
    "If they reached an interview, thank them for their time specifically.",
    "No invented promises such as 'we'll keep you on file' unless the person said so.",
  ],
  OFFER: [
    "Only the terms in the recorded offer (prep_message returns the latest version) or that the person gave you: title, pay, start date, hours. Never fill a gap with a plausible number.",
    "Say what happens next and by when you need an answer, if the person said.",
    "Include offer.link: their page to read the terms and accept or decline. It shows the terms only once the version is EXTENDED, so mark it EXTENDED (record_offer offer_id and status) when the email goes.",
  ],
  OTHER: ["Plain, direct, second person. Say why you're writing in the first sentence."],
};

/** A mailto: link that opens the person's own email with the draft filled in. */
export function mailtoLink(to: string, subject: string, body: string): string {
  const q = [subject && `subject=${encodeURIComponent(subject)}`, body && `body=${encodeURIComponent(body)}`].filter(Boolean).join("&");
  return `mailto:${encodeURIComponent(to).replace(/%40/g, "@")}${q ? `?${q}` : ""}`;
}

/**
 * Mail clients cut mailto links somewhere past 2,000 characters. Past this
 * length the app offers copy instead of "Open in email".
 */
export const MAILTO_SAFE_LENGTH = 1800;

/**
 * The application receipt: the one message that goes out without a person
 * saying send, and only when they connected a mailbox and left receipts on.
 * It states a fact (the application arrived) and promises nothing, because no
 * one has read it yet. A person may rewrite it; these four placeholders are
 * all it can use.
 */
export const RECEIPT_PLACEHOLDERS = ["first_name", "job", "company", "sender", "status_link"] as const;
export const DEFAULT_RECEIPT_SUBJECT = "We have your application for {job}";
export const DEFAULT_RECEIPT_BODY = `Hi {first_name},

Thanks for applying for {job} at {company}. This is to confirm your application reached us.

You can see where it stands at any time here: {status_link}

{sender}`;

/**
 * Fill the placeholders. A line whose placeholder has no value is dropped
 * whole, so a receipt with no status link doesn't end in "here: ".
 */
export function renderReceipt(template: string, vars: Record<(typeof RECEIPT_PLACEHOLDERS)[number], string>): string {
  return renderPlaceholders(template, vars);
}

/**
 * The same for any set of placeholders: each key of vars is filled, a line
 * whose known placeholder is empty is dropped, and an unknown one is left as
 * it is.
 */
export function renderPlaceholders(template: string, vars: Record<string, string>): string {
  const known = (key: string) => Object.prototype.hasOwnProperty.call(vars, key);
  return template
    .split("\n")
    .filter((line) => ![...line.matchAll(/\{(\w+)\}/g)].some(([, key]) => known(key) && !vars[key]))
    .join("\n")
    .replace(/\{(\w+)\}/g, (whole, key: string) => (known(key) ? vars[key] : whole))
    .replace(/ +([.,])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The kinds one message to several applicants may be. An offer is one person's terms, so it's written one at a time. */
export const BULK_KINDS = ["SCREENING_INVITE", "INTERVIEW_INVITE", "REJECTION", "OTHER"] as const satisfies readonly MessageKindName[];
/** At most this many applicants in one bulk draft or send. */
export const BULK_LIMIT = 50;

/** What one message to several applicants can fill in per person: the receipt's, plus their own screening form link. */
export const BULK_PLACEHOLDERS = [...RECEIPT_PLACEHOLDERS, "screening_link"] as const;

/** Placeholders a bulk message uses that it can't fill. Those would reach the applicant as braces. */
export function unknownPlaceholders(text: string): string[] {
  const known = BULK_PLACEHOLDERS as readonly string[];
  return Array.from(new Set([...text.matchAll(/\{(\w+)\}/g)].map(([, k]) => k).filter((k) => !known.includes(k))));
}

/** The kinds a template may be: the ones one message can be written to several people as. An offer states one person's terms, so it has none. */
export const TEMPLATE_KINDS = BULK_KINDS;

/**
 * Wording a new workspace can start from, one per common kind. Plain and
 * short, with no promise the person hasn't made: no deadline, no "we'll keep
 * you on file". They're added only when someone asks for them.
 */
export const STARTER_TEMPLATES: { name: string; kind: MessageKindName; subject: string; body: string }[] = [
  {
    name: "Screening invite",
    kind: "SCREENING_INVITE",
    subject: "Next step for {job}",
    body: `Hi {first_name},

Thanks for applying for {job} at {company}. We'd like to learn a bit more before we talk. Please fill in this short form; the link is yours alone:

{screening_link}

{sender}`,
  },
  {
    name: "Interview invite (pick a time)",
    kind: "INTERVIEW_INVITE",
    subject: "Let's talk about {job}",
    body: `Hi {first_name},

Thanks for your answers. We'd like to meet you for {job}. Your page has the times we can do and where to pick one:

{status_link}

{sender}`,
  },
  {
    name: "Rejection",
    kind: "REJECTION",
    subject: "Your application for {job}",
    body: `Hi {first_name},

Thank you for applying for {job} at {company} and for the time you put into it. We've decided not to move forward with your application.

We wish you well with your search.

{sender}`,
  },
  {
    name: "Rejection after an interview",
    kind: "REJECTION",
    subject: "Your application for {job}",
    body: `Hi {first_name},

Thank you for the time you spent talking with us about {job}. It was a hard decision, and we've decided not to move forward.

We're grateful you considered {company}, and we wish you well.

{sender}`,
  },
];

/**
 * The booking confirmation: sent when an applicant picks a time on their
 * booking link, like the receipt (and only while receipts are on), because it
 * states what they just did and promises nothing new. The calendar invite goes
 * with it.
 */
export const CONFIRMATION_SUBJECT = "Confirmed: {title} for {job}";
export const CONFIRMATION_BODY = `Hi {first_name},

You're booked for {title} on {when}.

Where: {where}
With: {with}

The calendar invite is attached. If you need to change the time, reply to this email.

{sender}`;

/**
 * The reminder the day before an interview. It goes out by itself only after
 * the owner turned reminders on, which is their yes to every one; it repeats
 * the time and place already agreed and adds nothing.
 */
export const REMINDER_SUBJECT = "Tomorrow: {title} for {job}";
export const REMINDER_BODY = `Hi {first_name},

A reminder that {title} for {job} at {company} is on {when}.

Where: {where}
With: {with}

If something has come up, reply to this email.

{sender}`;
