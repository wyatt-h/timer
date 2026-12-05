/*
 * Every fact the legal and support pages state about who runs Timer lives here,
 * so the privacy policy, terms, support page, and Zoom documentation can never
 * disagree with one another — Zoom rejects listings whose company name differs
 * between pages.
 *
 * Values still marked TODO must be filled in by the owner before the app is
 * submitted for Marketplace review. `legalTodos()` lists them so a test (and a
 * reviewer of this file) can see at a glance what is outstanding.
 */
export const LEGAL = {
  /** The person or company that operates Timer, exactly as registered with Zoom. */
  ownerName: "TODO: legal owner or company name",
  /** Monitored inbox for privacy requests and support. */
  contactEmail: "TODO: contact email",
  /** Governing law for the Terms of Use, e.g. "the State of California, USA". */
  governingLaw: "TODO: governing law jurisdiction",
  /** When the current versions of the policy and terms take effect. */
  effectiveDate: "December 4, 2026",
  /** Support coverage, stated with its time zone. */
  supportHours: "TODO: support hours with time zone (e.g. Monday to Friday, 9 a.m. to 5 p.m. Pacific Time)",
  /** Zoom requires a First Response SLA on the support page. */
  firstResponse: "within 2 business days",
  productName: "Timer",
} as const;

export const LEGAL_LINKS = [
  { href: "/docs/zoom", label: "Zoom app docs" },
  { href: "/support", label: "Support" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
] as const;

export function legalTodos() {
  return Object.entries(LEGAL)
    .filter(([, value]) => value.startsWith("TODO"))
    .map(([key]) => key);
}

/** `mailto:` link, or null while the address is still a placeholder. */
export function contactHref() {
  return LEGAL.contactEmail.startsWith("TODO") ? null : `mailto:${LEGAL.contactEmail}`;
}
