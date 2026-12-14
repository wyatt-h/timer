import { afterEach, describe, expect, it, vi } from "vitest";

async function loadConfig(supabaseUrl?: string) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", supabaseUrl ?? "");
  vi.stubEnv("NODE_ENV", "production");
  const mod = await import("../../next.config");
  const rules = await mod.default.headers!();
  return { rules, headers: new Map(rules[0].headers.map((h) => [h.key, h.value])) };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("security headers", () => {
  it("apply to every route, including /zoom and the legal pages", async () => {
    const { rules } = await loadConfig("https://example-ref.supabase.co");
    expect(rules[0].source).toBe("/:path*");
    // The only other rule forbids framing the MCP Connect page.
    expect(rules.slice(1).map((rule) => rule.source)).toEqual(["/oauth/:path*"]);
  });

  it("send HSTS, nosniff, referrer policy, and a Zoom-compatible CSP", async () => {
    const { headers } = await loadConfig("https://example-ref.supabase.co/");
    expect(headers.get("Strict-Transport-Security")).toBe("max-age=63072000; includeSubDomains");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");

    const csp = headers.get("Content-Security-Policy")!;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("connect-src 'self' https://example-ref.supabase.co wss://example-ref.supabase.co");
    // Zoom's client must be able to host the page, and production never allows eval.
    expect(csp).not.toContain("frame-ancestors");
    expect(csp).not.toContain("unsafe-eval");
    expect(headers.has("X-Frame-Options")).toBe(false);
  });

  it("omits the CSP rather than ship one that blocks Supabase when its URL is unknown", async () => {
    const { headers } = await loadConfig();
    expect(headers.has("Content-Security-Policy")).toBe(false);
    expect(headers.get("Strict-Transport-Security")).toBeTruthy();
  });
});
