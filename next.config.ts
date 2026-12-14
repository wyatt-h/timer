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
    return [
      { source: "/:path*", headers: securityHeaders },
      /*
       * The MCP Connect page grants access to events, so unlike the rest of the
       * site it must never be framed: a framed copy could be used to trick
       * someone into connecting an app they did not choose.
       */
      {
        source: "/oauth/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
  /* OAuth discovery for the MCP connector lives under /api so it is a plain route. */
  async rewrites() {
    return [
      {
        source: "/.well-known/oauth-authorization-server/:path*",
        destination: "/api/oauth/metadata/authorization-server",
      },
      {
        source: "/.well-known/oauth-protected-resource/:path*",
        destination: "/api/oauth/metadata/protected-resource",
      },
    ];
  },
};

export default nextConfig;
