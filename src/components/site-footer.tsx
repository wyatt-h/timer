import Link from "next/link";
import { LEGAL, LEGAL_LINKS } from "@/lib/legal";
import { cn } from "@/lib/utils";

/**
 * Links Zoom's Marketplace review expects to find on the app's own domain:
 * documentation, support, privacy policy, and terms of use.
 */
export function SiteFooter({ className }: { className?: string }) {
  return (
    <footer
      className={cn(
        "flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[12px] text-text-subtle",
        className,
      )}
    >
      <span>{LEGAL.productName}</span>
      <nav aria-label="Legal and support" className="flex flex-wrap items-center gap-x-1">
        <Link href="/guide" className="rounded-md px-2 py-2 transition-colors hover:text-violet-dark">
          Product guide
        </Link>
        {LEGAL_LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="rounded-md px-2 py-2 transition-colors hover:text-violet-dark"
          >
            {link.label}
          </Link>
        ))}
      </nav>
    </footer>
  );
}
