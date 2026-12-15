import type { NextConfig } from "next";

/**
 * Security headers, set here rather than in a middleware so they cost nothing
 * per request and can't be skipped by a route that forgets them.
 *
 * - The CSP allows inline scripts because Next's own bootstrap is inline and a
 *   nonce would need a middleware on every page; what it does shut is script
 *   from anywhere but this origin and Cloudflare Turnstile, framing, plugins
 *   and form posts elsewhere.
 * - Referrer-Policy keeps personal links (/f/<slug>?t=, /status/<token>,
 *   /book/<token>) from leaking to another site through Referer.
 * - Camera and microphone are allowed only on the two pages with a video
 *   answer: the apply page and the screening form.
 * - Strict-Transport-Security in production keeps a browser on https once it
 *   has been there.
 */
const dev = process.env.NODE_ENV !== "production";
const TURNSTILE = "https://challenges.cloudflare.com";

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${TURNSTILE}${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  `connect-src 'self' ${TURNSTILE}`,
  `frame-src ${TURNSTILE}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const common = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // Browsers ignore this over plain http, so a self-hoster on http://localhost is unaffected;
  // over https it stops a first visit being downgraded. Not includeSubDomains: the instance
  // doesn't own its parent domain's other names.
  ...(dev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]),
];

const noDevices = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
const withVideo = "camera=(self), microphone=(self), geolocation=(), payment=(), usb=()";

const nextConfig: NextConfig = {
  // The Docker image builds the standalone server (docker/Dockerfile sets STANDALONE=1);
  // Railway and `npm start` run the ordinary one.
  ...(process.env.STANDALONE ? { output: "standalone" as const } : {}),
  typescript: { ignoreBuildErrors: false },
  serverExternalPackages: ["@prisma/client", "imapflow", "mailparser"],
  poweredByHeader: false,
  // `next dev` would otherwise append its own agent notes to AGENTS.md, which is a
  // symlink to CLAUDE.md: every dev run left the working agreement edited.
  agentRules: false,
  // A fully prefetched page (the next applicant, for J) is reused for 30 seconds,
  // not Next's default five minutes, so a teammate's change shows soon after.
  experimental: { staleTimes: { static: 30 }, agentUpgrade: false },
  async headers() {
    return [
      { source: "/:path*", headers: [...common, { key: "Permissions-Policy", value: noDevices }] },
      // Later entries win for the same header, so these two override the line above.
      { source: "/apply/:path*", headers: [{ key: "Permissions-Policy", value: withVideo }] },
      { source: "/f/:path*", headers: [{ key: "Permissions-Policy", value: withVideo }] },
    ];
  },
};

export default nextConfig;
