import type { ReactNode } from "react";
import { AppHeader } from "@/components/app-header";
import { SiteFooter } from "@/components/site-footer";
import { BackToZoom } from "@/components/legal/back-to-zoom";
import { LEGAL, contactHref } from "@/lib/legal";

/**
 * Shared frame for the privacy policy, terms, support page, and Zoom
 * documentation: one readable column with large type, so the pages work in a
 * phone browser and in Zoom's narrow side panel alike.
 */
export function LegalPage({
  eyebrow,
  title,
  intro,
  children,
}: {
  eyebrow: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main id="main" className="min-h-svh bg-paper">
      <AppHeader />
      <article className="mx-auto w-[min(720px,calc(100%-2.5rem))] py-12 sm:py-16">
        <BackToZoom />
        <p className="mb-3 text-[12px] font-bold tracking-[0.16em] text-violet-dark uppercase">
          {eyebrow}
        </p>
        <h1 className="text-[clamp(2rem,6vw,3rem)] leading-[1.05] font-semibold tracking-[-0.04em] text-ink">
          {title}
        </h1>
        {intro && <div className="mt-4 text-[16px] leading-relaxed text-text-muted">{intro}</div>}
        <div className="legal-prose mt-10 space-y-8 text-[16px] leading-relaxed text-ink [&_a]:font-medium [&_a]:text-violet-dark [&_a]:underline [&_a]:underline-offset-2 [&_h2]:mb-3 [&_h2]:text-[22px] [&_h2]:font-semibold [&_h2]:tracking-[-0.02em] [&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:text-[17px] [&_h3]:font-semibold [&_li]:mt-1.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_p+p]:mt-3 [&_ul]:list-disc [&_ul]:pl-6 [&_p+ul]:mt-3 [&_p+ol]:mt-3 [&_ul+p]:mt-3 [&_ol+p]:mt-3">
          {children}
        </div>
      </article>
      <SiteFooter className="mx-auto min-h-[62px] w-[min(720px,calc(100%-2.5rem))] border-t border-line" />
    </main>
  );
}

/** The support address as a mailto link (or the placeholder text, if one is ever reintroduced). */
export function ContactEmail() {
  const href = contactHref();
  return href ? <a href={href}>{LEGAL.contactEmail}</a> : <strong>{LEGAL.contactEmail}</strong>;
}
