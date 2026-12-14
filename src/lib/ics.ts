/**
 * Calendar invites (RFC 5545). Pure: one VEVENT for one interview, which a
 * mail client shows as an invite and a calendar adds in the reader's own time
 * zone. Times are written in UTC, so no time-zone tables are needed.
 *
 * The UID is the interview's, so a second invite for the same interview (after
 * a new time) updates the event instead of adding another; SEQUENCE says which
 * is newer.
 */

export type IcsEvent = {
  uid: string;
  start: Date;
  durationMin: number;
  title: string;
  description?: string;
  location?: string;
  organizer?: { name: string; email: string };
  attendee?: { name: string; email: string };
  /** REQUEST for an invite sent by mail, PUBLISH for a file someone downloads. */
  method?: "REQUEST" | "PUBLISH" | "CANCEL";
  sequence?: number;
  stamp?: Date;
};

/** The default length when an interview has none: long enough to block the time. */
export const DEFAULT_MINUTES = 30;

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Escape a TEXT value: backslash, semicolon, comma and newlines. */
export function escapeText(s: string) {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Fold a content line at 75 octets, continuing with a space, without splitting a UTF-8 character. */
export function fold(line: string) {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

/** A name in a parameter: quoted, with characters a quoted value can't hold removed. */
const cn = (name: string) => `"${name.replace(/["\r\n]/g, "")}"`;

export function interviewIcs(e: IcsEvent): string {
  const method = e.method ?? "PUBLISH";
  const end = new Date(e.start.getTime() + (e.durationMin || DEFAULT_MINUTES) * 60_000);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//recruited.tools//Recruited//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:${e.uid}`,
    `DTSTAMP:${stamp(e.stamp ?? new Date())}`,
    `DTSTART:${stamp(e.start)}`,
    `DTEND:${stamp(end)}`,
    `SEQUENCE:${e.sequence ?? 0}`,
    `SUMMARY:${escapeText(e.title)}`,
    e.description ? `DESCRIPTION:${escapeText(e.description)}` : "",
    e.location ? `LOCATION:${escapeText(e.location)}` : "",
    e.location && /^https?:\/\//.test(e.location) ? `URL:${e.location}` : "",
    e.organizer ? `ORGANIZER;CN=${cn(e.organizer.name || e.organizer.email)}:mailto:${e.organizer.email}` : "",
    e.attendee ? `ATTENDEE;CN=${cn(e.attendee.name || e.attendee.email)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${e.attendee.email}` : "",
    `STATUS:${method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`,
    "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean);
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** An IANA time zone name the runtime knows, or "" for anything else. */
export function validTimeZone(tz: unknown): string {
  if (typeof tz !== "string" || !tz || tz.length > 64 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(tz)) return "";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "";
  }
}

/**
 * A time as an applicant reads it in an email: in their own zone when the
 * browser told us it, otherwise in UTC and saying so. The invite attached
 * beside it shows the right local time either way.
 */
export function readableTime(at: Date, timeZone: string, durationMin?: number | null): string {
  let zone = timeZone || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    zone = "UTC";
  }
  const f = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: zone, ...o }).format(d);
  const day = f(at, { weekday: "long", month: "long", day: "numeric" });
  const start = f(at, { hour: "numeric", minute: "2-digit" });
  const end = durationMin ? ` to ${f(new Date(at.getTime() + durationMin * 60_000), { hour: "numeric", minute: "2-digit" })}` : "";
  return `${day}, ${start}${end} (${zone.replace(/_/g, " ")})`;
}

/** The UTC instant of hour:00 on the given local date (YYYY-MM-DD) in timeZone. */
function localToUtc(date: string, hour: number, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, hour, 0);
  // How far the zone is from UTC at that moment, read back through Intl.
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(guess))
      .map((p) => [p.type, p.value]),
  );
  const shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute));
  return new Date(guess - (shown - guess));
}

/**
 * The next 9:00 in the morning where the applicant is (UTC when their zone
 * isn't known): today's if it's still ahead by at least ten minutes, else
 * tomorrow's. For "send it in the morning, their time".
 */
export function nextMorning(timeZone: string, now = new Date(), hour = 9): Date {
  const zone = validTimeZone(timeZone) || "UTC";
  const day = (t: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
  const today = localToUtc(day(now), hour, zone);
  if (today.getTime() - now.getTime() >= 10 * 60_000) return today;
  return localToUtc(day(new Date(now.getTime() + 24 * 3600_000)), hour, zone);
}
