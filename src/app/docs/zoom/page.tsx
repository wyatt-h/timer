import type { Metadata } from "next";
import Link from "next/link";
import { ContactEmail, LegalPage } from "@/components/legal/legal-page";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Zoom app documentation",
  description: `How to add the ${LEGAL.productName} Zoom app, show a speaker countdown in a meeting, troubleshoot it, and remove it.`,
};

export default function ZoomDocsPage() {
  return (
    <LegalPage
      eyebrow="Documentation"
      title={`${LEGAL.productName} for Zoom`}
      intro={
        <p>
          The {LEGAL.productName}{" "}Zoom app shows your event&apos;s live speaker countdown to everyone
          in a Zoom meeting, as a small timer indicator. Only the person running the timer installs
          the app; participants see the countdown without installing anything.
        </p>
      }
    >
      <nav aria-label="On this page">
        <ul>
          <li><a href="#requirements">Requirements</a></li>
          <li><a href="#add">Adding the app</a></li>
          <li><a href="#use">Using the app</a></li>
          <li><a href="#troubleshooting">Troubleshooting</a></li>
          <li><a href="#remove">Removing the app</a></li>
        </ul>
      </nav>

      <section id="requirements">
        <h2>Requirements</h2>
        <ul>
          <li>Zoom desktop client for Windows or macOS, version 5.17.5 or later (Zoom Apps and dynamic indicators are not available in the web client).</li>
          <li>Zoom Apps enabled for your account (an admin may need to allow it).</li>
          <li>
            A {LEGAL.productName} event. Create one for free at the <Link href="/">home page</Link> — no
            account is needed. The <Link href="/guide">product guide</Link> walks through it.
          </li>
        </ul>
      </section>

      <section id="add">
        <h2>Adding the app</h2>
        <ol>
          <li>Sign in to the Zoom App Marketplace (marketplace.zoom.us) with your Zoom account.</li>
          <li>Search for <strong>{LEGAL.productName}</strong> and open its listing.</li>
          <li>Select <strong>Add</strong>, review the permissions, and select <strong>Allow</strong>.</li>
          <li>
            You are returned to {LEGAL.productName} with a confirmation. The app now appears in the{" "}
            <strong>Apps</strong> tab of your Zoom desktop client.
          </li>
        </ol>
        <p>
          If adding fails or the app does not appear, see{" "}
          <a href="#troubleshooting">Troubleshooting</a>.
        </p>
      </section>

      <section id="use">
        <h2>Using the app</h2>
        <h3>Prerequisites</h3>
        <p>
          A {LEGAL.productName} event with at least one agenda item, opened in its control room in a
          web browser (on any device), and a Zoom meeting or webinar you have joined from the
          desktop client.
        </p>

        <h3>Show the countdown in your meeting</h3>
        <ol>
          <li>
            In the event&apos;s control room on the {LEGAL.productName}{" "}website, find{" "}
            <strong>Zoom code</strong> and select the copy button. (Older events show{" "}
            <strong>Create Zoom code</strong> first.)
          </li>
          <li>In the Zoom meeting, open <strong>Apps</strong> in the toolbar and select <strong>{LEGAL.productName}</strong>.</li>
          <li>Paste the code into <strong>Zoom code</strong> and select <strong>Connect</strong>. The event name and current speaker appear.</li>
          <li>
            Select <strong>Sync to Zoom</strong>. Nothing is shown to the meeting until you do.
          </li>
          <li>
            Start the timer from the control room. The countdown appears for every participant and
            follows pause, resume, time adjustments, speaker changes, and the end of the event.
          </li>
        </ol>

        <h3>Stop showing the countdown</h3>
        <p>
          Select <strong>Stop sharing timer</strong> in the app. To switch events, select{" "}
          <strong>Disconnect</strong> and enter another code.
        </p>

        <h3>Use cases</h3>
        <ul>
          <li><strong>Online conferences and webinars:</strong> every speaker sees how much time they have left without a shared screen.</li>
          <li><strong>Panels:</strong> per-panelist and overall panel time, run by one moderator or producer.</li>
          <li><strong>Hybrid events:</strong>{" "}the same timer runs on the room&apos;s display and in the Zoom meeting at once.</li>
        </ul>

        <h3>What the app can and cannot see</h3>
        <p>
          The app only displays your event&apos;s countdown. It cannot read your meeting&apos;s
          participants, chat, audio, video, or recordings, and it cannot control your timer — the
          control room on the website stays in charge. See the <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </section>

      <section id="troubleshooting">
        <h2>Troubleshooting</h2>
        <ul>
          <li><strong>&ldquo;Browser preview&rdquo;</strong>{" "}— the page was opened in a regular browser. Open it from the Apps tab inside a Zoom meeting.</li>
          <li><strong>&ldquo;Not in a meeting&rdquo;</strong>{" "}— join a meeting or webinar first, then open the app again.</li>
          <li><strong>&ldquo;Client unsupported&rdquo;</strong>{" "}— update the Zoom desktop client to 5.17.5 or later.</li>
          <li><strong>&ldquo;Code not recognised&rdquo;</strong>{" "}— copy the code again from the event&apos;s control room; codes are ten characters (letters and numbers).</li>
          <li><strong>The countdown does not appear</strong> — make sure you selected <strong>Sync to Zoom</strong> and that the timer is running; the indicator appears only while it runs.</li>
          <li><strong>The app is missing from Apps</strong> — confirm it is listed under <em>Manage → Added Apps</em> in the Marketplace, and that your Zoom admin allows Zoom Apps.</li>
        </ul>
        <p>
          Still stuck? Visit <Link href="/support">Support</Link> or email <ContactEmail />.
        </p>
      </section>

      <section id="remove">
        <h2>Removing the app</h2>
        <ol>
          <li>Sign in to the Zoom App Marketplace (marketplace.zoom.us).</li>
          <li>Select <strong>Manage</strong>, then <strong>Added Apps</strong> (or search for {LEGAL.productName}).</li>
          <li>Next to {LEGAL.productName}, select <strong>Remove</strong> and confirm.</li>
        </ol>
        <h3>What happens when you remove it</h3>
        <ul>
          <li>The app disappears from your Zoom client and can no longer show a countdown in your meetings. Any indicator currently showing is removed.</li>
          <li>
            Zoom notifies {LEGAL.productName} that the app was removed. We store no Zoom tokens, user
            IDs, account IDs, or meeting data, so there is no Zoom data to delete; we only record that
            the notice arrived.
          </li>
          <li>
            Your {LEGAL.productName} events are not deleted, because they belong to their event login
            name rather than to your Zoom account, and you can keep using them on the website. To
            delete an event, open its control room and select <strong>Delete this event</strong> and confirm, or email{" "}
            <ContactEmail />.
          </li>
          <li>You can add the app again at any time by following <a href="#add">Adding the app</a>.</li>
        </ul>
      </section>
    </LegalPage>
  );
}
