import type { Metadata } from "next";
import Link from "next/link";
import { ContactEmail, LegalPage } from "@/components/legal/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: `What ${LEGAL.productName} and its Zoom app collect, why, how long it is kept, and how to delete it.`,
};

export default function PrivacyPage() {
  return (
    <LegalPage
      eyebrow={`Effective ${LEGAL.effectiveDate}`}
      title="Privacy Policy"
      intro={
        <p>
          This policy explains what {LEGAL.productName} (the web app and its Zoom app) collects,
          how it is used, how long it is kept, and how you can have it deleted.{" "}
          {LEGAL.productName}{" "}is operated by <strong>{LEGAL.ownerName}</strong>, an individual developer{" "}(&ldquo;we&rdquo;,
          &ldquo;us&rdquo;).
        </p>
      }
    >
      <section>
        <h2>The short version</h2>
        <ul>
          <li>There are no user accounts. Each event is opened with its own login name and password.</li>
          <li>We store only what you type into an event: its title, date, agenda, speaker names, and timer state.</li>
          <li>
            The Zoom app reads nothing about you, your meeting, or its participants. We do not store
            Zoom access or refresh tokens.
          </li>
          <li>We do not sell data, show ads, or use analytics or tracking cookies.</li>
        </ul>
      </section>

      <section>
        <h2>What we collect</h2>
        <h3>Event data you enter</h3>
        <p>When you create or edit an event, we store in our database (hosted by Supabase):</p>
        <ul>
          <li>the event title, date, and status;</li>
          <li>agenda items, speaker and panelist names, durations, and sound settings;</li>
          <li>the live timer state (running, paused, remaining time);</li>
          <li>the event login name you choose, and a salted hash of its password (never the password itself);</li>
          <li>
            random access codes for that event: the audience-view link, the Zoom pairing code, and
            any invitation links you create (invitations are stored only as hashes).
          </li>
        </ul>
        <p>
          Speaker names are whatever you choose to enter. Please enter only names the speakers are
          comfortable having shown on screen.
        </p>

        <h3>Security records</h3>
        <ul>
          <li>
            <strong>Sign-in sessions.</strong> When you open an event, we set a secure, HTTP-only
            cookie and store a hash of its session token so the server can recognize you.
          </li>
          <li>
            <strong>Rate-limit records.</strong> To slow down password guessing and abuse, we record
            sign-in, event-creation, and invitation attempts as keyed hashes of the login name and
            your network address. Neither the name nor the address can be recovered from these
            records.
          </li>
        </ul>

        <h3>On your device</h3>
        <p>
          Your browser keeps a local copy of events you have opened (so an edit survives a brief
          network loss), your language preference, and, in the Zoom app, the last pairing code you
          entered. This stays in your browser&apos;s storage and you can clear it at any time.
        </p>

        <h3>From Zoom</h3>
        <p>
          The Zoom app runs inside the Zoom client and uses the Zoom Apps SDK only to check which
          features your Zoom client supports and to show, update, and remove the timer indicator
          in your meeting. It does not read your name, email, meeting ID, participant list,
          recordings, chat, or any other meeting content, and it never calls Zoom&apos;s REST APIs.
        </p>
        <p>
          When you add the app, Zoom sends us a one-time authorization code. We exchange it once to
          complete the installation and then discard the resulting access and refresh tokens; they
          are never written to our database or logs. We store no Zoom user ID or account ID.
        </p>

        <h3>Hosting logs</h3>
        <p>
          Our hosting providers (Vercel for the website, Supabase for the database) keep standard,
          short-lived server logs such as request times and IP addresses for security and
          reliability, under their own retention policies.
        </p>
      </section>

      <section>
        <h2>How we use it</h2>
        <p>
          Only to run the timer: to save and show your event, keep every controller and audience
          screen in sync, publish the countdown to your Zoom meeting when you press{" "}
          <em>Sync to Zoom</em>, protect events from unauthorized access, and answer your support
          requests. We do not use it for advertising, profiling, or training machine-learning models.
        </p>
      </section>

      <section>
        <h2>Who can see it</h2>
        <ul>
          <li>Anyone with the event&apos;s login name and password, or a valid invitation link, can view and edit it.</li>
          <li>Anyone with the audience link or the Zoom pairing code can view its agenda, speaker names, and countdown, but not change them.</li>
          <li>
            Our service providers process it on our behalf: Supabase (database) and Vercel (hosting).
            Both encrypt data in transit (TLS 1.2 or higher) and at rest.
          </li>
          <li>We disclose data to others only if required by law.</li>
        </ul>
      </section>

      <section>
        <h2>How long we keep it</h2>
        <ul>
          <li><strong>Events</strong> are kept until you delete them from the control room, or until you ask us to delete them.</li>
          <li><strong>Sign-in sessions</strong>{" "}expire after 30 days, or immediately when you sign out or change the event&apos;s password.</li>
          <li><strong>Invitation links</strong> expire after 24 hours.</li>
          <li>
            <strong>Rate-limit records</strong> older than two hours are pruned automatically each
            time a new attempt is checked; they contain only the keyed hashes described above.
          </li>
          <li><strong>Zoom tokens</strong> are never kept.</li>
        </ul>
      </section>

      <section>
        <h2>Removing the Zoom app</h2>
        <p>
          You can remove the app at any time from the Zoom App Marketplace (
          <em>Manage → Added Apps → Remove</em>). Zoom then notifies us. Because we hold no data tied
          to your Zoom user or account, there is nothing Zoom-related to delete; we record only that
          the removal notice was received. Removing the app does not delete your events, because
          they belong to their login name, not to a Zoom account. Delete an event from its control
          room, or contact us, to remove it. See the <Link href="/docs/zoom">Zoom app documentation</Link>{" "}
          for step-by-step instructions.
        </p>
      </section>

      <section>
        <h2>Your rights</h2>
        <p>
          Depending on where you live (for example under the GDPR or CCPA), you may have the right
          to access, correct, export, or delete personal data about you, to object to or restrict its
          processing, and to complain to your local data-protection authority. Anyone who can open an
          event can view, correct, or delete it directly from its control room. For anything else,
          including a request about your name in someone else&apos;s event, email <ContactEmail />.
          We will respond within 30 days and may need to confirm you control the event.
        </p>
      </section>

      <section>
        <h2>Children</h2>
        <p>{LEGAL.productName}{" "}is not directed to children under 13, and we do not knowingly collect their data.</p>
      </section>

      <section>
        <h2>Changes</h2>
        <p>
          If we change this policy, we will update the effective date above. Significant changes will
          be noted on this page before they take effect.
        </p>
      </section>

      <section>
        <h2>Contact</h2>
        <p>
          {LEGAL.ownerName} — <ContactEmail />
        </p>
      </section>
    </LegalPage>
  );
}
