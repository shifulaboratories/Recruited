/**
 * The privacy notice every apply form shows, from the workspace's own
 * settings. Pure. It says who gets the application, how long it's kept and
 * where to write, and nothing it can't keep: the retention rule it states is
 * the one src/lib/data/privacy.ts enforces.
 */

export const MAX_RETENTION_MONTHS = 120;

export function retentionSentence(months: number): string {
  if (months <= 0) return "They keep it until they delete it.";
  const span = months % 12 === 0 ? `${months / 12} year${months === 12 ? "" : "s"}` : `${months} month${months === 1 ? "" : "s"}`;
  return `They keep it for ${span} after this role closes, then it's deleted, unless they hire you.`;
}

export function privacyNotice(i: { company: string; retentionMonths: number; contactEmail: string }): string {
  const who = i.company.trim() || "the company hiring";
  const ask = i.contactEmail
    ? `To get a copy of what they hold about you, or to have it deleted sooner, email ${i.contactEmail}.`
    : `To get a copy of what they hold about you, or to have it deleted sooner, reply to any email they send you.`;
  return `Your application goes to ${who} and no one else. ${retentionSentence(i.retentionMonths)} ${ask}`;
}

/** The same notice in Spanish or Filipino, for a listing shown in that language. Says exactly what the English one says. */
export function privacyNoticeIn(lang: string, i: { company: string; retentionMonths: number; contactEmail: string }): string {
  const m = i.retentionMonths;
  const years = m % 12 === 0;
  const n = years ? m / 12 : m;
  if (lang === "es") {
    const who = i.company.trim() || "la empresa que contrata";
    const span = years ? `${n} año${n === 1 ? "" : "s"}` : `${n} mes${n === 1 ? "" : "es"}`;
    const keep = m <= 0 ? "La conservan hasta que la borren." : `La conservan ${span} después de que cierre este puesto y luego se borra, a menos que te contraten.`;
    const ask = i.contactEmail
      ? `Para pedir una copia de lo que tienen sobre ti, o para que lo borren antes, escribe a ${i.contactEmail}.`
      : "Para pedir una copia de lo que tienen sobre ti, o para que lo borren antes, responde a cualquier correo que te envíen.";
    return `Tu postulación va a ${who} y a nadie más. ${keep} ${ask}`;
  }
  if (lang === "fil") {
    const who = i.company.trim() ? `sa ${i.company.trim()}` : "sa kumpanyang naghahanap";
    const span = years ? `${n} taon` : `${n} buwan`;
    const keep = m <= 0 ? "Itinatago nila ito hanggang burahin nila." : `Itinatago nila ito nang ${span} pagkasara ng posisyong ito, saka buburahin, maliban kung ma-hire ka.`;
    const ask = i.contactEmail
      ? `Para humingi ng kopya ng hawak nila tungkol sa iyo, o para mabura ito nang mas maaga, mag-email sa ${i.contactEmail}.`
      : "Para humingi ng kopya ng hawak nila tungkol sa iyo, o para mabura ito nang mas maaga, sumagot sa kahit anong email na ipadala nila.";
    return `Mapupunta ang aplikasyon mo ${who} at wala nang iba. ${keep} ${ask}`;
  }
  return privacyNotice(i);
}
