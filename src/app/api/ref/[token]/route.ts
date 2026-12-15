import { FormErrors, submitReference } from "@/lib/data/public";
import { parseJson } from "@/lib/json";
import { UserError } from "@/lib/data/errors";
import { overLimit, TOO_MANY } from "@/lib/data/ratelimit";
import { recordError } from "@/lib/data/system";
import { readCapped, TOO_LARGE } from "@/lib/body";

export const dynamic = "force-dynamic";

/** A referee's answers. Public: the token in the path names the request. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (await overLimit(request, "ref", token)) return Response.json({ error: TOO_MANY }, { status: 429 });
  const text = await readCapped(request, 60_000);
  if (text === null || text.length > 20_000) return Response.json({ error: TOO_LARGE }, { status: 413 });
  let raw: { answers?: Record<string, unknown> };
  try {
    raw = parseJson(text) as { answers?: Record<string, unknown> };
  } catch {
    return Response.json({ error: "The form didn't arrive in one piece. Try again." }, { status: 400 });
  }
  const answers: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw.answers ?? {})) if (typeof v === "string") answers[k] = v;
  try {
    return Response.json(await submitReference(token, answers));
  } catch (e) {
    if (e instanceof FormErrors) return Response.json({ error: e.message, fields: e.fields }, { status: 422 });
    if (e instanceof UserError) return Response.json({ error: e.message }, { status: 400 });
    await recordError("ref", e);
    return Response.json({ error: "Something went wrong on our side. Try again in a moment." }, { status: 500 });
  }
}
