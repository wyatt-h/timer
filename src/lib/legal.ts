/*
 * Every fact the legal and support pages state about who runs the app lives
 * here, so the privacy policy, terms, support page, and Zoom documentation can
 * never disagree with one another — Zoom rejects listings whose developer name
 * differs between pages.
 *
 * `legalTodos()` lists any value still marked TODO; a test keeps it empty so no
 * placeholder can reach a public page.
 */
export const LEGAL = {
  /** The individual developer who operates the app, exactly as registered with Zoom. */
  ownerName: "Zean Huang",
  /** Monitored inbox for privacy requests and support. */
  contactEmail: "zeanhuangskr@gmail.com",
  /** Governing law for the Terms of Use, e.g. "the State of California, USA". */
  governingLaw: "the State of California, United States",
  /** When the current versions of the policy and terms take effect. */
  effectiveDate: "December 4, 2026",
  /** Support coverage, stated with its time zone. */
  supportHours: "Monday to Friday, 9 a.m. to 5 p.m. Pacific Time, excluding U.S. holidays",
  /** Zoom requires a First Response SLA on the support page. */
  firstResponse: "within 2 business days",
  productName: "JLT Timer",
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
