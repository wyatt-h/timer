# Timer

Timer is a focused event timer for single speakers and multi-speaker panels. An administrator controls the active timer while any number of speaker views follow along through one shareable link.

## What is included

- Independent events: no teams, no accounts, no workspace to belong to
- Per-event access: a lowercase event login name and a password of at least six characters
- Reusable, 24-hour invitation links that open an event without exposing its password
- Event builder, reachable straight from the home screen
- Edit existing events at any time
- CSV batch import for one or multiple events
- Single-speaker and panel agenda items, identified by speaker name
- Independent panel-total and per-speaker timing
- Configurable default panelist duration
- Start, pause, reset, skip, and time-adjustment controls
- Draft-and-save editing for upcoming live agenda items, with drag-to-reorder and conflict notice
- Focus mode for the live console
- Compact live control room with a wall clock and a visible cloud save state
- Fullscreen speaker view
- Zoom App that publishes the live speaker countdown to every meeting participant
- Cloud synchronization by polling: a controller device picks up another device's committed changes within about a second
- Atomic, versioned event writes through server-only route handlers
- Supabase schema, indexes, triggers, and Row Level Security
- Offline cache so a temporary network loss does not lose an edit
- Responsive, accessible interface designed for phones through presentation displays

## How access works

There are no user accounts and no teams. **An event is an independent resource
opened with its lowercase login name and password.** Both are chosen when the
event is created. The login name is globally unique and remains stable when the
event's visible title changes.

- **Create an event** asks for nothing up front. A lowercase login name and a
  password of at least six characters are chosen in the builder.
- **Open an event** on another device needs the login name and password. Login names are
  matched without regard to capitalization or repeated spaces.
- A signed-in device can create a **reusable invitation link**. It expires after
  24 hours, can open the event on multiple devices, and can be revoked at any time.
  Opening it creates the recipient's normal event session and remembers the event
  under **On this device**. Creating a replacement revokes the older link.
- A controller signed in to one event cannot see, read, or change another. Every
  request proves a session for the exact event it names.
- Signing in sets an HTTP-only, `SameSite=Lax`, `Secure`-in-production cookie
  named after the event, with a **30-day** lifetime that slides forward on use. A
  browser therefore signs in once per event and comes back to it after a restart
  without signing in again. Several events can be open in the same browser at
  once, and signing out of one leaves the others alone.
- **The browser never stores a password or a session token.** What is kept
  locally is an offline cache of the event and a list of event ids and display names
  this device has opened, both in `localStorage`, plus a per-tab
  outbox in `sessionStorage` holding any edit the server has not yet confirmed. The
  event list is a convenience, never an authorization: no endpoint returns a
  directory of events, and every entry is re-checked against its own session.
- There is **no recovery code or email reset flow**. A device with a live session
  can change or delete the event. If every session and the password are lost, create
  a new event.
- **Speaker links stay anonymous and read-only** through an unguessable viewer
  token, and the **Zoom App stays anonymous and read-only** through a pairing
  code. Neither needs controller credentials.
- The underlying tables are **not publicly writable**. Credential, session, and
  rate-limit rows are unreachable by the browser's `anon` key entirely; every
  controller write goes through a server-side route handler that validates the
  session first and then calls a transactional database function.
- Sessions end on sign-out, on a password change, and when the 30 days lapse. A
  password change replaces the secret, retires every
  other session and issues this device's replacement **in one database
  transaction**, so it cannot half-apply.
- **An expired session is not a deleted event.** A 401 or 403 asks for the password
  again and keeps the cached event and any unsaved edit exactly where they are;
  signing back in resumes them against whatever the server now holds, still under
  optimistic concurrency. Local data is cleared only on a confirmed deletion, a
  confirmed 404, or an explicit sign-out.

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Creating or opening an event needs Supabase
configured, including the server-only service-role key — an event exists in the
database, not in the browser.

Once an event has been opened on a device, `localStorage` acts as an offline cache
of what the server has acknowledged, and the tab's `sessionStorage` holds an outbox
for what it has not. The control room keeps working through a network loss, shows
**Offline** rather than **Saved**, survives a reload with the unsaved edit intact,
and sends it when the connection returns.

Separate devices stay in step by polling: a controller re-reads its authenticated
endpoint about once a second while the tab is visible, backing off while hidden and
reconciling immediately on return. Tabs on the *same* device also use a browser-local
`BroadcastChannel`, which saves a round trip.

### Two controllers at once

Every authorized controller is editable — there is no ownership, no lease and no
read-only mode. Each save carries the version it started from, so the first one
wins and the second is refused with a 409 carrying the state that won; that
controller keeps its own edit on screen and chooses **Use the other version** or
**Keep my changes**, which rewrites it on top of the version that exists now.

Both choices read the server before they change anything, and the timer controls
stay live while they do — freezing the show to settle a naming conflict would be
worse than the conflict. So each choice is guarded: only one runs at a time,
**Use the other version** discards only the exact edit that was on screen when it
was chosen (if something changed meanwhile it asks again, having discarded
nothing), and **Keep my changes** keeps whatever is unsaved at the moment it
applies, including an edit made while it was loading.

Two tabs of one browser are two controllers by that definition, which is why the
outbox is per tab. The tradeoff is deliberate and worth stating: `sessionStorage`
survives a reload but not closing the tab, so an edit that never reached the server
dies with its tab. The autosave debounce is a fraction of a second, so the window is
small, and the alternative was a cross-tab coordination protocol for a rare case the
version check already handles.

**No browser ever publishes state.** Every screen reads. There is no Supabase
Realtime channel in the client, because a public Broadcast channel is one that
anybody holding a speaker link could also publish on — which would let them push
a fabricated timer to every screen watching.

## Connect Supabase

1. Create a Supabase project.
2. Apply every SQL file in `supabase/migrations` in filename order. Prefer
   `supabase db push`; see `docs/event-controller-auth-migration.md` for the
   preflight and validation SQL.
3. Copy `.env.example` to `.env.local`.
4. Add the project URL, the public anonymous key, and `SUPABASE_SERVICE_ROLE_KEY`.

`SUPABASE_SERVICE_ROLE_KEY` must never carry the `NEXT_PUBLIC_` prefix. It is
read only by the `/api` route handlers, through a module marked `server-only`, so
importing it from a client component is a build error rather than a leaked secret.

**Apply migrations before deploying code that depends on them.** The controller
routes call database functions that do not exist until the migration has run.

### Teams and email sign-in are gone

Earlier versions scoped events to a team and required a Supabase user to own one.
Both are removed: `teams`, `team_members`, `team_role`, `events.team_id`,
`events.created_by`, the membership functions and the `/login` and `/auth/callback`
routes no longer exist. The historical migrations still create that schema, because
that is what happened; the controller-auth migration removes it.

There is no compatibility path for team-based events, and the migration refuses to
run while any legacy event row exists rather than orphaning it. See
`docs/event-controller-auth-migration.md`.


## MCP connector

Timer is also a remote MCP server at `/api/mcp`, so Claude (or any MCP client)
can run events through chat: create and edit events and agendas, sign in, run
the live timer, and fetch the speaker view link, Zoom code and invite links.

**Connect:** in Claude, add a custom connector with the URL
`https://<your-domain>/api/mcp`. Claude opens the Connect page, which is one
click; signing in to events there is optional. The connector can also sign in
to an event, or create one, from the chat.

**How access works:** the connector is an OAuth 2.1 public client (dynamic
registration, PKCE S256, rotating refresh tokens). A connection holds events
only through their login name and password, and each event it holds is an
ordinary row in `event_sessions`. So connector access follows the browser's
rules: it slides forward on use, lapses after 30 idle days, and ends when the
event's password changes. Tokens, codes and sessions are stored only as SHA-256
digests. The Connect page refuses to be framed.

**Tools:** `list_events`, `check_login_name`, `create_event`,
`import_events_csv`, `sign_in`, `sign_out`, `change_password`, `get_event`,
`update_event`, `delete_event`, `add_speaker`, `add_panel`, `set_agenda`,
`update_agenda_item`, `remove_agenda_item`, `move_agenda_item`, `add_panelist`,
`update_panelist`, `remove_panelist`, `get_timer_status`, `start_event`,
`start_timer`, `pause_timer`, `next_part`, `previous_part`, `next_agenda_item`,
`jump_to`, `adjust_time`, `reset_current`, `end_event`, `set_sound`,
`get_share_links`, `create_invite_link`, `revoke_invite_link`.

Timer actions use the same functions as the control room
(`src/lib/timer-actions.ts`) and save with the event's version. If another
device saved first, the action is applied again on top of that save.

**Deploy:** apply `supabase/migrations/20261213000000_mcp_connector.sql` before
deploying the code that uses it.

## CSV event import

Use **Import from CSV** on the home screen. A file can contain one event or several events grouped by `event_name`. Rows sharing an `item_order` value become a single agenda item, which is how a panel's panelists are grouped — without `item_order`, every row becomes its own item. Agenda items have no titles; they are identified by their speakers. Download `public/event-import-template.csv` for the supported columns and an example containing both a single speaker and a panel.

Every imported event is independent, so each one needs a login name and password
before it can exist. The import asks once for a shared password and lets the
operator choose a distinct lowercase login name for every event. Each event gets
its own id, credential record, password hash, and session.

## Deploy to Vercel

Import the GitHub repository into Vercel and add:

- `NEXT_PUBLIC_SITE_URL`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` — server-only, for Production and Preview
- `ZOOM_CLIENT_ID`, `ZOOM_CLIENT_SECRET`, `ZOOM_REDIRECT_URI` — Zoom production OAuth credentials
- `ZOOM_WEBHOOK_SECRET_TOKEN` — server-only, the Zoom app's Secret Token for `/api/zoom/webhook`

Set `NEXT_PUBLIC_SITE_URL` to the production URL, `https://timer.leadership1-jl.com`,
and `ZOOM_REDIRECT_URI` to `https://timer.leadership1-jl.com/api/zoom/callback`. Vercel detects the Next.js application automatically.

Apply the database migration **before** the deployment that needs it. The
controller routes call database functions that do not exist beforehand, so
deploying first makes every create, sign-in, and save fail until the migration
lands. `docs/event-controller-auth-migration.md` has the preflight SQL, the exact
filename, the validation SQL, a smoke test, and rollback guidance.

**Environment variables are read at build and boot, not on demand.** Adding or
changing one has no effect on the running deployment — redeploy afterwards.

Vercel installs with `npm ci`, so every `resolved` URL in `package-lock.json` must point at `registry.npmjs.org`. Installing behind an internal registry mirror writes that mirror's hostname into the lock file, and the build then fails with `ENOTFOUND`. Rewrite the host and keep the integrity hash, which is the publish-time hash either way.

## Data model

```text
events
  ├── agenda_items ── speakers
  ├── event_runtime
  ├── event_access ── event_sessions
  └── event_invites
```

Eight tables, and no team among them. An event is owned by its `event_access`
record and by nothing else; a row in `event_sessions` grants access to exactly one
event. `events` carries no `team_id` and no `created_by`, and no event table
references `auth.users`.

`events.version` carries optimistic concurrency: a save supplies the version it
last read, the write increments it only on a match, and a mismatch returns 409 so a
second device's work is never silently overwritten.

`event_access`, `event_sessions`, `event_invites` and `event_auth_attempts` have Row Level Security
enabled, no policies, and every privilege revoked from `anon` and `authenticated` —
the browser cannot reach a credential, a session or a rate-limit row at all.
`events`, `agenda_items`, `speakers` and `event_runtime` are the same: RLS on, no
policies. Controller writes go through `create_controller_event`,
`replace_controller_event` and `delete_controller_event`, which are granted to
`service_role` alone and each replace an event and its children in one transaction.
Password changes go through `change_controller_password` for the same reason.

`event_runtime.remaining_seconds` and `panel_remaining_seconds` accept negative
values within ±86400, because a countdown does not stop at zero. Overtime persists,
reloads, synchronises across devices, and reaches speaker and Zoom screens as the
negative number it is.

Public speaker-view data is exposed only through an unguessable viewer token and a
narrow security-definer function; an event also carries an optional `zoom_token`
read through a second function of the same shape. Both remain executable by `anon`,
return no team field, and need no team join.

## Zoom App

The Zoom App at `/zoom` publishes the current countdown as a timer-only Zoom
**Dynamic Indicator**, so the compact indicator shows the remaining time rather
than a speaker label. Every participant sees it without installing anything. Only
the operator installs the app. The application and its Supabase data remain
authoritative; the Zoom page never writes to them.

Production runs at `https://timer.leadership1-jl.com`. Every URL below is derived
from `NEXT_PUBLIC_SITE_URL` and `ZOOM_REDIRECT_URI`; nothing in code hard-codes the
domain.

### OAuth and data

The app is a user-managed General App that uses Zoom's standard OAuth install.
`GET /api/zoom/callback` exchanges Zoom's one-time code with `ZOOM_CLIENT_ID` and
`ZOOM_CLIENT_SECRET`, then **discards the access and refresh tokens** — the timer
uses only the in-client Zoom Apps SDK and never calls Zoom's REST API — and
redirects the installer to `/zoom?installation=complete|denied|failed`.

Nothing is stored against a Zoom user or account: no tokens, user IDs, account IDs,
or meeting data. `events.zoom_token` is a pairing code owned by a Timer event, not
by a Zoom identity.

`POST /api/zoom/webhook` receives Zoom event notifications, signed with
`ZOOM_WEBHOOK_SECRET_TOKEN`:

- verifies `x-zm-signature` = `v0=` + HMAC-SHA256(secret, `v0:{x-zm-request-timestamp}:{raw body}`)
  with a timing-safe compare, and refuses timestamps more than 5 minutes off;
- answers `endpoint.url_validation` with `encryptedToken` = hex HMAC-SHA256(secret,
  `plainToken`) — only after the challenge's own signature verifies, since an
  unsigned challenge would let anyone obtain valid signatures;
- on `app_deauthorized`, logs receipt and returns 200. There is no Zoom-linked data
  to delete; Timer events are unaffected because they belong to their login name.

### Connect an event

1. Open the event's control room and copy its **Zoom code** (older events show **Create Zoom code** first).
2. Open the Timer app inside a Zoom meeting and paste the code, then press **Connect**.
3. Press **Sync to Zoom**. Nothing reaches the meeting until this is pressed.
4. The indicator appears when the timer is running, and follows pause, resume, time adjustments, speaker changes, and the end of the event.

Press **Stop sharing timer** to retract it. User-facing instructions, including
removal, are at `/docs/zoom`.

### Marketplace configuration (production)

Use the app's **Production** credentials and these values, with `<site>` =
`https://timer.leadership1-jl.com`:

| Portal field | Value |
|---|---|
| OAuth Redirect URL and OAuth Allow List | `<site>/api/zoom/callback` |
| Home URL | `<site>/zoom` |
| Domain Allow List | `timer.leadership1-jl.com` and `<project-ref>.supabase.co` |
| Event Subscriptions → endpoint (event `app_deauthorized`) | `<site>/api/zoom/webhook` |
| Privacy Policy | `<site>/privacy` |
| Terms of Use | `<site>/terms` |
| Support | `<site>/support` |
| Documentation | `<site>/docs/zoom` |

Under `Features → Surface` enable **Meetings**, and under the Zoom App SDK add
exactly these APIs and events:

```text
getRunningContext
getSupportedJsApis
setDynamicIndicator
getDynamicIndicator
removeDynamicIndicator
extendDynamicIndicator
setDynamicIndicatorStyle
onSetDynamicIndicator
onRemoveDynamicIndicator
onExtendDynamicIndicator
```

Listing copy, scope justifications, screenshots, and the reviewer test plan live in
`docs/marketplace/`. Regenerate the screenshots with `npm run marketplace:screenshots`.

To try an unpublished build, `Local Test → Add App` installs it for the signed-in
developer account only; it uses the same URLs above.

Dynamic indicators need a Zoom desktop client from 5.17.5; the page reports it when
a client or context cannot support them.

### Legal and support pages

`/privacy`, `/terms`, `/support`, and `/docs/zoom` are linked from the site footer
and the Zoom panel. The owner name, contact email, governing law, and support hours
are single constants in `src/lib/legal.ts`, so every page states them identically.
A test fails if any of them is a `TODO` placeholder or if `TODO` text renders.

## Controller API

Every controller read and write goes through a route handler, so authorization is
in one place and easy to inspect. All of them respond `Cache-Control: no-store`,
use generic public error messages, and never return a database message.

| Route | Authorization |
|---|---|
| `POST /api/event-auth/create` | none — public, rate-limited. Takes the event, login name, and password, then sets the event session cookie |
| `POST /api/event-auth/login` | login name + password, rate-limited. Returns only that event |
| `POST /api/event-auth/logout` | the session cookie for the named event; clears it and no other |
| `POST /api/event-auth/redeem-invite` | a valid, unexpired invitation token; creates an independent event session without consuming the link |
| `POST /api/event-auth/change-password` | a valid session for the event, plus the current password |
| `GET /api/events/:eventId` | a valid session for that exact event |
| `PUT /api/events/:eventId` | a valid session for that exact event, plus the version last read |
| `DELETE /api/events/:eventId` | a valid session for that exact event |
| `POST /api/events/:eventId/invites` | a valid session; creates one 24-hour link and revokes any older outstanding link |
| `DELETE /api/events/:eventId/invites` | a valid session; revokes the named active invitation |

No endpoint lists events; every read is addressed by one id and gated by that id's
session. `login` never accepts an event id as proof of anything. An unknown login name and a
wrong password produce the same status and the same message. Statuses are 400 for
malformed input, 401 for bad credentials or a missing session, 403 for a session
belonging to a different event, 409 for a version conflict or a taken login name,
429 when rate-limited, and 503 when the server has no Supabase configuration.

## Commands

```bash
npm test
npm run typecheck
npm run lint
npm run build
```
