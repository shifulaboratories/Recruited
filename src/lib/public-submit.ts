import { FormErrors, type PublicPayload } from "@/lib/data/public";
import { parseJson } from "@/lib/json";
import { UserError } from "@/lib/data/errors";
import { MAX_TOTAL_BYTES } from "@/lib/files";
import { clientAddress, overLimit, TOO_MANY, type Route } from "@/lib/data/ratelimit";
import { NOT_CONFIRMED, passesTurnstile } from "@/lib/turnstile";
import { recordError } from "@/lib/data/system";
import { validTimeZone } from "@/lib/ics";
import { readCapped, TOO_LARGE } from "@/lib/body";

/**
 * Read a public form post defensively and turn errors into JSON the form can
 * show. A form with no file questions posts JSON; one with files posts
 * multipart, with the same JSON in a "payload" field and each file under its
 * question id.
 *
 * Two guards run before anything is saved. A post from an address that has
 * sent too many in the last hour gets a 429 (see ratelimit.ts). A post that
 * filled in `trap`, a field people never see, is answered as a success and
 * saved nowhere: a bot learns nothing, and nobody real is ever turned away by
 * it, because only software fills a field it can't see.
 */
export async function handlePublicSubmit(request: Request, route: Route, target: string, run: (p: PublicPayload) => Promise<unknown>) {
  if (await overLimit(request, route, target)) return Response.json({ error: TOO_MANY }, { status: 429 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_TOTAL_BYTES + 1_000_000) return Response.json({ error: "Together the files are over 60 MB. Attach smaller ones." }, { status: 413 });
  let text: string;
  const files: NonNullable<PublicPayload["files"]> = {};
  if ((request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return Response.json({ error: "The form didn't arrive in one piece. Try again." }, { status: 400 });
    }
    text = String(form.get("payload") ?? "");
    for (const [key, value] of form.entries()) {
      if (key === "payload" || typeof value === "string" || !value.size) continue;
      files[key] = { filename: value.name, bytes: new Uint8Array(await value.arrayBuffer()) };
    }
  } else {
    const read = await readCapped(request, 1_600_000);
    if (read === null) return Response.json({ error: TOO_LARGE }, { status: 413 });
    text = read;
  }
  if (text.length > 400_000) return Response.json({ error: TOO_LARGE }, { status: 413 });
  let raw: Record<string, unknown>;
  try {
    raw = parseJson(text) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "The form didn't arrive in one piece. Try again." }, { status: 400 });
  }
  if (typeof raw.trap === "string" && raw.trap.trim()) return Response.json({ ok: true });
  if (route === "apply" && !(await passesTurnstile(typeof raw.turnstile === "string" ? raw.turnstile.slice(0, 4096) : undefined, clientAddress(request))))
    return Response.json({ error: NOT_CONFIRMED }, { status: 400 });
  const answers: Record<string, string> = {};
  if (raw.answers && typeof raw.answers === "object")
    for (const [k, v] of Object.entries(raw.answers as Record<string, unknown>)) if (typeof v === "string") answers[k] = v;
  const payload: PublicPayload = {
    name: typeof raw.name === "string" ? raw.name.slice(0, 200) : undefined,
    email: typeof raw.email === "string" ? raw.email.slice(0, 320) : undefined,
    answers,
    telemetry: raw.telemetry && typeof raw.telemetry === "object" ? (raw.telemetry as Record<string, unknown>) : {},
    recorded: raw.recorded === true,
    durationMs: Number(raw.durationMs) || 0,
    files,
    requestId: typeof raw.requestId === "string" && /^[A-Za-z0-9-]{8,64}$/.test(raw.requestId) ? raw.requestId : undefined,
    timeZone: validTimeZone(raw.timeZone) || undefined,
    ref: typeof raw.ref === "string" && /^[a-z0-9]{4,16}$/.test(raw.ref) ? raw.ref : undefined,
    poolConsent: typeof raw.poolConsent === "boolean" ? raw.poolConsent : undefined,
  };
  try {
    const extra = await run(payload);
    return Response.json({ ok: true, ...(extra && typeof extra === "object" ? extra : {}) });
  } catch (e) {
    if (e instanceof FormErrors) return Response.json({ error: e.message, fields: e.fields }, { status: 422 });
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    await recordError(route, e);
    return Response.json({ error: "Something went wrong on our side. Try again in a moment." }, { status: 500 });
  }
}
