import { cookies } from "next/headers";

/**
 * Blind review: while ranking, show each applicant as "Applicant 7Q2F"
 * instead of their name, and keep their photo-free avatar, email, phone and
 * links off the screen. A display preference for this browser, like the
 * theme: a cookie, no column and no tool. It hides who they are, not what
 * they wrote; an answer or a file can still name them.
 */
export const BLIND_COOKIE = "rt-blind";

export async function isBlind() {
  return (await cookies()).get(BLIND_COOKIE)?.value === "1";
}

/** A stable stand-in for one application: the same applicant reads the same everywhere. */
export function maskedName(applicationId: string) {
  return `Applicant ${applicationId.slice(-4).toUpperCase()}`;
}
