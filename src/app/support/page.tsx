import type { Metadata } from "next";
import Link from "next/link";
import { ContactEmail, LegalPage } from "@/components/legal/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Support",
  description: `How to get help with ${LEGAL.productName} and its Zoom app, support hours, and response times.`,
};

export default function SupportPage() {
  return (
    <LegalPage
      eyebrow="Help"
      title="Support"
      intro={<p>We&apos;re here to help with {LEGAL.productName}{" "}and its Zoom app.</p>}
    >
      <section>
        <h2>Contact us</h2>
        <ul>
          <li>
            <strong>Email:</strong> <ContactEmail />
          </li>
          <li>
            <strong>Support hours:</strong> {LEGAL.supportHours}
          </li>
          <li>
            <strong>First response:</strong> {LEGAL.firstResponse}. Most messages are answered sooner.
          </li>
        </ul>
        <p>
          To create a support case, email us with a short description of the problem. Please include
          the event login name (never its password), what you expected, what happened instead, your
          browser or Zoom client version, and a screenshot if you can.
        </p>
      </section>

      <section>
        <h2>Self-help</h2>
        <ul>
          <li>
            <Link href="/docs/zoom">Zoom app documentation</Link> — adding, using, troubleshooting, and
            removing the Zoom app.
          </li>
          <li>
            <Link href="/guide">Product guide</Link> — step-by-step lessons and a practice event for
            creating, running, and sharing events.
          </li>
          <li>
            <Link href="/privacy">Privacy Policy</Link> and <Link href="/terms">Terms of Use</Link>.
          </li>
        </ul>
      </section>

      <section>
        <h2>Privacy and data requests</h2>
        <p>
          To ask about or delete data, email <ContactEmail />{" "}with the subject &ldquo;Privacy
          request&rdquo;. See the <Link href="/privacy">Privacy Policy</Link>{" "}for what we store.
        </p>
      </section>
    </LegalPage>
  );
}
