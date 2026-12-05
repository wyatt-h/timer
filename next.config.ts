import type { NextConfig } from "next";

/*
 * One set of security headers for every route. Zoom requires them on the app's
 * Home URL (/zoom), and Marketplace review checks the rest of the site too —
 * the privacy, terms, support, and docs pages open inside Zoom's in-client
 * browser as well.
 *
 * Framing is deliberately not restricted — Zoom's client must be able to embed
 * these pages — so no `frame-ancestors` or `X-Frame-Options` is sent.
 */
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");

/** Supabase REST and Realtime share a hostname; Realtime needs the wss scheme. */
const supabaseSources = supabaseUrl
  ? [supabaseUrl, supabaseUrl.replace(/^https:/, "wss:")]
  : [];

const contentSecurityPolicy = [
  "default-src 'self'",
  // Next.js inlines its bootstrap; dev additionally needs eval for hot reload.
  `script-src 'self' 'unsafe-inline'${
    process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""
  }`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  ["connect-src 'self'", ...supabaseSources].join(" "),
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export const securityHeaders = [
  /*
   * Only sent when the Supabase origin is known at build time. A policy written
   * without it would compile happily and then block every timer lookup at
   * runtime, which is a worse outcome than sending no policy at all.
   */
  ...(supabaseSources.length
    ? [{ key: "Content-Security-Policy", value: contentSecurityPolicy }]
    : []),
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Nothing here records audio, video, or location. Fullscreen and wake lock stay allowed.
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
