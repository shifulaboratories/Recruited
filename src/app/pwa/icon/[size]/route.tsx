import { ImageResponse } from "next/og";

/**
 * The app's icon as a PNG at the sizes phones and the manifest ask for: the
 * brand's mark (a person on the tile, as in app/icon.svg) drawn at request
 * time, so there's no folder of PNGs to keep in step. ?maskable=1 pads it into
 * the safe zone Android crops to.
 */
const SIZES = new Set([96, 180, 192, 512]);

export async function GET(request: Request, { params }: { params: Promise<{ size: string }> }) {
  const size = Number((await params).size);
  if (!SIZES.has(size)) return new Response("Not found", { status: 404 });
  const maskable = new URL(request.url).searchParams.get("maskable") === "1";
  const u = size / 64;
  const inset = maskable ? size * 0.1 : 0;
  const s = (size - inset * 2) / 64;
  return new ImageResponse(
    (
      <div style={{ width: size, height: size, display: "flex", background: maskable ? "#191A1E" : "transparent", position: "relative" }}>
        <div style={{ position: "absolute", left: inset, top: inset, width: 64 * s, height: 64 * s, borderRadius: maskable ? 0 : 15 * u, background: "#191A1E" }} />
        <div style={{ position: "absolute", left: inset + 24 * s, top: inset + 16 * s, width: 16 * s, height: 16 * s, borderRadius: 999, background: "#F9F9FA" }} />
        <div style={{ position: "absolute", left: inset + 16 * s, top: inset + 37 * s, width: 32 * s, height: 7 * s, borderRadius: 3.5 * s, background: "#F9F9FA" }} />
        <div style={{ position: "absolute", left: inset + 22 * s, top: inset + 47 * s, width: 20 * s, height: 5 * s, borderRadius: 2.5 * s, background: "#F9F9FA", opacity: 0.55 }} />
      </div>
    ),
    { width: size, height: size, headers: { "Cache-Control": "public, max-age=86400" } },
  );
}
