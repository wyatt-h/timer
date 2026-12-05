import type { Metadata } from "next";
import Link from "next/link";
import { ContactEmail, LegalPage } from "@/components/legal/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Terms of Use",
  description: `The terms for using ${LEGAL.productName} and its Zoom app.`,
};

export default function TermsPage() {
  const owner = LEGAL.ownerName;
  return (
    <LegalPage
      eyebrow={`Effective ${LEGAL.effectiveDate}`}
      title="Terms of Use"
      intro={
        <p>
          These terms govern your use of {LEGAL.productName}, including the website and the{" "}
          {LEGAL.productName}{" "}Zoom app (together, the &ldquo;Service&rdquo;), operated by{" "}
          <strong>{owner}</strong>, an individual developer{" "}(&ldquo;we&rdquo;, &ldquo;us&rdquo;). By using the Service you
          agree to these terms.
        </p>
      }
    >
      <section>
        <h2>1. The Service</h2>
        <p>
          {LEGAL.productName} lets you build an event agenda, run a countdown for each speaker or
          panel, share a read-only audience view, and show the countdown in a Zoom meeting. The
          Service is currently provided free of charge.
        </p>
      </section>

      <section>
        <h2>2. Your events and access</h2>
        <ul>
          <li>
            Each event is protected by a login name and password you choose. Keep them confidential:
            anyone who has them, or a valid invitation link, can view, edit, or delete the event.
          </li>
          <li>Anyone with an event&apos;s audience link or Zoom pairing code can view its agenda and countdown.</li>
          <li>You are responsible for the content you enter, and for having permission to show speakers&apos; names.</li>
        </ul>
      </section>

      <section>
        <h2>3. Acceptable use</h2>
        <p>You agree not to:</p>
        <ul>
          <li>use the Service for anything unlawful, or to display content that is harmful, harassing, or infringing;</li>
          <li>try to access events you are not authorized to open, or guess passwords or codes;</li>
          <li>disrupt, overload, scan, or reverse-engineer the Service, or bypass its security or rate limits;</li>
          <li>resell the Service or use it to build a competing product.</li>
        </ul>
      </section>

      <section>
        <h2>4. Zoom</h2>
        <p>
          The Zoom app works only inside Zoom and is subject to Zoom&apos;s own terms of service.
          Zoom is not responsible for {LEGAL.productName}. You can remove the app at any time; see
          the <Link href="/docs/zoom">Zoom app documentation</Link>.
        </p>
      </section>

      <section>
        <h2>5. Your content and our rights</h2>
        <p>
          You keep ownership of everything you enter. You give us a limited licence to store and
          display it only as needed to run the Service for you. We own the Service itself, its
          software, and its design. Our handling of personal data is described in the{" "}
          <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </section>

      <section>
        <h2>6. Availability and changes</h2>
        <p>
          We aim to keep the Service running, but we do not guarantee it will be uninterrupted or
          error-free. Keep a backup plan for time-critical events. We may change, suspend, or
          discontinue features, and may suspend access that violates these terms.
        </p>
      </section>

      <section>
        <h2>7. Disclaimer</h2>
        <p>
          The Service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;, without
          warranties of any kind, express or implied, including merchantability, fitness for a
          particular purpose, and non-infringement, to the extent permitted by law.
        </p>
      </section>

      <section>
        <h2>8. Limitation of liability</h2>
        <p>
          To the extent permitted by law, {owner} is not liable for any indirect, incidental,
          special, consequential, or punitive damages, or for lost profits, data, or goodwill,
          arising from your use of the Service. Our total liability for any claim is limited to
          US$100.
        </p>
      </section>

      <section>
        <h2>9. Ending use</h2>
        <p>
          You may stop using the Service at any time by deleting your events and removing the Zoom
          app. Sections 5, 7, 8, and 10 continue to apply after you stop.
        </p>
      </section>

      <section>
        <h2>10. Governing law</h2>
        <p>These terms are governed by the laws of {LEGAL.governingLaw}, without regard to conflict-of-law rules.</p>
      </section>

      <section>
        <h2>11. Changes to these terms</h2>
        <p>
          We may update these terms. We will change the effective date above, and continued use after
          an update means you accept it.
        </p>
      </section>

      <section>
        <h2>12. Contact</h2>
        <p>
          {owner} — <ContactEmail />
        </p>
      </section>
    </LegalPage>
  );
}
