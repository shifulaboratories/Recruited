/**
 * A request body as text, read no further than `max` bytes. Public routes
 * take posts from anyone, and request.text() would hold a body of any size in
 * memory before a length check could look at it; a Content-Length header can
 * be left out or lie, so the stream itself is counted. Null when it's longer.
 */
export async function readCapped(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The answer a public form shows when a post is over its size. */
export const TOO_LARGE = "That's more than this form accepts.";
