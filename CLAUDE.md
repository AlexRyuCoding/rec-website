# Patient Sign-In Redesign — ryuacupuncture.com

## Project Overview

Redesigning the hidden patient check-in page at /admin/patient-signin.
Patients check in physically using a 4-digit PIN. The page is kiosk-style —
the tablet is paired once as a kiosk device (see "Kiosk pairing"), then
patients use it unassisted; it needs no staff sign-in.

## Tech Stack

- Framework: Next.js 16 (App Router), React 19 — see "Hosting"
- Database: Cloud SQL (Postgres 17) through a PostgREST container
  beside the app, via @supabase/supabase-js (service-role client,
  server-side only) — the queries were written for Supabase and run
  unchanged. On Google Cloud (Cloud Run) since 2026-11-22 — see
  "Hosting"; the Vercel + Supabase side was removed on 2026-11-24
- Live updates: Supabase Realtime (broadcast only, never patient data),
  in a free Supabase project of its own
- EHR: Practice Better API (REST, OAuth2)
- PIN hashing: bcryptjs
- All secrets in .env.local — never hardcoded
- Frontend: single dark theme (no light/dark toggle) — except the staff
  dashboard and the rooms board, which have a light / dark / match-this-
  device switch, and the staff login page, which shows that choice (see
  "Staff look"); GSAP + ScrollTrigger + Lenis for public-page motion;
  Instrument Serif + Inter Tight via next/font
- Public forms (/api/request-form, /api/grievance-form): zod-validated,
  honeypot field `company`, per-IP rate limit (5/hour) in Supabase
  (form_submission_events table, migration 0006 — must be applied).
  Both are delivered to FORMS_INBOX (src/lib/site.ts); patients are shown
  SITE.email. Both are on the clinic's Google Workspace (covered by its
  HIPAA agreement) — never a free mailbox (site.test.ts).
  They are PLACED into that mailbox's Inbox through the Gmail API
  (messages.insert; src/lib/forms-mail.ts, tested), not sent by a
  mail-sending company: a form holds a patient's name and words. The
  site has no password, key or stored token for the mailbox — Google
  signs an hour-long statement for the site's own account (IAM signJwt +
  domain-wide delegation, the gmail.insert scope only), so the site can
  add a message and nothing else: it cannot read the clinic's mail or
  send in its name. Not gmail.send: Gmail files what a mailbox sends to
  its own address under Sent only (tried 2026-11-24 — the request never
  showed in the Inbox). The From address is the forms alias, never the
  mailbox's sign-in address (that too would be filed as Sent). What a
  visitor types never becomes a mail header of its own. Set-up and what
  each failure in the log means: deploy/RUNBOOK.md, "How the forms are
  sent". Do not swap this for an app password or SMTP login: that would
  hand the website a key to read the clinic's mail

## Environment Variables (.env.local)

- DB_REST_URL= / DB_REST_JWT= (PostgREST's address,
  http://127.0.0.1:3001, and the token it accepts. Both required: a
  missing one is an error, never a quiet empty site. The old
  NEXT_PUBLIC_SUPABASE_* / SUPABASE_SERVICE_ROLE_KEY settings are not
  read anywhere since 2026-11-24)
- NEXT_PUBLIC_REALTIME_URL= / NEXT_PUBLIC_REALTIME_ANON_KEY= /
  REALTIME_SERVICE_KEY= (live updates' own Supabase project: its address,
  its publishable key, its secret key. All three required. The two
  NEXT_PUBLIC ones are fixed into the pages at build time)
- CLIENT_IP_FROM_RIGHT= (2. Which entry of x-forwarded-for, counted
  from the right, is the caller's address behind Google's load balancer —
  see getClientIp)
- PB_CLIENT_ID=
- PB_CLIENT_SECRET=
- PB_WEBHOOK_VERIFICATION_TOKEN= (self-generated; validates the one-time webhook handshake)
- PB_WEBHOOK_SIGNING_SECRET= (issued by PB at subscription creation; HMAC key for event POSTs)
- NEXTAUTH_SECRET= (openssl rand -base64 32; signs NextAuth JWTs)
- NEXTAUTH_URL= (http://localhost:3000 in dev; https://www.ryuacupuncture.com in prod)
- GOOGLE_CLIENT_ID= / GOOGLE_CLIENT_SECRET= (Google Cloud OAuth client)
- ALLOWED_ADMIN_EMAILS= (comma-separated staff Google accounts allowed to unlock the kiosk)
- CRON_SECRET= (self-generated; auths the daily keepalive ping from
  Cloud Scheduler)
- FORMS_MAILBOX= (the Google Workspace mailbox the website's two forms are sent from and land in; an address, not a credential. Only works on Cloud Run — see "Public forms" above; locally a form answers "Failed to send email")
- SPOTIFY_CLIENT_ID= / SPOTIFY_CLIENT_SECRET= (optional; a Spotify developer app, only needed for Spotify as the waiting-room music source. Its Redirect URI must be https://www.ryuacupuncture.com/api/admin/spotify/callback)
- SPOTIFY_REDIRECT_URI= (optional; local dev only — Spotify refuses "localhost", so use http://127.0.0.1:3000/api/admin/spotify/callback)

## Hosting (Google Cloud)

The owner's step-by-step: deploy/RUNBOOK.md. The switch to Google Cloud
was made on 2026-11-22; the Vercel + Supabase side was removed from the
code on 2026-11-24. A merge to `main` is built and deployed to the LIVE
site by Cloud Build (trigger `rac-deploy-main`) in about six minutes:
merge on a day the clinic is closed, or after hours.

- No query was rewritten. `createServiceClient()` (src/lib/supabase.ts)
  asks `dbTarget(process.env)` (src/lib/db-rest.ts, pure, tested) where
  to point: a PostgREST of our own (DB_REST_URL + DB_REST_JWT, both
  required), the same REST layer Supabase ran. supabase-js always asks
  for `/rest/v1/<table>`; a bare PostgREST serves `/<table>`, so the
  prefix is taken off each request. Do not change `.from()` / `.rpc()`
  call sites or fake-supabase.ts for the sake of the host.
- Live updates read their own settings (src/lib/realtime-config.ts,
  tested): the three Realtime settings, all required. next.config.js
  puts the same address into the content-security policy (csp.test.ts) —
  keep the two in step, or the policy blocks the board's websocket,
  which crashes the page on an iPad.
- The caller's address (getClientIp, src/lib/validation.ts, tested):
  behind Google's load balancer it is counted from the RIGHT of
  x-forwarded-for (CLIENT_IP_FROM_RIGHT) and x-real-ip is never read —
  a caller can forge everything to the left of what the load balancer
  wrote. The per-address limits (forms, TV and kiosk pairing) depend on it.
- NEXTAUTH_SECRET was carried over from the old host unchanged (sealed,
  2026-11-22; deploy/RUNBOOK.md, "What the rehearsal found"): the PIN
  fingerprints are keyed with it. Replacing it makes every PIN slow
  again until the stamping job (see "PIN lookup") has been run again.
- A route that sends a redirect builds the address with siteUrl()
  (src/lib/site-url.ts, tested — on NEXTAUTH_URL), never from `req.url`:
  on Cloud Run that is the server's own listening address
  (http://0.0.0.0:8080). Reading the query of `req.url` is fine, and the
  proxy's redirects leave as paths.
- Google's load balancer removes the request header
  `x-middleware-subrequest` (deploy/RUNBOOK.md 1.8.6). It is a second
  lock, no longer the only one: before next 15.2.3 that header skipped
  what is now src/proxy.ts (CVE-2025-29927) — on 15.1.11, which the site
  ran until November 2026, the staff pages' empty shells opened (every
  staff API still answered 401 by itself). Since 15.5.29 Next.js refuses
  the header by itself; on 16.4.6 the same request against the built
  site answers 307. Keep the `headerAction` in the URL map all the same,
  and keep the service reachable only through the load balancer — other
  ways around middleware were found in Next.js afterwards (fixed in
  15.5.16). Check 1.10.5 still has to say 307, but it no longer shows
  WHICH of the two stopped the request.
- next is pinned to an exact 16.x (next-version.test.ts holds it). Moved
  from 15.5 on 2026-11-24, before 15's security support ended
  (2027-01-31). What 16 changed here: src/middleware.ts became
  src/proxy.ts (the export is `proxy`; it runs on Node.js, not Edge);
  `next lint` is gone — `npm run lint` is `eslint .` with the flat config
  eslint.config.mjs (ESLint 9); `next build` uses Turbopack (there is no
  custom webpack config, keep it so); React 19 (a `useRef` needs an
  initial value). eslint-config-next 16 brings React-Compiler rules; two
  of them (react-hooks/refs, react-hooks/set-state-in-effect) are off in
  eslint.config.mjs, with the reason — the project does not use the
  compiler and the kiosk's input handling relies on those patterns.
  When moving next, generate package-lock.json with the npm of the image
  (node:22-bookworm-slim, npm 10) or check that every `@next/swc-*` and
  `@img/sharp-*` platform package is still in it — the image is built on
  linux/amd64 with `npm ci`. next brings its own `sharp` (0.35 now),
  which is what resizes images in the container.
- On Google Cloud one Cloud Run instance is three containers sharing
  localhost (deploy/service.template.yaml, filled in by
  deploy/render-service.sh): the app (the only one receiving requests),
  PostgREST on 127.0.0.1:3001, and the Cloud SQL Auth Proxy on
  127.0.0.1:5432, started in the reverse of that order. PostgREST has NO
  anonymous role (never set PGRST_DB_ANON_ROLE): a request without the
  app's token is refused before it reaches the database.
- Versions are pinned in one place, deploy/versions.env: Postgres 17 (the
  major of the Supabase project being left — the ops image's pg_dump
  must be at least that), PostgREST (chosen by `npm run test:rest`, not
  copied from Supabase), the Cloud SQL Auth Proxy, and the Node inside
  the ops image (for the stamping job only — the site's own Node is the
  Dockerfile's).
- The server needs Node 22 or newer (Dockerfile): the Supabase client
  throws on older ones for lack of a built-in WebSocket.
- Images: Dockerfile (the site, Next.js `output: "standalone"`, port
  8080, unprivileged user; the two NEXT_PUBLIC_REALTIME values are build
  arguments and the build stops without them) and deploy/ops.Dockerfile
  (psql + pg_dump + the SQL + the ops scripts, for the jobs; plus Node
  and bcryptjs for the stamping job, and its build stops if that job's
  fingerprint is not the app's — see "PIN lookup").
  cloudbuild.yaml builds and deploys on every push to `main`; it never
  runs a migration or any other job.
- Migrations on Google Cloud are applied on purpose, by executing the
  job `rac-migrate` (deploy/ops/migrate.sh): roles → password of
  PostgREST's login → migrations not yet recorded, each in one
  transaction with its record → grants → `notify pgrst` so PostgREST
  re-reads the schema (it keeps its own picture; without this a new
  table is "not found" until a restart). A migration is merged and
  applied BEFORE the code that needs it. Supabase does none of this:
  there, a migration is still pasted into the SQL editor.
- Real patient data moves only by the job `rac-copy-data`
  (deploy/ops/copy-data.sh), started by the owner: one transaction on
  the destination, prints a count per table and never a row (database
  errors are shown as their code alone — the full text can quote a row).
- Secrets live in Google Secret Manager and are put there with
  deploy/ops/set-secret.sh, which never prints one or puts one on a
  command line. Never ask the owner to paste a secret into a chat.
- Tests beyond `npm test` and `npm run test:db`:
  - `npm run test:ops` — migrate.sh, copy-data.sh, stamp-pins.sh,
    set-secret.sh (with a stand-in gcloud) and render-service.sh, against
    a throwaway local Postgres, run as an administrator that is not a
    superuser (as on Cloud SQL). Needs Node and `npm install` (the
    stamping job's half is Node).
  - `npm run test:rest` — needs Docker. Postgres + PostgREST at the
    pinned versions (deploy/local/docker-compose.yml), built by
    migrate.sh; src/lib/db-rest.integration.test.ts runs the app's own
    queries through createServiceClient(). A case that fails there is a
    real difference from Supabase: change the pinned version or
    PostgREST's settings, never the app's query code. It also builds the
    ops image and runs its stamping job beside that database, then signs
    in through the app (src/lib/stamp-pins.integration.test.ts).
  - `POSTGRES_IMAGE=postgres:17 npm run test:db` (or `test:ops`) — the
    same suites in Docker, i.e. on the version Cloud SQL runs. `test:ops`
    then runs inside the ops image built on that Postgres, so the
    stamping job tested is the image's own copy (its Node, its bcryptjs).

## Route Structure

- /admin/patient-signin — the kiosk page. The page shell is public and
  holds no patient data (like /waiting-room): it has to open on a tablet
  with no credentials, to show a pairing code. Its API routes answer only
  a paired kiosk or a staff session
- /admin/dashboard — staff dashboard, six tabs: Daily Brief (the day
  ahead — goals, today at a glance, new patients and their forms,
  approved visits running out, open herbal orders — see "Daily Brief";
  the first tab, and the one the dashboard opens on), Check-ins (today or
  any range: where each visit stands and how long patients waited — see
  "Dashboard check-ins"), Appointments (one clinic day's appointments
  from Practice Better with fee, paid, insurance on file and internal
  notes — see "Dashboard appointments"), Patients (search with Check in
  + Reset PIN, and "Log" = that patient's audit trail), Setup (paired
  screens and kiosks, waiting-room music, Practice Better sync) and Log
  (the staff audit log). The header shows who is signed in and has Sign
  out; its "Rooms board" opens in a new tab, and Setup's "Open
  waiting-room screen" in a window of its own (one, reused), to cast or
  drag to the TV. No ?tab opens the Daily Brief (so do the rooms board's and the
  public footer's plain links); ?tab=checkins opens Check-ins;
  ?tab=patients opens the search directly (the rooms board's "Check
  in a patient" link); ?tab=appointments opens the day's list; ?tab=setup,
  or the way back from Spotify, opens Setup; ?tab=log
- /api/admin/appointments — GET one clinic day's appointments, in time
  order (?day=YYYY-MM-DD; none = the clinic's today). Dashboard only;
  no-store; a view is written to the audit log
- /api/admin/brief — GET today's Daily Brief: the glance, new patients,
  approved visits running out and open herbal orders, each part loaded
  or null. Dashboard only; no-store; a view is written to the audit log
- /api/admin/brief/goals — GET the three goals (month, week, day); PUT
  {period, text} sets or clears one. Dashboard only; no-store; not
  written to the audit log (no patient information)
- /api/admin/brief/print — POST {day, patientIds} as the brief is about
  to print: writes a brief_print row to the audit log, every time (see
  "Daily Brief", "On paper"). Dashboard only; no-store; asks Practice
  Better nothing
- /api/admin/audit — GET the staff audit log, newest first, 100 a page
  (&before=<id>), optionally &action=, &staff=<email>, &patient=<uuid>
  (never a name — it would sit in request logs). no-store
- /api/auth/[...nextauth] — NextAuth (Google sign-in, session, callbacks).
  A sign-in, a pressed Sign out and a refused account each write a row
  of the staff audit log (see "Staff audit log", "Sign-in rows")
- /api/admin/checkins — GET check-ins in a from/to range, newest first,
  500 a page (&offset= for more), each with names, practitioner, room and
  the visit's timestamps; the first page also carries the wait-time
  numbers for the WHOLE range (`stats`). no-store.
  POST {patient_id} = staff check a patient in themselves (see "Staff
  check-in" below)
- /api/admin/patients — POST {q} staff patient search (returns has_pin,
  never the hash); see "Patient search" below
- /admin/rooms — staff rooms board: per-room timers, doctor pills, the
  waiting list of checked-in patients, and room assignment (see "Patient
  room flow" below)
- /waiting-room — the waiting-room TV ("Alex R. [Dr. Mina K.] → Room 3";
  the pill is the room's doctor in their roster colour — see
  doctorTvLabel in room-status.ts, tested; no doctor = no pill). NOT under
  /admin: the page shell is public and holds no patient data; its data
  API needs a paired-screen cookie or a staff session. Shown on a 42-inch
  TV across the waiting room: sizes are in vh only, and anything patients
  must read is at least text-[5.5vh] (~2 cm letters; the music bar in the
  header is ambience and is deliberately smaller). It always shows a
  clock with seconds and a door reminder ("When you enter your room,
  please close the door, but leave it slightly open." with a large
  door-open icon); the call list sizes itself to the space above that.
  Nothing on it pops in or blinks out (see "Waiting-room TV motion")
- /api/admin/rooms — GET rooms + doctor roster + open visits + server
  time; POST creates a room. /api/admin/rooms/[id] PATCH/DELETE (PATCH
  accepts capacity 1–4 = beds; DELETE is refused with 409 while the room
  has patients, a line, a running timer or is setting up —
  roomDeleteBlocker). /api/admin/rooms/[id]/timer POST timer
  actions (start/pause/resume/adjust/set/reset/clear/ready/again)
- /api/admin/visits/finished — GET today's finished visits ("First L."),
  newest first, for the board's Finished list
- /api/admin/expected — GET who is still expected today (Practice Better
  appointments whose patients have not checked in, "First L."), for the
  board's Expected list; ?refresh=1 asks Practice Better again
- /api/admin/visits/[id] — POST {action: assign(roomId, togetherWith?) |
  unassign | remove | mark_waiting | restore} moves a checked-in patient through
  the flow (togetherWith = the visit ids staff said the patient is
  together with; mark_waiting undoes a mistaken "Doctor in"; restore
  reopens a FINISHED visit)
- /api/admin/rooms/[id]/doctor-in — POST: the doctor has walked in; marks
  the room's waiting patients seen (no timer change)
- /api/admin/displays — GET paired screens AND kiosks (each with `kind`:
  'tv' | 'kiosk'); /approve POST {code, label?, kind?} pairs the device
  showing that code — looked up only among devices of that kind (default
  'tv'); /[id] DELETE revokes a screen or a kiosk
- /api/kiosk/pair — PUBLIC POST: the kiosk tablet asks for a pairing code
  (same rules as the TV's); DELETE = "Cancel" on the code screen, refused
  for an approved kiosk. /api/kiosk/status — PUBLIC GET: paired | staff |
  pending (+code) | none | error; what the kiosk page should show
- /api/display/pair — PUBLIC POST: a TV asks for a pairing code (useless
  until staff approve it; rate limited 10/hour/IP, fails closed)
- /api/display/calls — GET who is being called to which room, with the
  room's doctor (`doctor`: "Dr. First L." + colour, or null); paired
  screen cookie or staff session only. A roster that cannot be read only
  greys the pill — it never holds up a call. The reply also carries the
  background-music setting (`music`), so the TV needs only this one poll
- /api/admin/music — GET/PATCH the waiting-room music setting (staff);
  PATCH changes only the fields sent. GET also returns staff's saved
  radio stations
- /api/admin/music/stations — POST {name, url} keeps a radio station for
  later; /api/admin/music/stations/[id] DELETE removes it (staff)
- /api/admin/spotify/login → Spotify consent → /api/admin/spotify/callback
  connects the clinic's Spotify account (staff); DELETE /api/admin/spotify
  disconnects it
- /api/display/spotify-token — GET a one-hour Spotify access token for
  the TV's player; /api/display/now-playing — GET the track the chosen
  radio station is playing. Both: paired screen cookie or staff session
- /api/admin/reset-pin — POST clears a patient's PIN (patient re-creates at
  kiosk); written to the staff audit log
- /api/admin/sync-patients — POST bulk-syncs PB client records in chunks
  (~500/call, before_id cursor); the dashboard "Full sync" button loops it
  until done. {quick:true} = newest 100 only (catches recently created
  patients, e.g. a missed webhook; PB orders by creation, so it can't see
  edits to old records) and reports how many were genuinely new
- /api/cron/keepalive — daily ping from Cloud Scheduler (Bearer
  CRON_SECRET) so the free Supabase project that carries live updates
  never pauses for inactivity: it reads one row of that project's
  `keepalive` table and does not touch the database
- /api/patients/lookup — matches PIN, returns patient record
- /api/patients/setup-pin — creates PIN for new patient
  (both through src/lib/pin-server.ts — see "PIN lookup" below)
- /api/appointments/today — fetches today's appointment from Practice Better
- /api/checkins — writes check-in record to Supabase (patient_id + timestamp,
  plus a snapshot of today's PB appointment time, service name and
  practitioner; nullable, fails open if PB is unreachable). The new row is
  also the patient's visit: it appears in the rooms board's waiting list.
  The kiosk's route; the writing itself is src/lib/checkin-server.ts
- /api/webhooks/practice-better — PB webhook: GET = verification handshake, POST = signed client.record.created/updated events → upsert patient into Supabase (PB is the source of truth for contact info; staff fix wrong numbers/emails in PB, never in Supabase)

## Auth (Google sign-in via NextAuth)

- Staff sign in with Google at /admin/login. There is
  no password — nothing to brute-force; Google supplies MFA and account
  security. NextAuth v4, JWT sessions (config: src/lib/auth.ts).
- A sign-in ends at the clinic's next 3 am (src/lib/staff-session.ts,
  pure, tested), not 24 h after the button was pressed: a plain 24 h
  session signed in at 8:10 dropped the kiosk and the boards to the login
  screen at 8:10 the next day, mid-clinic. The end is stamped into the
  token at sign-in (`dayEnd`) and checked wherever the allowlist is; no
  later request can move it. Staff still sign in once at the start of
  each day. (The cookie itself is re-issued, for 24 h more, by every
  /api/auth/session request — the dashboard makes those — so the cookie's
  own age ends nothing: `dayEnd` does.)
- Every staff API route (/api/admin/*) is written as
  `export const POST = staffRoute(async (req, staff, { params }) => …)`
  (src/lib/staff-route.ts). The wrapper is the sign-in check — Google
  session, allowlist, day's end, not a kiosk (getAdminEmail) — and
  answers 401 no-store otherwise; the handler gets `staff.email` for the
  audit log. staff-route.test.ts fails if a file under /api/admin exports
  a handler that is not wrapped, or checks the session by itself. Two
  routes a browser navigates to (the Spotify connect flow) redirect to
  the login page instead (`whenNotStaff`); one handler is open on
  purpose and listed in that test (the stale-tab notice, GET
  /api/admin/patients).
- Migrations 0001–0025 are all applied: the migration job applies every
  migration not yet recorded, in order, and its log on 2026-12-07 showed
  only `applied 0023_audit_appointments_view.sql` (0001–0020 were applied
  on 2026-11-22); the owner confirmed it ran again for
  0024_daily_brief.sql on 2026-12-08, after #96 was merged, and for
  0025_audit_brief_print.sql on 2026-12-09, after #98 was merged. The code
  carries no "this migration may not be applied
  yet" fallbacks: the last one, for 0021 (see "Patient room flow"), was
  removed in December 2026. A missing column or function is a database
  error, shown as one. Do not add such
  fallbacks back for a new migration unless a deploy genuinely has to
  run before it — they hid real errors (a check-in silently saved
  without its practitioner; a board that showed no patients instead of
  an error). What remains on purpose is resilience to a database hiccup,
  not to a missing migration: the audit log fails open, the music keeps
  playing if its setting cannot be read, the "First visit" badge is left
  off if history cannot be read.
- The login page returns staff to the page they came from (?next=, only
  /admin/* paths are accepted; default = the kiosk). Pages that get a 401
  use goToStaffLogin() (src/lib/staff-login-redirect.ts).
- Only Google accounts listed in ALLOWED_ADMIN_EMAILS may sign in
  (src/lib/admin-allowlist.ts). The allowlist is enforced in the signIn
  callback AND re-checked on every request (proxy + API guard), so
  removing an email revokes access immediately.
- Sign-ins are recorded in the staff audit log (migration 0022): a row
  when a staff member signs in, when Sign out is pressed, and when an
  account that is not on the list is refused (the address that tried,
  bounded). Written from auth.ts through src/lib/signin-log.ts, which can
  neither fail nor hold up a sign-in — see "Staff audit log", "Sign-in
  rows". A sign-in that ends by itself at 3 am writes nothing. A
  kiosk-paired browser is still never staff: these rows change nothing
  about who gets in.
- src/proxy.ts (Next.js 16's name for middleware) protects /admin/\* via
  getToken() from next-auth/jwt;
  the decision itself is adminPageGate (src/lib/admin-gate.ts, pure,
  tested). /admin/login and the kiosk page shell are open.
- The patient API routes (lookup, setup-pin, appointments/today, checkins)
  require a paired kiosk OR a staff session. Each is written as
  `export const POST = kioskRoute(async (req) => …)`
  (src/lib/kiosk-route.ts — the kiosk's counterpart of staffRoute, over
  isKioskAuthorized in kiosk-auth-server.ts): 401 no-store otherwise.
  kiosk-route.test.ts lists the kiosk's routes and fails if one is not
  wrapped; a new kiosk route goes in that list. The webhook route is
  public but HMAC-signature verified.
- Failed PIN lookups are rate limited durably in Supabase
  (src/lib/pin-rate-limit.ts + pin_attempt_failures table): 20 failures per
  10 minutes, fails closed on DB errors. Defense against enumerating the
  10,000-PIN space; survives serverless cold starts.

## Supabase Schema

Where the DDL runs. On Supabase: paste a migration into the SQL editor.
On Google Cloud (Cloud SQL): the job `rac-migrate` (deploy/ops/migrate.sh)
applies supabase/cloud-sql/roles.sql, then every migration not yet
recorded in ops.schema_migrations, then supabase/cloud-sql/grants.sql —
see "Hosting". There, row-level security is on for every table with ONE
policy per table, `app_all`, for `service_role` only (Cloud SQL cannot
hand out BYPASSRLS, which is how Supabase's service role gets through):
any other role still reads and writes nothing. Wherever a section below
says "RLS with no policies", read "no policy for anyone but the app's
role" on Google Cloud; supabase/tests/app_roles.sql holds it.

Canonical DDL: supabase/migrations/0001_patient_signin.sql (idempotent —
paste into the Supabase SQL editor to apply). RLS is enabled with no
policies on both tables; all access goes through the service-role key.

### patients table

| column       | type      | notes                     |
| ------------ | --------- | ------------------------- |
| id           | uuid      | primary key               |
| first_name   | string    |                           |
| last_name    | string    |                           |
| email        | string    | NOT unique — legacy PB import has families sharing emails; stored lowercase |
| phone        | string    |                           |
| pin          | string    | bcrypt hashed, nullable   |
| pin_lookup   | string    | nullable, unique; keyed fingerprint of the PIN for one-query lookup (migration 0017) |
| pb_client_id | string    | Practice Better client ID |
| phone_digits | string    | generated: phone stripped to digits; indexed for kiosk lookup |
| created_at   | timestamp | auto                      |

### checkins table

| column         | type      | notes                                         |
| -------------- | --------- | --------------------------------------------- |
| id             | uuid      | primary key                                   |
| patient_id     | uuid      | foreign key → patients.id                     |
| checked_in_at  | timestamp | auto-set on insert                            |
| appointment_at | timestamp | nullable; today's PB session time, snapshotted at check-in (migration 0007) |
| service_name   | text      | nullable; PB service name, snapshotted at check-in (migration 0007) |
| practitioner_name | text   | nullable; PB doctor, snapshotted at check-in (migration 0011) |
| room_id        | uuid      | nullable; → rooms.id, on delete set null (0011) |
| room_assigned_at | timestamp | nullable; staff assigned a room (0011)      |
| called_at      | timestamp | nullable; patient told to go to the room (0011) |
| seen_at        | timestamp | nullable; the room's timer was started (0011) |
| done_at        | timestamp | nullable; visit finished or removed (0011)    |

Records from Practice Better: the webhook and the dashboard sync both
turn a PB client record into a patients row with toPatientRow
(src/lib/patient-record.ts, tested). Names lose the
spaces around them, runs of blanks (tabs, non-breaking spaces) become one
space and invisible pasted characters are dropped, so "Ann " and "Ann"
are one spelling; the email is trimmed and lowercased; a blank email or
phone is stored as null; a blank mobile falls back to the home phone.
Rows already stored are cleaned the next time they are synced (Full sync).

A check-in logs who + when + a snapshot of the appointment (time, service
name and practitioner, fetched live from PB at check-in; null if PB is
unreachable or there is no session that day).

### rooms / doctors / display_devices

waiting_room_music (0012): a single row — source, the link for each
source, volume, paused, and the encrypted Spotify refresh token.
radio_stations (0013): staff's saved radio stations — name + unique
stream address.

rooms (0008–0011): grid position, doctor_name (from the doctors roster),
default duration, timer_* timestamps, capacity (beds, default 1; Room 5 =
2), turnover_started_at. doctors (0009–0010): roster of ≤5 names with a
color each. display_devices (0011): paired waiting-room screens — pairing
code, sha256 of the device secret, label, approved/revoked/last-seen.
kiosk_devices (0018): paired check-in kiosks, same columns, own table.
brief_goals (0024): the Daily Brief's three goals — period (primary
key: 'month', 'week' or 'day'), body (at most 500 characters, '' =
none), updated_at, updated_by (the staff email). The only thing the
brief stores; no patient information.

## Patient search (migration 0014 — should be applied)

Dashboard → Patients. The typed text is split into words in
src/lib/patient-search.ts (pure, tested); 4+ digits = a phone search
(tried with and without a leading 1). The `search_patients` database
function (0014) decides who matches and in what order;
src/lib/patient-search-server.ts calls it.

- EVERY word must match the patient: inside the first name, last name or
  email, in any order ("Ann Lic", "Licater, Ann"). Accents are ignored
  (unaccent) and a word of 4+ letters also matches a close spelling of a
  name (pg_trgm word_similarity ≥ 0.5: "Licatr", "Micheal").
- Order: whole name > start of a name > inside a name > close spelling >
  email only. 20 are shown; the reply's `more` flag makes the dashboard
  say "type more of the name".
- The function is SECURITY INVOKER on purpose: RLS (no policies) is what
  keeps it empty for the anon key. Never make it security definer.
- The database function is the only search: if it cannot answer, the
  dashboard says "Database error". (There was a plain word-by-word
  fallback while 0014 was being rolled out; it is gone.)
- Database tests: supabase/tests/*.sql, run with `npm run test:db` (a
  throwaway local Postgres with every migration applied; needs Postgres
  installed, touches nothing on Supabase).
- The text travels in a POST body, never in the address: a name in
  `?q=` ends up in request logs. The reply is `Cache-Control: no-store`.
  (GET answers 405 "This page is out of date. Please reload it." for
  tabs left open from before.)
- The dashboard searches as staff type: one request 250 ms after typing
  pauses, at once on Enter / Search. src/lib/latest-search.ts (pure,
  tested) guarantees only the reply to the LATEST text is shown — a slow
  older reply must never overwrite a newer one. Because the list changes
  under the staff member's hands: the no-match message sits below
  everything else, the "Searching…" hint is inside the box (shown only
  after 300 ms), the Search button never changes width, and the reset
  confirmation names the patient ("Reset PIN for Ann Licater").
- "Reset PIN" is replaced, where it stood, by the button that does the
  resetting; that button ignores presses for 350 ms after it appears
  (createTapGuard, the kiosk's rule). Do not remove it: without it the
  second half of a double-click on "Reset PIN" clears the PIN.
- The kiosk's phone/email lookup stays EXACT — do not point it at this
  function: a fuzzy match there would show a patient someone else's name.

## PIN lookup (migration 0017 — should be applied)

bcrypt hashes cannot be searched, so signing in used to mean comparing
the PIN against every patient's hash in turn (~15 ms each): seconds once
a few hundred patients have PINs. patients.pin_lookup now holds a
fingerprint of the PIN — an HMAC under a key derived from NEXTAUTH_SECRET
(src/lib/pin-lookup.ts, pure, tested) — in a unique index. Server side:
src/lib/pin-server.ts (findPatientByPin, pinUsedByAnother, saveNewPin;
tested).

- Lookup = one indexed query for the fingerprint, then ONE bcrypt compare
  to confirm. The bcrypt hash stays the authority; a fingerprint alone
  never signs anyone in.
- The app itself only stamps a patient when they sign in: one without a
  current fingerprint is found the old way once, then stamped. Until
  every holder has one, any PIN that matches no fingerprint — every wrong
  PIN — is compared against each holder without one (about 13 ms
  apiece): about 10 seconds on the live site on 2026-11-22, the day
  0017 was applied. That slow way stays in the code as the safety net;
  what makes it rare is the stamping job below.
- The fingerprint starts with an id of its key. Rotating NEXTAUTH_SECRET
  makes every fingerprint "old": patients are found the old way once and
  re-stamped. Nobody is locked out and nothing needs clearing by hand —
  but every PIN is slow again until the stamping job has been run again.
- A database trigger clears pin_lookup whenever pin changes without a new
  fingerprint in the same statement (staff Reset PIN), so reset-pin did
  not need to learn about the column. Do not remove the trigger: a stale
  fingerprint would block another patient from choosing that PIN.
- The unique index also closes the race where two patients choose the
  same PIN at the same moment (saveNewPin answers "taken").
- Without NEXTAUTH_SECRET there are no fingerprints and every PIN holder
  is compared, as before fingerprints existed. A database error during a
  lookup is an error (the kiosk says "Something went wrong. Please try again…"), not a silent switch
  to the slow way; a new PIN's hash and fingerprint are written together
  or not at all.
- Why an HMAC and not a plain hash: with only 10,000 possible PINs any
  unkeyed hash is reversed by trying them all; the key lives only on the
  server.

### The stamping job (deploy/ops/stamp-pins.sh, since 2026-11-23)

Gives every existing PIN holder their fingerprint at once, instead of
one sign-in at a time. Introduced because no library or CPU got the slow
way under 2 seconds (measured). Run by the owner as the Cloud Run job
`rac-stamp-pins` (deploy/RUNBOOK.md, "Stamp the PIN fingerprints"):
once, and AGAIN after NEXTAUTH_SECRET is ever replaced (then as
`stamp-after-new-secret`). It runs while the clinic is closed. The job
is deleted after use; the code stays.

- `count` changes nothing: how many holders have no current fingerprint
  and roughly how long stamping takes. `stamp` does it. "Current" is the
  app's rule (isCurrentFingerprint); a fingerprint from an older secret
  counts as missing.
- The job cannot check that the NEXTAUTH_SECRET it was given is the
  site's, and with a wrong one it would replace the app's fingerprints
  with ones the kiosk cannot use (nobody locked out; everyone on the
  slow way until a run with the right secret). So `stamp` first looks
  for the app's own work and REFUSES, writing nothing, (a) while no
  holder has a fingerprint under its key — one sign-in at the kiosk
  makes the first — and (b) while any holder has one under another key
  (stampRefusal in lib.mjs, tested). After the secret really was
  replaced nearly every fingerprint is under another key: the mode
  `stamp-after-new-secret` drops (b), and only (b) — it too wants one
  holder the app has stamped under the new secret. Do not make plain
  `stamp` replace other-key fingerprints again.
- How: a PIN has only 10,000 values, so for each holder the job tries
  them against the stored bcrypt hash until one matches — the check the
  kiosk makes — and stores that PIN's fingerprint. Up to 10,000 compares
  a holder: about 70 seconds of one CPU on average, 140 at most. That
  work runs in the JOB (Node + bcryptjs in the ops image), never in the
  database, which only hands out a few hashes and takes fingerprints
  back. Likely PINs are tried first (repeats, runs, years, dates — from
  published studies, never from patients' data); all 10,000 are tried
  before a hash is given up on.
- Nobody's PIN changes; no PIN is written anywhere. The job writes
  pin_lookup and nothing else — which is also why 0017's trigger leaves
  its value alone.
- The job's fingerprint must be the app's, byte for byte: a different
  value under the current key id would make the kiosk skip that patient
  for ever. The job keeps its own copy of the rule
  (deploy/ops/stamp-pins/lib.mjs — the ops image has none of the app's
  build), held to src/lib/pin-lookup.ts three ways: stamp-pins.test.ts
  runs both on all 10,000 PINs; the ops image is not built unless
  check-parity.mjs finds them equal against the pin-lookup.ts of the
  same commit; stamp-pins.integration.test.ts signs in through the app
  as a patient the job stamped. So pin-lookup.ts has to stay one file on
  Node's own modules — the image build reads it as it stands, with Node
  leaving the types out and nothing more: no relative or `@/lib` import,
  no enum — and a change to how a fingerprint is made goes into lib.mjs
  in the same commit. A failing ops image stops the deploy, so `npm
  test` runs that same check first (stamp-pins.test.ts; it needs Node
  22.18 or newer — the image has 22.23, this repository's computers 24 —
  and is skipped on an older one).
- A write lands only if the patient's hash is still the one that was
  read and they still have no current fingerprint. The row is locked
  BEFORE that is looked at (`for update` — do not remove it): a PIN
  change still in flight is waited for and seen; without the lock the
  old PIN's fingerprint would land on the new PIN. A PIN reset, a new
  PIN or a sign-in while the job runs always wins. One patient is one
  transaction: the job can be stopped at any moment and run again.
- Two patients with the same PIN (possible in data from before the
  unique index). The app looks for the fingerprint FIRST and only then
  compares the unstamped holders in id order (pin-server.ts), so a
  shared PIN signs in whoever holds its fingerprint — else the first by
  id. For a pair from old data, both unstamped, that is the earlier
  patient today, and the job keeps it so: the fingerprint goes to the
  first by id, taken over from the later one if a task stamped that one
  first (`took_over`). The other is left without (`same_pin`), unable to
  sign in with that PIN as today; only a staff Reset PIN helps them.
  What the rule cannot avoid: between a task stamping the LATER patient
  and another task taking the fingerprint over for the earlier one, the
  PIN signs the later patient in — and it stays so if the run is
  cancelled or that task fails, until `stamp` is run again. Hence the
  runbook: `stamp` runs while the clinic is CLOSED, and a cancelled or
  failed run is repeated before the clinic opens.
- A hash no PIN matches (`no_match`) and a value that is not a bcrypt
  hash of cost 4–10 (`unusable`) are counted, left alone, passed over
  once per run (each read continues after the last id seen) and looked
  at again by the next run.
- It prints counts only — never a PIN, hash, fingerprint, id or name.
  Its three statements are fixed text; ids, hashes and fingerprints
  travel as COPY data on psql's standard input (not in a statement the
  database could log with an error, not on a command line, not in a
  file), and a database error is shown as its code alone.
- Parallel by Cloud Run TASKS: each task takes the holders whose id
  hashes into its share (CLOUD_RUN_TASK_INDEX of CLOUD_RUN_TASK_COUNT;
  neither = everyone). bcryptjs — not a faster native library — on
  purpose: exactly the code, at exactly the version, the app compares
  PINs with (the two lock files are compared by stamp-pins.test.ts).
  Draft pull request #79 (a native bcrypt for the app's slow way) is
  expected to be CLOSED, not merged, once the stamping is done: with
  every holder stamped the slow way is hardly ever taken, and "the same
  library as the app" stays true. If the app's library is ever changed
  all the same, change the job's with it.

## Expected arrivals (migration 0020 — must be applied to use it)

Rooms board → waiting list → "Expected": today's Practice Better
appointments whose patients have not checked in, earliest first, with
"in 25 min" / "12 min late" (amber from 10 minutes late, red from 30) and
a "Check in" button — the ordinary staff check-in, so it is audited.
Rules: src/lib/expected.ts (pure, tested); cache and joins:
src/lib/expected-server.ts; panel: rooms/ExpectedPanel.tsx.

- The day's schedule is fetched ONCE and shared (day_schedule_cache, one
  row per clinic day): a board asking within 5 minutes reads the row.
  "Refresh" asks Practice Better again, at most every 30 seconds. This is
  what keeps the list to a few hundred of PB's 10,000 daily requests
  however many tablets are open. Without the table the route answers
  "not available" and asks Practice Better NOTHING — never "fix" that by
  fetching per request.
- The cached schedule holds no names: {pbClientId, at, practitioner,
  service}. Patients are found in our own table by pb_client_id; who has
  checked in is read fresh on every request, so a patient leaves the list
  the moment they check in.
- An appointment whose patient is not in our table yet cannot be listed
  or checked in; the panel says how many there are and points to
  Dashboard → Setup → Quick sync.
- If Practice Better cannot be reached and today's copy is held, the old
  copy is shown, marked "may be out of date". Yesterday's row is never
  used for today (and is deleted when today's is written).
- Practice Better's reply is read defensively (parsePbSessions): a
  session with a missing or odd field is dropped, not fatal. Cancelled
  sessions and sessions with no single client record (group classes) are
  left out.
- One row per patient (their first appointment of the day). A patient who
  checked in at any time today is not expected, even for a second
  appointment.
- Not logged in the audit log as a view — like the waiting list, it is
  the board's ordinary work; the check-in itself is logged.

## When a staff page breaks

src/app/admin/error.tsx. The rooms board and the kiosk run unattended, so
a page that fails to render says "One moment, please" and reloads itself
after 8 s — worded for whoever is standing there, which on the kiosk is a
patient. After three reloads in a row (within 2 minutes) it stops and
asks for the front desk; a page that breaks every time must not flicker
forever. After a reload the board's sounds are blocked until touched —
the silent-board bar says so.

## Daily Brief (migrations 0024 and 0025 — applied 2026-12-08 and 2026-12-09)

Dashboard → Daily Brief (src/app/admin/dashboard/BriefPanel.tsx).
Design: docs/superpowers/specs/2026-12-07-daily-brief-design.md (the
approved look is the mockup beside it; everything in it is made up).
It exists so doctors and staff start the day by reading one page instead
of opening appointments and the task list in Practice Better one by one:
the team's goals, today at a glance, who is new and whether their forms
are in, whose visits are running out, which herbal medicine orders are
open. The tab is named "Daily Brief", is the first tab and is the tab
the dashboard opens on (owner's decision). Rules are pure and tested:
src/lib/brief.ts (what a Practice Better reply means); the load is
src/lib/brief-server.ts, the goals src/lib/brief-goals-server.ts; the
routes are src/app/api/admin/brief/route.ts and
src/app/api/admin/brief/goals/route.ts; wording, pill looks, section
colours and what a refresh keeps are src/app/admin/dashboard/brief-look.ts.

Not yet seen against real data by the owner: the rules are tested with
made-up Practice Better replies, and the page was walked in a browser
against a simulated server — no real task or form request has been
rendered. One morning's brief is to be compared by the owner against
Practice Better (the new patients and their forms, two herbal orders,
anyone on a last visit) before it is relied on.

- Unknown is never a warning (do not regress): a wrong flag sends the
  front desk after a problem that does not exist. A look-up that failed,
  did not finish in time or got a reply it cannot read is said as
  unknown ("Forms: could not check", grey text, no pill) or as nothing
  (no "Receipt signed" tag) — never as the warning. A part Practice
  Better could not give is null in the reply, never an empty list. Only
  a warning is the warning pill (WARN in brief-look.ts).
- Sections, top to bottom, general to specific: Goals, Today at a
  glance, New patients, Approved visits running out, Herbal orders (wide
  screens: New patients and Approved visits on the left, Herbal orders
  on the right; under 1100 px one column in that order). Each section
  has a heading with its own emoji and colour (owner's decision): the
  emoji in a tinted square, the title, a one-line summary, and a 3 px
  line of the colour along the panel's top edge. The colour is IDENTITY
  — which section it is — never status (do not regress): warnings come
  from the pills alone, which carry a mark as well as a colour. The
  colours reuse the status colours' names (SECTION_LOOK: st-complete,
  st-doctor, st-called, st-waiting, st-in-use; st-next for the insurance
  tile); the edge is `.ui-section-edge` + `.ui-edge-*` in
  staff-theme.css, an inset shadow with no blur, so the look guard
  accepts it. The emoji is aria-hidden; the title carries the meaning.
  Sizes are a step above the rest of the dashboard on purpose (it is
  read standing up): names 17 px, a goal's words 19 px, notes 15 px,
  the five numbers 40 px.
- Goals (owner's decision): words the team writes, one for this month,
  this week and today — never numbers the page counts; sales quotas
  were left out; the word "Goal" is on that section ("GOAL · THIS
  MONTH"). Edit opens a box ("Everyone on the dashboard sees this.")
  with Cancel (or Escape) and Save. The server cleans the text
  (cleanGoalText: \r\n becomes \n, control characters other than line
  breaks go, each line's end and the whole are trimmed) and REFUSES
  more than 500 characters (GOAL_MAX) — never cuts; the box stops at
  500 too. Saving an empty box clears the goal ("No goal written for
  today." and "Write one"); the row stays. Nothing clears by itself: the
  "Changed …" line gains "· not changed this month / this week / today"
  once that period has turned over in clinic time (goalIsStale; weeks
  start on Monday). The staff email of the last Save is stored, never
  sent to the page; the last Save wins. The goals load on their own:
  "The goals could not be loaded." (with Try again) touches nothing
  else, and the brief failing does not touch them. A Save that fails
  keeps the box open with what was typed ("The goal could not be
  saved."). They are read when the section first shows and again only
  on a PRESSED Refresh — not on the automatic one. A reply always
  updates the goals; what someone is typing lives in the open box, which
  a reply never replaces nor closes (do not regress: what someone is
  typing stays) — so after Cancel the newest goal shows, not the one the
  box was opened on. The box is read-only while a Save is on its way
  (text typed then would be lost when the save lands). Closing it — Save,
  Cancel, Escape — gives keyboard focus back to that column's Edit /
  "Write one" button, unless the person has moved on to something else.
  From 450 characters "12 characters left" ("1 character left") stands
  beside "Everyone on the dashboard sees this.", in room kept from the
  start so Cancel and Save never move. A re-read that fails with goals
  on the page leaves them there under a quiet "The goals could not be
  updated." until the next good read; Try again waits for its request.
  Not in the audit log: they hold no patient information, and the row
  itself says who and when.
- Today at a glance: five tiles, a number with its words under it.
  Appointments = every session that is not cancelled, group sessions and
  no-shows included (builder's call; in the morning there are none),
  with the first and last start time, the count per practitioner and
  "2 cancelled, not counted" / "None cancelled". New patients, Approved
  visits running out and Herbal orders open = the rows of those
  sections. Without insurance on file = today's insurance appointments
  whose patient Practice Better answered has none — the Appointments
  tab's look-up and memory, shared — with "See it in Appointments"
  (opens that tab; the tile carries which line is the link, linkLine) /
  "All on file", and "2 could not be checked". On a day with no
  insurance appointment it says "None today" (BriefReply's
  `insurance.total` is 0): "All on file" about nothing would be an
  all-clear nobody earned. A zero is a grey 0; a tile whose part failed
  shows "—" and "Could not be loaded". Numbers never count up.
- New patients (owner's decision): an appointment today whose service
  has "Initial Visit" in its name, any capitals (isInitialVisit). One
  row per patient, their earliest such appointment; a group session is
  in nobody's list. "Forms complete" (grey, check) = every form request
  is completed; "Forms missing" + "Sent, not filled in:" and each
  form's name; "No forms sent" + "Nothing has been sent to this patient
  yet." ONLY when Practice Better answered with no request other than a
  "Herbal Medicine Receipt" (receipts are left out first);
  "Forms: could not check" when the look-up failed or did not finish,
  when the patient has more than one page (100) of requests, or when
  any request's `completed` is not true or false. Forms are asked on
  every load and never remembered (do not regress): a form can be sent
  after the brief said "Forms complete", and a remembered answer would
  keep that all-clear until midnight. Builder's calls:
  "Forms complete" means every form that was SENT is filled in — the
  page cannot know which forms should have been sent; a "Herbal
  Medicine Receipt" request is not counted among a new patient's forms
  (it belongs to the herbal orders).
- Approved visits running out: read from the internal notes of each of
  today's appointments (its own notes, as on the Appointments tab), on
  any service — the count decides (builder's call); a group session is
  not read. Three kinds of count, each a number, "/" or "of", and a
  number; the word in front of the count decides its kind: the approval
  ("Visit 4/5", "Visit #3 of 6"); the year ("Annual 23/24", "Annual
  Visit 9/20"; also "Yearly", "Annually", with or without "semi-" /
  "bi-"); the month (a month's name or short form, or
  "Month" / "Monthly", then "Visit": "Dec Visit 2/2"). The year's and
  the month's counts are read generously — a separator (".", ":", a
  dash) or a four-digit year may stand between the word and "Visit"
  ("Dec: Visit 1/2", "Mar 2026 Visit 2/2", "Annual - Visit 23/24") —
  and their matches are blanked out before the approval's pattern reads
  what is left, so neither is ever also read as the approval's count
  (do not regress: that is the confusion that matters). A count is
  refused when a digit, or a slash and more digits, follows
  ("Visit 12/10/2026" is a date) or when either number is 0;
  "Unlimited Visits" holds none. The owner's decisions, 2026-12-08: a
  count is read ANYWHERE in a note, because a note only ever carries its
  own appointment's counts ("does not have to be that strict", declining
  a stricter rule); and, after seeing real notes (`Annual 2/24 | Dec
  Visit 1/2`, `Annual Visit 9/20`, `Unlimited Visits`), the year's and
  the month's counts are read as well as the approval's and the pill
  says which limit it is. The newest note that holds any count decides,
  even if it flags nothing (a newer "Visit 2/5" is not overruled by an
  older "Visit 5/5"); from it, the first count of each kind.
  - Flags (visitsRunningOut, visitLook): last = used equals approved,
    over = more, one left = one less. "Last approved visit · 8 of 8",
    "One visit left · 4 of 5", "Over the approved count · 6 of 5"; "Last
    visit of the year", "One visit left in the year", "Over the year's
    count"; "Last visit of the month", "Over the month's count". One
    left is amber, last and over are the warning pill. A month's count
    is never flagged at one left (builder's call: with two visits a
    month every first visit would carry a pill). A row may carry more
    than one pill (approval, year, month, in that order) and is listed
    when it has at least one: by time, with every internal note of that
    appointment in full under "Internal note". The summary counts a row
    once: any last or over → "on a last visit", else "with one visit
    left".
  - Known and accepted limits (found in review — not bugs to find
    again): an approval count written after an ordinary phrase with a
    month word or a colon or dash ("last month visit 4/5", "approved
    thru Dec: Visit 7/8") is read as a MONTH's count, so its "one left"
    is not flagged (at the last visit it is flagged, under the month's
    name); "Annual max visits 23/24" is read as an approval count.
    Neither is a wrong flag. The clinic's notes are fields separated by
    "|", not sentences.
- Herbal orders (owner's decision): the open Practice Better tasks
  titled "🌿🍵Herbal Med <patient>" — once anything in front of the
  title's first letter is ignored, it begins with "Herbal Med", any
  capitals (isHerbalTitle; "Herbal Medicine" too). Staff tick the task
  in Practice Better when the order is finished, and it leaves the list.
  The page NEVER decides whether an order is done (do not add a rule
  that does: that is for staff to talk about). One line per order: when
  it is due, the patient, at most two tags, "Details".
  - Patient: our table's name by the task's linked client first,
    Practice Better's second, what follows "Herbal Med" in the title
    third, "Name not available" last.
  - Due: the first line of the note that IS "Due" and a readable
    month/day/year, with an optional weekday, and nothing else (`Due:
    SAT 12/12/26`, `Due 12/12/2026`); a line that only begins with "Due"
    ("Due: soon") is passed over. Once a line is read no later one is
    tried, and it must be a real date (a two-digit year is 20yy): an
    impossible one gives no due day from the note. Else the task's own due
    date; else "No due date" over "none found in the note". Shown as
    "Overdue" over "was due Fri, Dec 4", "Due today" over the day, or
    the day over "tomorrow" / "in 2 days" — calendar days in the
    clinic's timezone (dueLook). Soonest first (overdue on top), no due
    date last, ties by when the task was created.
  - "Owes $120" (amber): the first line that IS "Balance" (or "Balance
    due") and an amount read whole and nothing else, when the amount is
    above $0. A line with a thousands comma or a range ("Balance:
    $1,200") is not such a line and is passed over — a later "Balance
    $50" would be read; with none, no tag. The note is one press away.
  - "Receipt signed" (grey, check): the patient has a completed "Herbal
    Medicine Receipt" form request completed on a day strictly AFTER the
    order's "Date Ordered" line (if that cannot be read, the day the
    task was created), in clinic time (receiptSignedAfter). The same day
    is not enough (ruling, 2026-12-08): a patient who collects order A
    and orders a refill B that day signs A's receipt that day, and "on
    or after" showed B signed before its herbs existed. It needs ALL of:
    the patient has exactly ONE open herbal order, the task list was
    read complete, NO open herbal order lacks a linked patient (any such
    order could be this patient's other one — then no receipt is looked
    up for anyone that load, and none is taken from memory), and the
    patient's form requests were read in full. Builder's calls, so a
    receipt is never credited to the wrong order. Do not loosen this: a
    receipt on the wrong order says "done" about one that is not. No tag
    means nothing either way.
  - The task's note is shown as written: in full, under "Task note",
    only turned from Practice Better's HTML into lines (noteText). The
    page reads the Due, Date Ordered and Balance lines from it and
    nothing else. The details are collapsible (owner's decision): closed
    by default, "Show all details" / "Hide all details" in the heading;
    what is open stays open across a refresh (by task id), a reload
    starts closed.
  - More open tasks than 3 pages of 100: "There are more open tasks than
    could be read. This list is incomplete." — also when no order was
    read, instead of "No herbal orders are open." (do not regress: that
    would be an all-clear about tasks nobody read).
- The fold (motion is smooth, the owner's wish): `.ui-fold` in
  staff-theme.css, a grid row going from 0fr to 1fr in 260 ms while the
  note fades, and the chevron turns. Not AutoHeight (do not swap it in):
  that takes the note away at once on closing and glides an empty box.
  A closed fold is `visibility: hidden` — it cannot be seen, clicked or
  tabbed to. prefers-reduced-motion keeps only the fade. Elsewhere: the
  tab's content rises in like every tab's, the first content after
  "Loading…" fades up (ui-settle), a saved goal's words fade up, and a
  refresh moves no row — only "Updated" fades to its new time.
- Never read, copied or shown (do not regress): `sessionNotes` (the
  chart note), a form's answers (`completedForm`, `review`), a task's
  `clientNotes` and `attachments`. The parsers copy only the fields
  they name — tasks (parsePbTasks): id, title, notes, dueDate,
  dateCreated, clientRecord.id and the record's first and last name;
  form requests (parsePbFormRequests): form.name, completed and the
  clinic day of dateCompleted — so a field added tomorrow cannot reach
  a page. A missing or odd field loses that field or that row.
- Nothing is stored but the three goals. Names, notes, task text and
  form names live in the reply and on the open page: not in the
  database (the only other write is the audit row), never in the shared
  schedule copy, not in a log line, an error message or an address.
- What it costs Practice Better (10,000 a day, 5 a second for
  everything the clinic does): ONE sign-in per load, handed to every
  request of that load (fetchDaySessionItems and fetchOpenTaskItems
  take it, as fetchClientRecord and fetchFormRequestItems do; called
  without one — the Appointments tab, the Expected list — they sign in
  themselves). If that sign-in fails, nothing is read: both parts are
  null and the page treats it as a failed load. With it, today's
  sessions (a page of 100, at most 4) and the team's open tasks (1–3
  pages of 100: `/consultant/reminders` with
  `completed=false&type=consultant` — see the gate below) are read at
  the same time; then the look-ups: one form-request read per new
  patient and per patient whose receipt is to be checked
  (`/consultant/formrequests?records=<id>`, one page of 100; one read
  serves both), and one record per insurance patient not already known
  to have insurance. All of a load's look-ups go through one limiter
  for that load, src/lib/lookup-pool.ts (runLookups, the Appointments
  tab's code): at most 4 at once (LOOKUPS_AT_ONCE), starts at least 150
  ms apart (LOOKUP_SPACING_MS), none started after 8 s
  (LOOKUP_BUDGET_MS), in this order: forms, insurance, receipts. One
  limiter PER LOAD: two loads at the same moment (two computers) pace
  separately — known; a process-wide limiter is not built. What was not
  reached is "could not check" or no tag. The only answer remembered is
  a signed receipt, in the server's memory for the clinic day, by task
  id (at most 2,000): it cannot go back within the day. Forms are asked
  on every load (see New patients); insurance on file is the
  Appointments tab's memory. Everything else is asked again on every
  load. The memory is a saving only: after a restart the patients are
  asked again.
- Refreshing: the brief loads when its tab is first shown, then stays
  mounted. It refreshes by itself once it is 15 minutes old (REFRESH_MS;
  builder's call) while this tab is showing and the browser tab is
  visible — at once on coming back to a stale one — and on Refresh,
  which rests 30 seconds after any load (REFRESH_REST_MS) and also
  re-reads the goals. These refreshes are not activity for the
  dashboard lock. A refresh never blanks the page; only the reply to
  the latest request is shown. A refresh that fails keeps the brief
  under "The brief could not be updated. This brief is from 7:42 am."; a
  first load that fails shows the error and Try again. A reply with
  NEITHER part (Practice Better down, or the load's sign-in failed) is a
  failed load too (mergeBrief answers "failed"): on a refresh the brief
  stays under "Practice Better could not be reached. This brief is from
  7:42 am."; on a first load there is ONE banner, "Practice Better could
  not be reached.", with Try again, and no section repeats it. First
  load: every heading is on the page at once with "Loading…". More
  sessions than could be read: a caution banner says some may be
  missing. Only that page-level failure banner is an alert; a section's
  failed or kept message and "Loading…" are statuses, so an outage is
  not three alerts at once.
- One part failing never blanks the page, and a refresh with a part
  down never wipes that part off it (do not regress: good content must
  not give way to an error). On a refresh of the SAME clinic day, a part
  Practice Better could not give is kept from the brief on screen
  (mergeBrief in brief-look.ts, pure, tested), with the time it was
  really read — kept twice, it keeps the first time — and its sections
  say above their content "Practice Better could not be reached for
  this part. This list is from 7:42 am." with Try again; the tiles are
  counted from what is shown. Nothing is kept across a change of day.
  With nothing to keep (a first load, a new day): sessions unreadable —
  New patients and Approved visits each say "Practice Better could not
  be reached for this part. The rest of the brief is up to date." with
  Try again, and the four tiles fed by sessions show "—"; Herbal orders
  still show. Tasks unreadable: the same, in Herbal orders and its tile
  only. Our patients table unreadable: 500 "Database error" for the
  whole brief (names would be wrong everywhere).
- Mounting (builder's calls): the brief is mounted only once it is
  shown (an address with another ?tab does not load it), and Check-ins
  now loads the first time it is opened instead of with the page (do
  not regress: loading either unseen would write a "viewed" row to the
  audit log for a list nobody looked at). Patients is still mounted
  from the start.
- On paper: the Print button. Asked for by the owner on 2026-12-09,
  before #97 was merged: "add a print button to print this brief out for
  staff to see. Print in a newspaper format. Something easy to view for
  staff. Consider that older tech illiterate staff / doctors will be
  viewing this printout." Design: the addendum "a printed brief" at the
  end of the design; the approved look is
  docs/superpowers/specs/2026-12-08-daily-brief-print-mockup.html (made-up
  patients). The paper is src/app/admin/dashboard/BriefPrint.tsx, its CSS
  brief-print.css (every class `bp-…`).
  - The owner's decisions: laid out like the front page of a newspaper;
    in colour ("If we need it to be black and white, we can print it
    that way"); each section stays together on one page; the look of
    the mockup, approved.
  - What it is: a masthead — the clinic's name, "For staff only · shred
    at the end of the day", "As of 7:42 am", "The Daily Brief" and the
    date on a band ("Monday, December 7, 2026") — then the three goals
    as the headlines ("No goal written." for an empty one), the five
    numbers in tinted boxes,
    and New patients today, Approved visits running out and Herbal
    orders, each list in two columns. US Letter, portrait. Large type
    for readers not at home on a screen: names 14.5 pt, text 12.5 pt,
    nothing under 9 pt.
  - The goals on paper are the SAVED ones, never a half-typed edit (a
    box open on the screen is not what prints). A goals read that failed
    prints its line in their place: the screen's own "The goals could
    not be loaded." (GOALS_NOT_LOADED) and " See the dashboard." A
    re-read that fails with goals on the page leaves them on the paper,
    as on the screen. Print waits for both the brief and the goals:
    `onGoals` says undefined until the goals have answered (loaded or
    failed), and until then the Print button is disabled and
    `data-print` is not set, so a print never drops the goals silently.
    It waits for the WHOLE brief too: not while the first stage (below,
    "In two stages") is on screen.
  - It prints what is on the screen at that moment and nothing else
    (builder's call): the same people and the same words — labels, pill
    words, summaries and empty lines come from brief-look.ts, never
    worded a second time (the service line, the goal periods, the day's
    title and herbal's empty line are one function each, shared with
    the screen; the due line is dueLineOnPaper over dueLook, so the two
    cannot disagree); a part kept from an earlier load says "This list
    is from 7:42 am; it could not be updated." (keptLine); a part that
    could not be loaded says "Could not be loaded. See the dashboard.";
    an incomplete day or list is a caution as on the screen, with "⚠"
    in the warning colour; "Forms: could not check" stays plain words,
    never a warning. It asks Practice Better nothing, makes no
    file and stores nothing: the browser prints the open page. The time
    on the paper is when its figures were read (asOfLine), not when the
    button was pressed — that is what a reader needs (builder's call).
    Herbal orders print with the task note open (paper cannot be
    pressed) and an empty box to tick with a pen (builder's call).
  - Always light, whatever theme the dashboard is in (builder's call:
    paper is white; do not regress). Its colours are LITERAL in
    brief-print.css — the
    screen's section colours in their light-theme values, each beside
    the name of the staff-theme.css variable it mirrors (change one,
    change the other) — with `color-scheme: light` and
    `print-color-adjust: exact` so the tints and the date band print.
    Every status is its words AND a mark as well as a colour: "⚠" and
    capitals for a warning ("⚠ FORMS MISSING"), "●" for something to
    watch or due today ("● Owes $120"), "✓" for something done ("✓
    Forms complete") — capitals by CSS, the words unchanged — so a
    black-and-white print loses nothing but the colour (builder's call).
    The look guard is not involved: `bp-` classes are plain CSS.
  - The Print button sits beside Refresh (disabled until a brief is on
    screen and the goals have answered) and calls the browser's print.
  - The paper exists only while the Daily Brief is the tab on show and
    a brief is on screen and the goals have answered (do not regress:
    printing any other tab must be
    exactly what it was — no sheet, no page size, no audit row).
    BriefPanel then puts `data-print="brief"` on `<html>` (and takes it
    off when the tab is left or unmounted) and renders BriefPrint; every
    print rule hangs off `html[data-print="brief"]` inside `@media
    print`, and on a screen the sheet is `display: none`. What is not
    paper carries `data-print-hide` (the dashboard's header and corner
    kiosk link in page.tsx, the brief's screen content, the lock's
    one-minute notice in DashboardLock.tsx); the photo goes by its class
    (`.staff-backdrop`); the page's two wrappers in page.tsx carry
    `data-print-flat` so they neither pad nor stretch the sheet (found by
    that attribute, never by a Tailwind class or a tag, which a restyle
    could change). The page size, margins and foot are an `@page` rule
    that BriefPrint renders itself (pageRule, built from the day), not
    one in the CSS file, which would apply it to every print —
    brief-print-css.test.ts holds the file to this (only `.bp-sheet {
    display: none; }` outside `@media print`, every selector under
    `html[data-print="brief"]`, no `@page`). That rule is an inline
    `<style>`: it depends on the content-security policy's `style-src
    'unsafe-inline'` (next.config.js) — do not tighten one without the
    other.
  - The masthead is a `<div>`, not a `<header>`: the site's
    src/app/ui/globals.css hides every header and footer in print (for
    the printed privacy notice).
  - Sections never split (the owner's rule; do not regress). The top
    block (masthead, goals, numbers) and every block of a section are
    `break-inside: avoid`: a section that does not fit in what is left
    of a page starts on the next one, leaving white space behind it. No
    person or order is cut in two. A section's title, summary, kept
    sentence and caution are INSIDE its first block, so they always go
    with it — `break-after: avoid` alone is not honoured by Safari or
    Firefox. The two columns are two REAL halves of the list (twoHalves
    in brief-look.ts, pure, tested), never CSS columns (do not swap them
    in): with CSS columns the browser does not know a section's true
    height when it keeps it on one page. twoHalves makes the TALLER half
    as short as it can be, a tie going to the left (it replaced a rule
    that made the left half always the taller and pushed the mockup's
    day onto a third page).
  - The weights are printed HEIGHT in points, the same unit for a
    person and an order (personPrintWeight, orderPrintWeight in
    brief-look.ts, tested), from the paper's own type and checked
    against Chromium's print on 2026-12-09 (estimates 1–10 % above what
    was measured — they lean high on purpose). They count what takes a
    line at half the page's width: a name that wraps, a service line
    over about 38 characters (two lines), each missing form, each visit
    flag's pill (a long label wraps to two lines), the rows of pills
    under an order, every line of a note and every line a long one
    wraps to. The weights used to be "lines" written inside
    BriefPrint.tsx, untested: a line meant 18 pt in an order and 25 in
    a person, so a page took six orders when it holds eight and the
    clinic's seven orders printed as six and "continued" over one.
  - A section longer than a page is cut into consecutive groups
    (pageGroups, tested): a group closes before the item that would make
    the TALLER of its two halves higher than the budget — one column of
    a US Letter page under a section's heading, PRINT_GROUP_BUDGET =
    705.6 pt less 52 (title and summary), less 20 for a kept sentence
    and 22 for a caution (printBudget). An item taller than that is a
    group by itself (it then breaks across pages, left half only). Seen:
    a page holds eight orders with five-line notes (four a column) and
    fourteen new patients with a wrapped service line and a pill (seven
    a column). Each group is a block of its own, kept whole, with its
    own two halves; every block after the first is headed "<the
    section's title>, continued · Mon, Dec 7" in the section's colour
    (continuedLine) — the day dates a loose page in every browser. So a
    long list reads straight on, page after page. Only such a section
    may break, and only between its blocks; a list that fits is one
    group.
  - Audit: every print writes a row, every time — action brief_print
    ("Printed the daily brief"; detail = the day; patients = those named
    in New patients, Approved visits and Herbal orders who are in our
    table, printedPatientIds) — with recordStaffAction, not the
    once-per-15-minutes one: the paper is what leaves the dashboard's
    lock, like an export. It is sent from the window's `beforeprint`, so
    the browser's own Print command is logged as well as the button; a
    second `beforeprint` within 2 s (PRINT_ONCE_MS — the button followed
    by the browser's command, a preview redrawn) writes nothing more, so
    one print is one row. The request (POST /api/admin/brief/print,
    `keepalive`) is not waited for and its failure, 401 or 423 is
    ignored: the print is never held up or stopped by it (it fails open,
    like the log). The route is a dashboardRoute (401; 423 when locked,
    and then no row): 400 "Bad request" unless the day is the clinic's
    today or yesterday (a brief left open past midnight) and the ids are
    at most 300 UUIDs; each id is written once, lower-cased; 200 also
    when the row could not be written. The ids come from the page, so
    they are only as good as what the browser sent: the authoritative
    record of who was SHOWN is the brief_view row the server wrote when
    the brief was loaded. Known, accepted: opening the print dialog and
    cancelling it still writes "Printed the daily brief" — the row is
    written when the browser is ABOUT to print, the safe direction; and
    a print in the narrow window where the server has already locked the
    dashboard but the page still shows the brief is answered 423 and
    writes no row (the route locks with the dashboard, like every
    dashboard route).
  - The foot of every page (builder's wording; the owner saw it in the
    mockup): "This page names patients. Keep it at the front desk and
    shred it at the end of the day." at the left, "Daily Brief · Mon,
    Dec 7 · Page 2 of 3" at the right (pageFootContent, the day from
    `reply.day`), in Arial / Helvetica (the page's own fonts have hashed
    names there). It is page-margin text, which Chrome prints; Safari and
    Firefox print none, so there pages 2 and later carry only the
    "continued" headings' day, and the masthead's "For staff only · shred
    at the end of the day" carries the reminder — print from Chrome. The
    section emoji print, as on the screen.
  - Seen: walked in Chromium against a simulated server (twice, the
    second time on 2026-12-09 after the review) — the mockup's own day
    prints on 2 pages, dated at the foot of both; 7 and 8 orders with
    five-line notes are one block on one page, 9 and 12 two blocks, the
    second "Herbal orders, continued · Mon, Dec 7"; 13 and 14 new
    patients with long service names fit one page, 15 do not; five visit
    rows with two flags and a three-line note each stay whole; goals
    that failed, a kept part, an empty day and a part not loaded each
    say so; a note's indentation survives; from the dark look the paper
    is the same, pixel for pixel; another tab prints as before, with no
    audit request; one `beforeprint` is one request. NOT seen: a real printer, printing
    from Safari or an iPad (the page-margin foot above all), and a real
    day printed by the owner.
- In two stages (src/lib/staged-reply.ts, tested; asked for on
  2026-12-09: "improve the speed"). Most of a load is the per-patient
  look-ups, so the route answers in lines (NDJSON): first the brief as
  soon as sessions, tasks and names are in, with `checking: true`, forms
  "Forms: checking…" (grey, no pill), the insurance tile "—" over
  "Checking…" and no "Receipt signed" yet; then the whole brief on the
  last line. No stage-one line when there is nothing to look up. Only
  the first load of a day shows stage one: a refresh keeps the brief on
  screen until the whole answer is in (do not regress: a refresh must
  not turn "Forms complete" back to "checking"). If the whole answer
  never comes, what was checking becomes "could not check"
  (settledBrief) — never a "checking" that stays. One request, one
  Practice Better read, one audit row (written with the last line). The
  headers say `no-store, no-transform`: without no-transform Next.js's
  gzip holds the first line back until the end (neverCached keeps any
  Cache-Control that has no-store in it). Seen through `next start`
  with gzip asked for: the first line at 31 ms, the last when the load
  ended. NOT seen: through Google's load balancer on the live site.
- The routes are dashboardRoutes (401, 423 when locked, no-store). GET
  /api/admin/brief: `day`, `fetchedAt`, `today` (null = sessions could
  not be read) and `herbal` (null = tasks could not be read) — both
  null when the load's sign-in failed; 500 "Database error". GET
  /api/admin/brief/goals: the three goals, month, week, day. PUT
  {period, text}: 400 "Bad request", "Unknown goal" or "A goal is at
  most 500 characters."; 500 "Database error".
- Audit: action brief_view ("Viewed the daily brief"; detail = the day;
  patients = those named in New patients, Approved visits and Herbal
  orders who are in our table), at most once per 15 minutes for the
  same person and day (recordStaffActionOnce). No row when neither part
  loaded (nothing was shown).
- Known, accepted limits (found in review — not bugs to find again):
  (1) a receipt for an earlier order, signed days AFTER a refill was
  ordered, is credited to the refill — what Practice Better sends
  cannot tell the two apart; (2) with the "anywhere in the note" rule,
  a date written after the word "visit" without a year reads as a
  count — in December "Next visit 12/9" would show "Over the approved
  count · 12 of 9" and "visit 12/12" "Last approved visit · 12 of 12"
  (the owner's decision; the note is shown beside the pill); (3) the
  three kinds of count have not yet been run against real notes (the
  owner's check of 2026-12-07 was under the single-count rule); (4) a
  Herbal Med task created as a task assigned to a CLIENT, not a team
  task, would not be listed (`type=consultant`); (5) Practice Better's
  timestamp format for `dueDate`, `dateCompleted` and `dateCreated`
  (with or without an offset) is unverified; (6) the page's behaviours
  — the goal editor surviving a refresh, long notes wrapping, the fold —
  are held by a browser walk that is not in the repository (the project
  has no component tests); (7) the printed brief has been seen only as
  Chromium's print output: not on a real printer, not from Safari or an
  iPad, not of a real day (see "On paper").
- What the gate found (the owner's two runs of the shape check,
  2026-12-08): G1 — the site's key sees the tasks; the Herbal Med tasks
  are the team's `consultant` tasks (7 open, team-shared), while the
  untyped list is mostly tasks assigned to clients — which is why
  fetchOpenTaskItems sends `type=consultant`. G2 — 7 of 7 carry a client
  record and a text note; a readable Due line in 6, an Ordered line in
  6, a Balance line in 5; none has a due date of its own. G3 —
  `records=` narrows form requests to the patient, `completed` is a
  boolean, at most 22 requests for a patient. G4 — on Monday 2026-12-07
  (29 sessions) a count was read in 16 notes: 3 on a last visit, 2 with
  one left, none over (under the single-count rule, before the year's
  and the month's counts were added).
- Shape check: scripts/pb-brief-shape.js (lines built in
  scripts/pb-brief-shape-lib.js, tested; the request helpers it shares
  with pb-appointments-shape.js are scripts/pb-request.js) prints counts
  and type names only — never a title, a note, a name, an id or a token
  — so its output can be pasted into a chat. The owner runs it in a
  terminal of their own (node scripts/pb-brief-shape.js [YYYY-MM-DD];
  deploy/RUNBOOK.md, "Checking what Practice Better sends for the Daily
  Brief"). Run it again if the brief ever seems to miss tasks or forms
  Practice Better does show. The nine patterns (herbal title, Initial
  Visit, receipt form, the three visit counts, Due, Date Ordered,
  Balance) exist in TWO copies, because a script cannot import from
  src; brief.test.ts holds each pair together. Change both.
- Pieces beside the files above: lookup-pool.ts (the limiter's code,
  shared with the Appointments tab); fetchOpenTaskItems and
  fetchFormRequestItems in practice-better.ts (the task list walks pages
  through fetchPagedItems, shared with fetchDaySessionItems); shownName
  in appointments.ts (the name rule, one copy for both tabs);
  BriefPanel.tsx and the `Brief*.tsx` pieces beside it (NoteBox and
  WRAP in BriefSection.tsx); Pill (admin/ui/StatusPill.tsx);
  `.ui-section-edge`, `.ui-edge-*` and `.ui-fold` in staff-theme.css;
  supabase/migrations/0024_daily_brief.sql. On paper: BriefPrint.tsx and
  brief-print.css (brief-print-css.test.ts; the sheet's words in
  BriefPrint.test.tsx); twoHalves, pageGroups, PRINT_GROUP_BUDGET,
  printBudget, personPrintWeight, orderPrintWeight, dueLineOnPaper,
  keptLine, continuedLine, pageFootContent, asOfLine and
  printedPatientIds in brief-look.ts; the print route
  src/app/api/admin/brief/print/route.ts (src/lib/brief-print-route.test.ts);
  `onGoals` in BriefGoals.tsx (the saved goals, handed to the paper;
  undefined until they have answered);
  supabase/migrations/0025_audit_brief_print.sql (merged separately, as
  #98).

## Dashboard check-ins

Dashboard → Check-ins (src/app/admin/dashboard/CheckinsPanel.tsx). Rules
are pure and tested: src/lib/visit-stats.ts (status, times, summary, CSV)
and src/lib/checkin-range.ts (date ranges); the reads are
src/lib/checkins-server.ts. No new table or column: everything is read
off the timestamps a visit collects on the rooms board.

- Status per check-in (checkinStatus): Waiting · n min / Next up / Called
  / With doctor (with the room) while it is on the board; Finished = the
  doctor saw them and the room was marked ready; Removed = ended without
  being seen (a no-show, a mistake); Not closed = never finished and
  older than the board's 12 h window.
- Once the doctor has been in, the patient follows the ROOM's timer and
  is shown under the words on the room's tile (owner's decision: "match
  the board"): In Use (timer running, or paused) / Remove Needles (time
  up) / Overtime / Setting Up (needles out, not yet "Room ready"). "With
  doctor" is only the gap before the timer is started. The words come
  from ROOM_STATUS_LABEL (room-status.ts), which the tile uses too — do
  not write them a second time. A visit carries no timer: the list reads
  the room's timer columns with each check-in (`room_timer`). Only a
  patient the doctor has SEEN follows it — someone lined up for that
  room, or called and still waiting, is not on that timer.
- The pill turns when the timer does, not on the next refresh: the list
  re-reads the clock at the moment the next timer ends or goes into
  overtime (nextStatusChangeMs). It uses the computer's own clock, so it
  can be a few seconds off the board.
- Times: wait for a room = check-in → called; wait for the doctor =
  called → seen; whole visit = check-in → done (only visits that were
  seen). The summary shows the MEDIAN ("typical") with the count and the
  longest — not the average: one forgotten "Room ready" would otherwise
  turn a 45-minute visit into a 15-hour one and drag the number with it.
- The numbers describe the whole range, not the page on screen: the API
  reads the range's timestamps (no names) separately, up to 20,000
  check-ins, and says so if the range was larger. If that read fails the
  list is still shown, without numbers.
- Ranges are calendar days of the computer the dashboard is open on,
  stepped as days, never as 24 hours (clock-change days are 23 or 25
  hours long). "Custom" opens on the last 30 days and cannot go past
  today; dates typed the wrong way round are swapped.
- A range that reaches today keeps itself current: at once on the rooms
  board's "flow-updated" hint — and its "rooms-updated" one, because a
  pause or "needles out" moves no patient but changes a status (used as
  a hint only; what that message carries is not read) — and once a
  minute. A refresh never blanks
  the list ("Loading…" is only for a new range), does not run while
  another dashboard tab is showing, and does not run once "Load more" has
  been used (it would throw the older pages away under the reader).
- Export CSV exports EVERY check-in of the range (it pages through the
  API), with status, room, each timestamp and the three times. Cells
  that a spreadsheet would run as a formula (=, +, -, @ first) get an
  apostrophe in front; the file starts with a BOM so Excel reads accents.
- Check-ins and Patients stay mounted when the other tab shows (a
  half-typed search survives a tab switch); Setup's panels load the first
  time Setup is opened. Sync moved to Setup: it used to sit between the
  search box and its results.
- Errors on the dashboard use one red (text-ui-error / bg-ui-error-fill).

## Dashboard appointments (migration 0023 — applied 2026-12-07)

Dashboard → Appointments (src/app/admin/dashboard/AppointmentsPanel.tsx).
Design: docs/superpowers/specs/2026-12-07-dashboard-appointments-design.md.
It exists so the owner stops opening every appointment in Practice
Better to see what that patient pays: one clinic day, in time order,
Time · Patient · Service · Fee · Paid · Insurance · Internal notes.
Rules are pure and tested: src/lib/appointments.ts (what a Practice
Better reply means, what a row shows); the reads are
src/lib/appointments-server.ts; the route is
src/app/api/admin/appointments/route.ts; wording and pill looks are
src/app/admin/dashboard/appointment-look.ts.

- EVERY row shows everything, the same way, whatever the fee and whether
  it is paid (owner's decision). Nothing is hidden, dimmed, sorted or
  grouped by an amount: the fee is read down one column, and that is the
  minutes saved. Only the Paid pill, the insurance flag and a $0 fee
  differ from row to row. Do not regress.
- A fee shown as exactly $0 (from Practice Better or "COPAY $0" in a
  note) tints its whole row red and the "$0" is red and bold, so the row
  is obvious to skip (owner's request, 2026-12-21). The tint is
  st-overtime-bg with st-overtime text, so the look guard and the
  contrast test hold. "—" (fee not sent) is unknown, never $0, and is
  not tinted.
- Fee (feeShown): the appointment's own fee when it is above $0. When it
  is $0 or was not sent, the co-pay written in THAT appointment's
  internal notes, newest note first, shown with "(from note)". Otherwise
  the fee as sent. A fee Practice Better did not send is "—", never
  "$0": a visit we know nothing about is not a free one. Many insurance
  appointments are booked at $0 with the co-pay written in the internal
  note, so "(from note)" is an everyday sight. The pattern is
  COPAY_PATTERN: the first amount after "copay" / "co-pay" / "co pay",
  any capitals, with or without "$", ":" or a space; a comma or a period
  may follow it ("COPAY $10, Visit 4/5", "Copay $10."), but not a
  digit, "%", or a comma, period or slash with more digits — so a
  percentage, a date, a fraction, a thousands separator or an amount it
  cannot read whole ("copay 12.5%", "COPAY 12/10/2026", "copay 4/5",
  "$1,000", "$10.505") is refused and no co-pay is found. "COPAY $0"
  is a co-pay of $0, "copay waived" is none. Nothing else in a note is
  interpreted ("Visit 4/5" and "Expires …" are shown, never read). Money
  arrives in cents (formatMoney).
- Notes: every internal note of this appointment, newest first, each in
  full as plain text (noteText: Practice Better sends small pieces of
  HTML; tags go, entities are decoded after). Never a note from another
  appointment. A booking note (`notes`) sits under the service, not in
  the notes column. Practice Better's `sessionNotes` — the clinical
  chart note — is NEVER read, copied or shown: the parser copies only
  the fields it names, so a field added tomorrow cannot reach a page. Do
  not regress.
- Paid: Practice Better sends "paid" or nothing at all (`unpaid` and
  `partial` have not been seen); the word is read trimmed and in any
  capitals, and any other word is no status. The owner asked for a yes or
  no, so no status reads "Not paid" (paymentLook); the data keeps `null`,
  only the page words it. A group session shows "—" for fee and paid,
  whatever Practice Better sent.
  "Paid" is green with a check (owner's decision, 2026-12-11).
- Prepaid (owner's request, 2026-12-11: visits that are part of a package
  "don't need to be charged"): a visit booked against one of the
  patient's active Practice Better packages shows "Prepaid (package)"
  (blue, a check) in the Paid column instead — or "Package not paid"
  (the look of unpaid) when the package itself is not paid; a $0
  package counts as paid. A session does not say it is in a package:
  only a package fetched BY ITSELF lists its sessions (`sessionHistory`).
  So each load reads the list of active packages once
  (fetchActivePackageItems: status=confirmed, expired=false, up to 3
  pages of 100), and then fetches by itself (fetchPackageInstance,
  through the same limiter as insurance) only a package whose holder has
  an appointment on the day shown. Which session is in which package is
  remembered for the clinic day (the insurance memo); whether the package
  is paid is read on every load. No answer is not "not prepaid": a read
  that failed or was not reached leaves the ordinary Paid pill. Known
  limits: only packages active NOW are seen (a past day's visit from a
  package that has since expired is not marked); the parser copies only
  a package's id, holder, paymentStatus, fee and session ids. NOT yet
  seen against real data: that the site's key may read packages and that
  `sessionHistory` carries the session ids (checked in PB's spec only).
- Insurance — only for an insurance service. isInsuranceService: the name
  begins with the word "Insurance" (the clinic's two: "Insurance 🏥
  Follow Up Visit" and "Insurance 🟢🏥 Initial Visit"). Worker's
  Compensation and Personal Injury are not, and a third service named
  the same way is picked up by itself. Three answers: "On file" (and the
  payer's name when the policy has one), "No insurance on file" (a
  warning pill; the summary line counts these), "Could not check". "On
  file" is read from the patient's OWN Practice Better record
  (`profile.healthInsuranceProfile.policies`; insuranceFromRecord): the
  record inside a session never carries it. "None" only when the record
  has a profile whose healthInsuranceProfile is absent or null, or holds
  no policies (absent, null or []); "on file" only when the policies are
  a list with at least one object in it (each payer named once); any
  other shape — a word where a list belongs, a list of no objects — is
  "Could not check". "No insurance on file" is shown ONLY when Practice
  Better was asked and answered that there is none; a look-up that
  failed, found no record, got a record that says nothing, or did not
  finish in time is "Could not check" — never the flag, never silence.
  Do not regress: a wrong flag sends the front desk after a patient who
  has insurance. Nothing more of the policy is shown. The answer is
  about the record as it is now, also when a past day is open.
- What it costs Practice Better (10,000 a day, 5 a second for
  everything the clinic does): the day's list signs in once, and the
  load's look-ups share one more sign-in (none at all on a day with no
  patient's appointment); the active packages, 1–3 requests, on any day
  with a patient's appointment, plus one per package held by a patient on
  that day (see Prepaid); one look-up per patient with an insurance
  appointment, through the dashboard's look-up limiter (runLookups,
  src/lib/lookup-pool.ts — the same code as the Daily Brief's, one
  limiter per load; the
  INSURANCE_LOOKUP* names stay in appointments-server.ts as aliases):
  at most four at once (LOOKUPS_AT_ONCE), each
  started at least 150 ms after the one before
  (LOOKUP_SPACING_MS) — quick answers must not turn into a
  burst, since the 5 a second is shared with the kiosk and the rooms
  board — and after 8 s
  (LOOKUP_BUDGET_MS) no more start and the rest are "Could not
  check". A "yes" is remembered in the server's memory for the clinic
  day (the patient's Practice Better id and the insurer's name, at most
  2,000), so each patient is asked about once; a "no" is asked again on
  every load, which is why the flag goes away on the next refresh once
  the insurance is entered. The memory is a saving only: empty after a
  restart, the patients are simply asked again. The Daily Brief's
  insurance tile uses the same look-up and the same memory.
- Nothing is stored. The details live in the reply and on the open page:
  not in the database (the only write is the audit row), never in the
  shared schedule copy (day_schedule_cache holds no names and no money —
  do not add them to save requests), not in a log line, an error message
  or an address. The day is the one thing in the address: it is not
  patient information.
- The route (GET /api/admin/appointments) is a dashboardRoute: it locks
  with the dashboard (423 after 30 minutes unused), and the locked
  dashboard takes the panel off the page. 400 for a day that is not a
  real YYYY-MM-DD within 366 days of the clinic's today (parseDay), 502
  when Practice Better cannot be reached, 500 "Database error" when our
  patients table cannot be read. Names: our patients table by
  pb_client_id first, Practice Better's name second, "Name not
  available" last. A session with no id or start time, or on another
  clinic day, is dropped; a missing or odd field loses that field, not
  the row.
- Audit: action appointments_view ("Viewed appointments"; detail = the
  day; patients = those matched in our table), written at most once per
  15 minutes for the same person and day (recordStaffActionOnce), so the
  five-minute refresh does not bury the log. Migration 0023 adds the
  action to the table's check; it was applied on 2026-12-07. (Were the
  row refused, the list would still show: the log fails open.)
- The page: loads when the tab is first opened (it then stays mounted),
  refreshes by itself once the list is 5 minutes old while this tab is
  showing and the browser tab is visible (at once on coming back to a
  stale list), and on "Refresh", which rests 30 seconds after any load.
  These refreshes are not activity for the dashboard lock. A refresh
  never blanks the list ("Loading…" is only for a new day); only the
  reply to the latest request is shown. A new day comes in two stages,
  like the Daily Brief's ("In two stages"): the list first, insurance
  "Checking…" (grey words) and "checking insurance…" in the summary
  line, then the whole list; a refresh shows only the whole one. If
  Practice Better cannot be
  reached, the list on screen stays under a banner with the time it is
  from; with no list, the error and "Try again". A day with more
  sessions than were read says so. ‹ › step calendar days; "Today"
  follows the server's today (the clinic's), not the computer's clock.
  ‹ › change the day shown at once but ask for it only 400 ms after the
  LAST press (DAY_STEP_WAIT_MS), so stepping five days back is one load,
  not five (each asks Practice Better for the day and for every patient
  with an insurance appointment that day, and writes an audit row);
  "Today", Refresh, "Try again" and the automatic refresh ask at once.
  Cancelled sessions (`cancelled`, or a confirmation status "cancelled" /
  "canceled") are counted in the summary line, not listed. A group
  session is one row ("Group session"; no insurance look-up). A no-show
  ("noshow", "no-show", "No Show", "no_show") carries a "No-show" tag.
  No dollar total, no export: part of any total would come from free
  text and look more certain than it is.
- Shape check: scripts/pb-appointments-shape.js (lines built in
  scripts/pb-shape-lib.js, tested) asks Practice Better for one day and
  prints counts and type names only — never a value, a field name found
  in the data, an id or a token — so its output can be pasted into a
  chat. The owner runs it in a terminal of their own (node
  scripts/pb-appointments-shape.js [YYYY-MM-DD]). Run it again if
  Practice Better's reply ever seems to have changed (a fee that stops
  showing, a flag that appears everywhere). The co-pay pattern and the
  insurance-service rule exist in TWO copies, because a script cannot
  import from src; appointments.test.ts holds them together. Change
  both.
- Checked against Practice Better on 2026-12-07: the list of sessions
  carries fee, payment status and internal notes as a single
  appointment does; the fee is in cents; a client record fetched by
  itself carries the insurance and the one inside a session does not —
  which is why insurance is a per-patient look-up. Pieces beside the
  files above: Pill (admin/ui/StatusPill.tsx), fetchClientRecord
  (practice-better.ts, takes a token already had).

## Staff look (dashboard and rooms board)

Design: docs/superpowers/specs/2026-11-21-dashboard-refresh-design.md
(the rooms board gets the same look next:
2026-11-22-rooms-board-refresh-design.md). Colours, ledges and
animations: src/app/admin/staff-theme.css; pieces: src/app/admin/ui/
(Button, Segmented, Panel, Tag, Banner, StatusPill, AutoHeight,
ThemeSwitch, Backdrop, styles.ts); the theme rule: src/lib/staff-theme.ts
(pure, tested).

- Rectangles are pressed, pills are read. What can be pressed is raised
  on a hard ledge (buttons, the thumb of a switch, the open tab), what is
  typed or chosen in is sunken (fields, a switch's track), what holds
  work is a raised panel, and what is only read is flat (status pills,
  tags, rows). A status is always a pill and never a button.
- No blurred shadow, anywhere (owner's decision: "sharp edges, not the
  soft fall-off"). Depth is a solid ledge — a box-shadow with zero blur —
  and faces are solid colours, no gradients.
- Every colour is a `ui-*` Tailwind name backed by a `--ui-*` variable,
  defined once per theme. Text is at least 4.5:1 on the surface it sits
  on. staff-theme.test.ts fails on: a variable missing from one theme, a
  pair below 4.5:1, a shadow with a blur, and — in the dashboard or the
  shared pieces — any class that is a Tailwind palette colour
  (text-white, bg-black, text-red-500…), one of the site's old names
  (brand-, cream…), a literal colour (text-[#…]), a named colour thinned
  with an opacity (bg-ui-panel/50) or a shadow that is not one of the
  five ledges. The detector is src/app/admin/look-guard.ts (tested on
  its own: a guard that lets things through is worse than none). The
  exceptions are listed in the test with their reasons — today two:
  YouTube's red and Spotify's green on the music source switch.
- Each of the eleven check-in statuses has its own colour AND shape
  (pillLook, tested): still on the board = filled pill with a dot; on
  the room's timer = filled pill with a clock, a bell once the time is
  up; finished / removed = grey with a mark; not closed = outline with a
  warning. Never tell statuses apart by colour alone.
- Theme: one choice per browser (localStorage `rac-staff-theme`:
  system | light | dark; default system). While a themed page is mounted
  `<html>` carries `data-staff-theme` — everything hangs off it — and it
  is taken off when the page is left (use-staff-theme.ts), so the kiosk,
  the TV and the public site cannot be themed. The dashboard's layout
  inlines a script that sets it before first paint (no flash); the
  script and the hook must agree (staff-theme.test.ts runs them against
  each other). Storage being blocked must never break the switch.
- The staff login page (login/page.tsx + LoginCard.tsx) has the look
  but no switch of its own: it shows the choice made on this browser.
  With nothing chosen it does what the page being signed in to does
  (loginThemeFallback, tested): on the way to the dashboard it follows
  the computer; on the way to the rooms board, the kiosk or nowhere in
  particular it is dark — so signing in never flips the look, and a wall
  tablet's login screen does not turn light by day. Its pre-paint script
  is in the page, not a layout: only a page is given `?next=`.
- A photograph sits behind the page, one per theme (public/staff-bg-*.jpg,
  about 300 KB each, a fixed layer — not background-attachment: fixed,
  which iPad Safari ignores). Nothing is read straight off it: every
  text and control sits on an opaque surface — which is why toolbars are
  panels and messages are banners. The tab's accent line takes its
  colour from the photo (forest green / copper); buttons stay teal.
- A pressed button moves down 2px onto its ledge — and, while pressed,
  reaches 2px back up (the `before:` part of the classes), so a pointer
  resting on its top edge is still on it when the press is let go.
  Without that the click is lost.
- Pressing the theme item that is already shown stores nothing: on the
  board "nothing chosen" means dark, and a stored "system" would undo
  that (the dashboard shows "system" for both).
- Motion is short (80–280 ms) and follows the change, never delays it.
  A switch's thumb and the tab tile slide (use-thumb.ts — only after a
  press on that control; every other time they are put in place); a
  tab's content rises in; a new date range fades its numbers up (a
  refresh of the same range animates nothing); the theme cross-fades.
  Patient search results only fade — nothing there may slide or resize.
  Summary numbers never count up. prefers-reduced-motion: fades stay,
  sliding and resizing go.
- The rooms board is in two parts with opposite rules
  (docs/superpowers/specs/2026-11-22-rooms-board-refresh-design.md;
  rooms/rooms-look.test.ts holds both):
  - Its FRAME — top bar, waiting list, Expected / Finished / Sounds,
    the layout editor — follows the theme like the dashboard.
  - A room TILE never does. Its solid status colour is the signal read
    from across the room, so the tile and everything on it (white text,
    the keys, the doctor pill, the dark overlays) look the same in both
    themes, and nothing in RoomTile.tsx, WaitingBanner.tsx or rooms/tile/
    may use a ui-* colour. Tiles and their keys get the hard ledge from
    rooms/tile/key-styles.ts, in a darker shade of their own colour.
  - Signals in the frame are literal too and listed in the test: a
    waiting name is an amber key from 10 minutes and a red one from 20
    (waitLevel); the "sounds are silent" bar is amber.
  - With no theme chosen on the device the board is DARK, not "match
    this tablet" (rooms/layout.tsx, useStaffTheme("dark")): the wall
    iPads are on automatic appearance and the board would change its
    look at sunset by itself. A choice made on either page wins on both.
  - On tiles, their keys and the waiting names, ledges and edges are
    shadows and rings, never borders or margins: the restyle changed no
    size there (10 tiles, 77 in-tile buttons and the waiting names were
    measured against the old board — identical). Keep it that way: a 1px
    border on a waiting name pushed every room 2px down the tablet. The
    frame's own buttons did gain a 1px edge: the "tap to turn on sounds"
    bar and the error bar are 2px taller, the top bar 2px shorter — with
    sounds on, the rooms sit 2px higher than they did.
  - A literal fill carries literal text. A theme colour on a signal's
    fill is right in one theme only ("First visit" on an amber name was
    2.2:1 in light). The doctor alert has a dark edge of its own (the
    ring's offset) because its pale fill disappears against the light
    photo; doctorColorClasses' fallback is a solid grey pill, not white
    on a see-through band, for the same reason.
  - Nothing that GSAP or the drag library moves gets a CSS transform or
    a transition on transform: waiting names (arrivals, dragging) and
    the doctor list's options lose their ledge when pressed but do not
    move. GSAP leaves an inline transform behind that beats any class.
  - The photo goes UNDER the board's content (`<Backdrop under />` in an
    `isolate` root) instead of the content being lifted over it, so the
    board's own layers — Sounds popover, the sticky doctor alert, the
    editor's dialog, the silent bar — stack as they always did. Giving
    the header or the content a z-index for the photo's sake put the
    Sounds panel behind the board.
  - No new motion on the board: tile colours cross-fade (as before),
    keys press down 2px, the theme cross-fades. Nothing slides.
- Two Tailwind utilities for the same property do not override each
  other by their order in a class list. That is why styles.ts has
  fieldBaseClass (no padding) beside fieldClass, and why a tab panel
  must not get a display class (`flex` would beat its `hidden`
  attribute and show every tab at once).

## Dashboard lock (30 minutes)

The dashboard locks itself when nobody is using it — HIPAA's "automatic
logoff", for the page where full names, contact details, the check-in
history and the audit log are. Design:
docs/superpowers/specs/2026-11-23-dashboard-lock-design.md. Rules:
src/lib/dashboard-lock.ts (pure, tested); the server's check:
dashboardRoute in src/lib/staff-route.ts; the sign-in side: the jwt
callback in src/lib/auth.ts (auth-dashboard.test.ts); the page:
src/app/admin/dashboard/DashboardLock.tsx.

- The sign-in cookie carries the moment the dashboard was last really
  used (`dashAt`). It is set at sign-in. The page renews it, at most once
  a minute, while a person is using the dashboard — a press, a key, a
  touch, the wheel; never mouse movement, never the page's own refreshes.
- The server never renews a moment that has already run out (do not
  weaken this): otherwise a locked dashboard could unlock itself with one
  request. Only signing in again starts a new one. An update can set
  nothing else — not the moment itself, not the day's end.
- A route that only the dashboard uses is a `dashboardRoute`: staffRoute
  that also answers 423 `{error: "Locked"}` once the moment is 30 minutes
  old — or missing (a sign-in from before the lock existed is locked).
  staff-route.test.ts makes this the default: every handler under
  /api/admin must be a dashboardRoute unless it is listed there
  (NEVER_LOCKED) as one the rooms board needs.
- The rooms board, the kiosk and the TV never lock (owner's decision):
  the board runs on the wall all day on the same sign-in and shows only
  "First L.". Signing the whole browser out was rejected for that
  reason — never "fix" the lock by calling signOut.
- The page: a notice one minute before ("The dashboard will lock in a
  minute…", fixed to the bottom so it moves nothing); then the panels are
  UNMOUNTED — their data leaves the page — and the lock screen shows.
  Opening the dashboard on a moment that has run out shows the lock
  screen without asking for anything. A panel that gets a 423 calls
  leaveDashboard() (staff-login-redirect.ts), which locks the page; a 401
  still goes to the login page.
- Unlocking is "Sign in with Google to continue": Google's account
  chooser (`prompt=select_account`), back to the same tab. Google gives a
  site no way to ask for the password again, so this is not a barrier
  against someone at an unlocked computer; the computers' own screen lock
  is the other half (owner's decision, 2026-11-23). An unlock is a
  sign-in, so it shows in the Log as "Signed in".
- Opening the dashboard after 30 minutes on the rooms board meets the
  lock screen too: the rule is "since the dashboard was last used".
- Whether it is locked is what the SERVER says (`session.dashLocked`,
  set in the session callback on the server's clock). The page never
  compares `dashAt` with the computer's own clock (do not regress): a
  computer running a minute slow found every fresh sign-in "in the
  future" and locked the dashboard for good, in a loop with Google. The
  page's own clock only measures how long nobody has touched it.
- Signing out of the dashboard goes through signOutOfDashboard()
  (DashboardLock.tsx → src/lib/dashboard-leave.ts, tested), never
  NextAuth's signOut directly (do not regress): the press is itself an
  input, and a "still here" report answered after the sign-out put a
  working cookie back — the browser sat on the login page, signed in.
  Leaving stops the reports and waits for one already on its way. The
  lock screen has Sign out too.
- One failed session request looks like "nobody signed in": the page asks
  once more and, if the person is signed in, loads itself afresh once
  (never twice within a minute) instead of going to the login page.
- Connecting Spotify (step 1) locks with the dashboard and sends a locked
  browser back to it; the way back from Spotify (step 2) does not lock.

## Staff check-in

Dashboard → Patients → "Check in" on a search result (the rooms board
links there with "Check in a patient"). For a walk-in, a forgotten PIN,
the kiosk being down, or a patient taken off the board by mistake. The
patient lands in the board's waiting list like any check-in.

- Rules in src/lib/checkin-server.ts (repeatRule + createCheckin,
  tested), shared with the kiosk. What counts as "already checked in"
  differs on purpose: at the kiosk, ANY check-in in the last 4 hours
  (finished or not — a PIN re-typed on the way out must not put the
  patient back on the board); for staff, only a visit that is still OPEN.
  So a staff check-in is the way back for a patient removed by mistake.
- The search stays on the dashboard, not on the rooms board: it shows
  full names and contact details, and the board is "First L." only.

## Staff audit log (migrations 0015, 0016, 0019, 0022, 0023, 0024, 0025 — applied)

staff_audit_log: who signed in, and who did what with patient
information, when, and to which patients — id, at, staff_email, action,
patient_ids uuid[], detail. Actions, their names on the page and the
wording of a range are in src/lib/audit-log.ts (pure, tested); writing
and reading is src/lib/audit-server.ts. The staff email comes from
getAdminEmail(). The three sign-in rows are written from the NextAuth
configuration through src/lib/signin-log.ts (see "Sign-in rows" below).

| action | written when | detail |
| --- | --- | --- |
| patient_search | a dashboard search listed patients | the text typed |
| pin_reset | a PIN was cleared | — |
| staff_checkin (0016) | staff checked a patient in | — |
| checkins_view (0019) | the check-in history was shown | the dates covered |
| checkins_export (0019) | it was exported as CSV | the dates covered |
| visit_remove (0019) | a patient was taken off the rooms board | from where |
| visit_restore (0019) | a finished patient was put back | to where |
| device_pair (0019) | a screen or kiosk was paired | kind and name |
| device_revoke (0019) | one was revoked | kind and name |
| appointments_view (0023) | the Appointments list was shown | the day |
| brief_view (0024) | the Daily Brief was shown | the day |
| brief_print (0025) | the Daily Brief was printed | the day |
| staff_signin (0022) | a staff member signed in with Google | — |
| staff_signout (0022) | Sign out was pressed on the dashboard | — |
| signin_refused (0022) | a Google account not on the staff list tried to sign in | "Not on the staff list" |

On the Log page these three read "Signed in", "Signed out" and "Sign-in
refused". They name no patient (patient_ids is empty). For a refused
row, staff_email holds the address that TRIED — not a staff member's.

- Read on Dashboard → Log (AuditPanel.tsx): newest first, filter by kind
  of activity or staff member, "Show older entries". "Log" on a patient
  search result opens it narrowed to that patient — the question the log
  exists for is "who looked at this patient?" (GIN index on patient_ids,
  0019). A row shows its first three patients by name and counts the
  rest. Read-only: no route edits or deletes a row. Reading the log is
  not itself logged.
- It fails OPEN, by decision: if the row cannot be written (a database
  hiccup) the action still happens and the app logs
  "audit log write failed" with the kind of error only (errorLabel: its
  class and code). The front desk must not be locked out of finding a
  patient — or of signing in — by the logbook.
- Searching while typing writes a row per request, so one lookup is
  often 2–4 rows ("an", "ann", "ann lic"). Each one did list patients.
- A check-in history VIEW is written at most once per 15 minutes for the
  same person and dates (recordStaffActionOnce): the list refreshes
  itself every minute, and a row a minute would bury everything else.
  The server decides this, not the page — a view cannot be hidden by
  what the browser sends. Each row lists the patients on that page.
- An Appointments VIEW follows the same rule (once per 15 minutes for
  the same person and day); its row lists the patients matched in our
  table. See "Dashboard appointments".
- A Daily Brief VIEW follows the same rule (once per 15 minutes for the
  same person and day); its row lists the patients the brief named who
  are in our table. It is read "Viewed the daily brief". See "Daily
  Brief".
- An EXPORT is written every time, one row per 500 check-ins exported.
  "Export CSV" always asks the server again (&export=1) even when the
  list on screen is complete: the file is what leaves the building.
- A Daily Brief PRINT is written every time too ("Printed the daily
  brief"): the paper leaves the dashboard's lock. See "Daily Brief", "On
  paper".
- Not logged, on purpose: sending patients to rooms, "Doctor in", timers
  (the board's ordinary work, dozens of times a day), anything the
  kiosk does (a patient acting for themselves), and a sign-in that
  simply ends at 3 am or whose cookie runs out (nobody did anything; only
  a pressed Sign out is a row). Also not stored, in this first version:
  the IP address, browser or device a sign-in came from.
- Sign-in rows (src/lib/signin-log.ts, tested; auth.test.ts runs
  NextAuth's own callback and sign-out handling with the real
  configuration):
  - "Signed in" is written by NextAuth's `signIn` EVENT (after an allowed
    account's session is made), "Sign-in refused" by the `signIn`
    CALLBACK when it refuses, "Signed out" by the `signOut` event —
    which NextAuth runs on the server when its sign-out route is called
    with the page's own token, i.e. the dashboard's Sign out button.
  - A sign-in must never wait on, or fail because of, the logbook
    (signing in touched no database before this). Each of the three
    always resolves, never throws, and gives up after 3 s
    (SIGNIN_LOG_TIMEOUT_MS). Do not let one throw: NextAuth turns an
    event that throws into "sign-in failed".
  - Anyone with a Google account can cause a refused row, so it is
    bounded (refusedRowVerdict, audit-log.ts): the same address at most
    once per 15 minutes, and at most 20 refused rows an hour in all.
    Past that the attempt is still refused, only not written; the server
    log gets a line without the address. Unlike a staff view
    (recordStaffActionOnce, which writes when in doubt), if the look-back
    cannot be made NOTHING is written — the bound must hold. The check
    is read-then-write: several refusals landing in the same instant can
    each be written. Staff sign-ins and sign-outs are never limited.
  - The refused address was chosen by a stranger. signInAddress() makes
    it lowercase, takes out blanks, line breaks and invisible or
    direction-changing characters, and cuts it to 254 characters; it is
    only ever compared, stored and shown as text.
  - "Signed out" is written only if the token was still a working staff
    sign-in (on the staff list, the day not over).
  - The "Staff member" filter is the staff list (ALLOWED_ADMIN_EMAILS),
    never the addresses found in the rows: a refused address cannot
    appear in it (audit-route.test.ts). Refused rows are found with the
    kind of activity, "Sign-in refused".
  - Until 0022 is applied the table's check refuses the three actions
    (23514): signing in and out work as before and each writes one
    "audit log write failed" line. That is the fail-open rule above, not
    a migration fallback — there is none in the code.
- Nothing prunes the table.
- RLS on, no policies; patient_ids is deliberately not a foreign key
  (the record outlives the patient — the page then shows "1 patient").

## Patient room flow (migrations 0011 and 0021 — applied)

Spec: docs/superpowers/specs/2026-11-19-patient-room-flow-design.md.
Rules live in src/lib/patient-flow.ts (pure, tested); routes apply them
through src/lib/flow-server.ts.

- One checkins row = one visit. Its state is derived from timestamps,
  never stored: no room → waiting; room but not called → next up; called
  → patient told to go; seen → the doctor is in (tapped "Doctor in", or at
  the latest started the timer); done → finished. Open visits older than
  12 h drop off by themselves.
- STAFF choose the room (never the system): tap a waiting chip, then a
  room. A room holds ONE GROUP at a time — people share a multi-bed room
  only when staff say they came together; a patient alone in one gets it
  to themselves. An empty room → called now. A room with someone in it
  and a spare bed → the board asks "Together with Alex R.?" (yes = called
  now, no = lined up as "next up"). A room that already has a line → the
  only offer is to join that line (the line is one group too). All beds
  taken, or Setting Up → lined up. Lined-up patients are called
  automatically when the room is ready.
- Privacy fails closed (do not regress): the "yes" travels as
  `togetherWith` — the visit ids the question named — and the server
  refuses it ("Room 5 changed — please choose again") unless those are
  still exactly the room's occupants / line. Absent = not together, so a
  board that never asked (old page, stale picture) lines the patient up.
  The question on the tile closes by itself when its names change; it
  never re-words in place, and the tile then reads "Room 5 changed —
  choose again" and takes no presses for 2.5 s (a tap already heading
  for "Yes" must land on nothing). The answers ignore presses for 350 ms
  after the question opens. An assign for a patient who already has a
  room is refused — rooms are given from the waiting list only, so that
  request can only come from a stale board, and moving the patient would
  free the room they are physically in.
- Two boards assigning at the same instant (do not regress): the rules
  only see what a request read, so an assign is written through
  commitAssign (src/lib/flow-server.ts, tested with the in-memory
  database in src/lib/testing/fake-supabase.ts). The write lands only if
  the patient still has no room; the visits are then read AGAIN, and if
  the patient is beside anyone the request did not name (assignCollision)
  the write is undone before any board is told to refetch, and the board
  gets "Room 5 changed — please choose again". Whichever request reads
  second always sees the other, so strangers are never both left in a
  room; if both see each other, both are undone. If the second read
  fails, the assign is undone too. The same step calls a patient who was
  lined up for a room that emptied in the meantime.
- A board action is written whole or not at all (migration 0021,
  apply_flow_change; applyFlowChange in src/lib/visits-server.ts). "Room
  ready" on a couple with someone lined up is three visits and a room:
  they change in ONE database transaction, so a dropped connection can
  no longer leave one of a couple finished and the other not, or a room
  "ready" with its patients still in it. The app still decides what
  changes (patient-flow.ts, room-status.ts); the function only writes
  it, and only the five flow columns of a visit and the timer columns of
  a room. It is SECURITY INVOKER like search_patients — never definer.
- Timer route: Start, Another session, Room ready and Reset can move
  patients, so who is in the room is read first and the room + its
  patients go as one change (commitRoomFlow); if they cannot be read the
  action is refused, not applied to the timer alone. Pause, resume, +/-,
  typing a time and ✓ touch only the timer and read nothing about
  patients — ✓ is what silences the alarm and must not depend on
  anything else (timer-route.test.ts holds both halves).
- There is no other way to write a board action. Until December 2026 a
  database without apply_flow_change was written row by row instead (a
  fallback for the minutes between a deploy and running 0021, with a
  warning in the server log). It is gone: 0021 is applied, and the live
  site's log held no such warning in the two weeks before (looked for on
  2026-12-07). A database
  that does not know the function is now a failure like any other
  (flow-server.test.ts) — do not add the row-by-row writes back; they
  are exactly the half-written board this function exists to prevent.
- A flow write the database refuses is an error on the board that asked
  (commitFlow throws), never a silent "nothing happened"; the other
  boards are told to refetch first.
- With a mouse the chip can also be dragged onto a room (@dnd-kit, in
  page.tsx / WaitingList.tsx / RoomTile.tsx). It is the same action as
  tap-then-tap: picking a chip up selects it, letting go over a room is
  the tap. MouseSensor only, on purpose — a finger on the iPads must keep
  tapping and scrolling the list. The dragged copy covers the tile's
  label, so it says what the drop will do itself ("Send to Room 1").
- Room status with no timer running: turnover_started_at set → Setting
  Up (the status is still called `turnover` in code); else any occupant
  not yet seen → Patient waiting; else any
  occupant → With doctor; else Available. The timer is started once the
  needles are in, so "With doctor" covers the gap before that.
- Doctor alert: while a room has an unseen patient, every rooms board
  shows a large banner in that doctor's color (pinned to the top, with a
  "Doctor in" button) and rings the doorbell sound when it appears. It cannot be
  dismissed — only "Doctor in" or Start clears it (it stays up in Edit
  layout too). Tapping a patient's
  name on a With-doctor tile offers "Doctor hasn't come yet" to undo.
- Escalation (src/lib/alert-escalation.ts, pure, tested; useAlarm.ts asks
  it once a second). The doorbell used to ring once and then only show.
  Two rungs now:
  1. At the call it rings on tablets set to that room's doctor, on
     tablets set to everyone, and on every tablet if the room has no
     doctor on its pill.
  2. After 7 minutes with no "Doctor in" (LONG_WAIT_MS) it rings on EVERY
     tablet, whoever each is set to, and again every 3 minutes
     (REPEAT_MS) until someone goes. The banner gets a red outline and
     "Long wait 7:13"; the tile is outlined and its status line reads
     "Long wait 7:13".
  Rung 1 is the per-tablet setting in the board's Sounds panel ("Doorbell
  on this tablet rings for": Everyone, or one or more doctors), kept in
  that tablet's localStorage and shown on the Sounds button. Rung 2 is
  what makes it safe (do not weaken it): a tablet is only ever quiet for
  the first seven minutes, so a quiet tablet is never why a patient is
  forgotten. The setting changes SOUND only — every banner shows on
  every board, as before — and not the timer sounds. A tablet set only
  to doctors no longer on the roster rings for everyone. Patients
  already waiting when a page loads do not ring at once (history, not
  news); a long wait rings 3 minutes after the load.
- Waiting-list chips are coloured by how long the patient has been KEPT
  waiting (waitLevel): amber from 10 minutes, red from 20, counted from
  the appointment time — or from check-in if they arrived after it or
  have no appointment. Someone who checks in half an hour early has not
  been kept waiting for half an hour. Colour only; it rings nothing.
- ✓ (clear) = "needles out": silences the alarm and starts Setting Up;
  the patient is still in the room, so nobody is called. From there the
  tile offers two buttons. "Room ready" finishes the room's patients and
  calls whoever is lined up. "Another session" (timer action `again`)
  starts the timer again for the same patients, at the time shown on the
  tile: nobody is finished, nobody is called. It is how a patient gets
  several timed sessions in a row — fire cupping is two 8-minute
  sessions; the doctor sets up the next one in the room, walks out and
  taps it. A mistaken "Another session" is undone with ✓. Reset only
  cancels the timer (the patient stays, still "seen" → With doctor). Reset
  takes two taps (the first arms it for 4 s — it sits beside ✓ and throws
  the running time away); so do "Remove" in a tile's patient menu and the
  bin in Edit layout. A
  Start sent during Setting Up (only an old, un-reloaded board can do
  that) counts as Room ready + Start — which is why "Another session" is
  its own action.
- Promotion is a rule, not a button: after every change, an idle room
  (no timer, not setting up) with NO occupants calls its whole line,
  oldest first. Empty, not "a free bed": if one of a couple leaves early,
  the line must not be pulled in beside the partner who is still there.
- When a patient is called, the room's doctor pill switches to the roster
  doctor matching the appointment's PB practitioner (all words of the
  roster name must appear in the PB name; exactly one match or no change).
- Alert sounds are defined as data in src/lib/sounds.ts and must stay
  unmistakably different from one another in melody, tone colour, rhythm
  AND pitch range (sounds.test.ts enforces it — keep those tests when
  retuning). Staff board (useAlarm.ts): patient waiting = doorbell
  ding-dong ×3 (repeats while nobody goes — see Escalation above); timer done = kitchen-timer beeps (very high, pulsed),
  repeating every 20 s until ✓; overtime (5 min past zero) = low buzzing
  two-tone alarm, repeating the same way; a board with both plays both in
  turn. Waiting-room TV: a soft rising four-note chime per call, and once
  when sound is switched on. The board's "Sounds" button lets staff play
  each one.
- A browser plays no sound after a page load until the screen is touched
  once. A board with sounds turned on that is in that state (a tablet
  that reloaded by itself) shows an amber bar fixed to the bottom edge —
  "Alert sounds are silent on this screen until it is touched" — driven
  by the AudioContext's real state (alertSoundStatus in sounds.ts). Fixed
  position on purpose: the tap that clears it must not move the board.
- Typing a time on a tile: Enter sets it; leaving the box sets it only if
  the number was changed; an emptied box and Escape set nothing
  (typedMinutesToSeconds in room-status.ts). Leaving must never move a
  timer by itself — the box opens rounded to whole minutes.
- Finished → Restore (the waiting list's "Finished" button): the way
  back from the two taps that end a visit with no undo — "Room ready" on
  the wrong tile, a wrong "Remove". Lists visits that ended within the
  12 h window. Where a restore lands is restoreTarget (pure, tested;
  the button says it): back in the room they had been called into,
  exactly as they were (same call time, same "seen" — nobody is called
  again), but ONLY if that room now stands idle and empty with no line;
  otherwise the waiting list. Never into a room with anyone in it or
  lined up for it. commitRestore writes only while the visit is still
  finished, re-reads, and moves the patient to the waiting list if
  anyone else reached that room at the same instant (or it cannot tell).
- Today's service (service_name, already snapshotted at check-in) is
  shown on the staff board — waiting chips, a line under the names on a
  tile, in full in the patient's menu. It tells the doctor what the visit
  is before walking in (fire cupping = two sessions). Staff board only:
  never the waiting-room TV, never a broadcast.
- "First visit" badge = the patient's record is under 60 days old AND
  they have never checked in before (firstVisitIds, tested). Both, on
  purpose: the check-in log only goes back to when the kiosk started, so
  "never checked in" alone would greet patients of many years as new. A
  wrong badge is worse than none — anything unknown is not a first visit.
  History is only queried for patients with a new record (usually none).
- Tile sizes (do not shrink back): everything pressed without looking —
  − / +, Start, Pause, Reset, ✓, Doctor in — is at least 40×40 px; when
  time is up ✓ is the wide "Needles out" button; the status line is
  13 px. With a wait running the status line reads "Waiting 12:34" (the
  full "Patient waiting" would push the minutes off the tile). The tile
  height (grid.ts, 238 px) is the least that fits a room with patients, a
  service, a line and those buttons — and two rows of rooms plus one
  doctor alert still fit a 10-inch tablet (1080×810). RoomTile.tsx is
  the tile's face; what opens over it is in rooms/tile/ (TimeControl,
  DoctorPanel, PatientMenu, JoinQuestionOverlay).
- Patient names leave the server only as "First L." (display_name).
- NEVER put patient data in a Realtime broadcast: the channel is readable
  with the public anon key. Room broadcasts carry anonymous room rows;
  the "flow-updated" event has an empty payload and just means "refetch".
- Waiting-room TV pairing: TV opens /waiting-room → shows a 6-char code →
  staff enter it in Dashboard → Screens → the TV's httpOnly rac_display
  cookie (id + secret; only the hash is stored) now authorises that one
  screen until revoked. No env var involved.

## Waiting-room TV motion

Patients watch this screen for minutes, so every change is animated.
Styles: src/app/waiting-room/board.css; building blocks:
src/app/waiting-room/motion.tsx (Appear, Swap, useLingering); ordering
rules: src/lib/lingering.ts (pure, tested).

- A block that comes or goes (clock, music bar, door reminder, staff
  notes) is wrapped in Appear: it fades up into place and fades away,
  still showing what it last showed.
- The middle of the screen is one Swap: loading / error / pairing code /
  "Please have a seat" / the call list. The old view fades out BEFORE the
  new one fades in, so two large texts never overlap.
- A called patient's row opens (height 0 → full, pushing the others
  down), glows gold with rounded corners, and closes when the call ends;
  rows glide to a smaller size when there are more than three. A call is
  "news" (opens + glows) for 20 s after called_at, so calls already on
  screen at page load stay still.
- Do not regress these, each was measured frame by frame:
  - Arrivals are CSS @keyframes (they start on mount by themselves), not
    a class flipped a frame later with requestAnimationFrame — the tab is
    cast, and may not be the visible one on the computer.
  - A collapsing row needs three layers (li grid → .tv-row-clip →
    padded body). Padding or a border on the squeezed layer keeps it
    from reaching zero and the rows below jump at the end.
  - Exit durations are set once in motion.tsx and passed to the CSS as
    variables; do not hard-code them in board.css.
- prefers-reduced-motion: fades stay, sliding and resizing are dropped.

## Waiting-room music (migrations 0012 + 0013 — must be applied)

Staff choose ONE source in Dashboard → Waiting-room music; the TV plays
it and shows what is playing in a bar between the logo and the clock
(track/video/station, a progress bar when there is a length, LIVE when
there is not). Pure rules: src/lib/music.ts (tested). Server:
src/lib/music-server.ts, src/lib/spotify-server.ts. Players:
src/app/waiting-room/music/ (useRadio, useYouTube, useSpotify, MusicBar).

- Settings are one row in waiting_room_music. The TV learns them from
  /api/display/calls; a PATCH sends the empty "flow-updated" hint so it
  switches in about a second. If the setting cannot be read the field is
  left out and the TV keeps playing — music must never get in the way of
  calling patients.
- Radio: an <audio> element on any https stream (presets in music.ts,
  staff's own "My stations", or a pasted stream address). My stations
  (radio_stations table, migration 0013, max 30) are added from the
  "Other station…" form and removed from the list under it; adding or
  removing never changes what is playing — the setting stores the
  stream's address and name, not a link to the row. If the saved list
  cannot be read the panel still works with the presets and hides "Add
  to My stations". A dropped or stalled stream reconnects by
  itself. The track name is read server-side from the stream's ICY
  metadata (browsers hide it from the page); the server only ever reads
  the station saved by staff, never an address from the request.
- YouTube: the IFrame player, sound only — it is kept out of sight
  (200×200, transparent) by the owner's decision, knowing YouTube's terms
  ask for a visible player. A single video repeats, a playlist loops.
  Adverts play unless the TV's browser is signed in to YouTube Premium.
- Spotify: the Web Playback SDK makes the TV page a Spotify Connect
  device ("Waiting Room TV") on the clinic's Premium account. Staff
  connect the account once; the refresh token is stored encrypted
  (src/lib/secret-box.ts, key derived from NEXTAUTH_SECRET — rotating
  that secret means reconnecting Spotify) and never leaves the server.
  Spotify plays on one device at a time: if the account is used elsewhere
  the TV goes quiet and does NOT grab playback back; Save in the
  dashboard brings it back. Run as a personal, non-commercial Spotify
  developer app by the owner's decision.
- Music starts only after the TV page has been clicked once (the same
  click that enables the chime). This is deliberate: a staff member
  previewing /waiting-room elsewhere must not start a second copy.
- While a patient is called the music drops to 25 % for a few seconds.
- The content-security policy is loosened for /waiting-room ONLY
  (next.config.js: YouTube + Spotify scripts/frames, any https audio).
  Reach that page with a full page load, never next/link, or it inherits
  the stricter policy of the page it came from.

## Practice Better API

- Base URL: https://api.practicebetter.io (see src/lib/practice-better.ts)
- Auth: POST /oauth2/token (client_credentials) → bearer token
- The sign-in token is reused (getPbToken, practice-better.ts, tested):
  one per server instance until a minute before it expires (its
  `expires_in`; 5 min if not sent; never longer than 30 min), shared by
  callers arriving together, not kept after a failed sign-in, and dropped
  when Practice Better answers 401 to it (every request goes through
  pbGet). Server memory only — never logged, never sent to a browser
- Every call has a timeout (PB_TIMEOUT_MS, 5 s; 20 s for a page of the
  bulk sync): a request that never settles must not hold a kiosk
  check-in — it fails open like an outage does
- Get today's sessions for a client:
  GET /consultant/sessions?records={pb_client_id}&date_eq={today}
- Get a single client record: GET /consultant/records/{id} —
  fetchClientRecord(recordId, token?); with a token the caller already
  has, a run of records costs one sign-in (Appointments' insurance
  look-ups)
- Get the whole day's sessions, all clients: GET /consultant/sessions with
  date_gte / date_lte and NO `records` (optional per the spec), 100 a
  page — fetchDaySessionItems. Called through the shared cache (see
  "Expected arrivals"), and by the Appointments route for any one day,
  which keeps nothing (see "Dashboard appointments")
- Limits (from PB's spec): 5 requests a second, bursts of 20, 10,000 a
  day for everything the clinic does with the API. A kiosk check-in costs
  about four
- All Practice Better calls happen in Next.js API routes (server-side only)

## Scripts

scripts/sync-patients.js is gone: it wrote to Supabase's REST address
from a laptop, which a database on Google Cloud does not offer. Dashboard
→ Setup → "Full sync" does the same job.

### scripts/setup-pb-webhook.js

- One-time: registers the PB webhook subscription for client.record.created
- Requires PB_WEBHOOK_VERIFICATION_TOKEN set locally AND deployed first
- Prints the signing secret once — store as PB_WEBHOOK_SIGNING_SECRET
- Run: node scripts/setup-pb-webhook.js [endpointUrl]
  (default endpoint: https://www.ryuacupuncture.com/api/webhooks/practice-better)
- It prints a secret: the owner runs it in a terminal of their own

### scripts/mint-db-jwt.js

- Makes DB_REST_JWT (role: service_role, HS256, no expiry) from
  PostgREST's signing secret: secret in on stdin, token out on stdout,
  nothing on a command line. Refuses a secret under 32 characters

### deploy/ops/ (run inside Google Cloud, or by `npm run test:ops`)

- migrate.sh — builds or updates a database outside Supabase (job
  `rac-migrate`); see "Hosting"
- copy-data.sh copy | empty — the nine tables from the old database into
  the new one, or out again (job `rac-copy-data`)
- stamp-pins.sh count | stamp | stamp-after-new-secret — gives every PIN
  holder the fingerprint the kiosk looks them up by (job
  `rac-stamp-pins`, made when needed); its Node half is
  deploy/ops/stamp-pins/. See "PIN lookup"
- set-secret.sh random | ask | stdin NAME — a value into Secret Manager
  without showing it
- deploy/render-service.sh — fills in the Cloud Run service definition

## Page UI — /admin/patient-signin

### Admin Login Screen (/admin/login)

- One "Sign in with Google" button (no password field)
- Clean, minimal — staff-facing only; in the staff look (a panel on the
  theme's photo — see "Staff look")

### Kiosk Screen (main UI) — two modes:

The kiosk page has NO link to any other staff page (do not add one back):
the tablet is left with patients, and a corner icon was a one-tap door to
patient search and PIN resets.

#### Kiosk pairing (migration 0018 — must be applied to pair)

The tablet used to run on a staff member's Google sign-in, which made it
a signed-in staff browser in the waiting room. It is now paired once as a
device, exactly like the TV (display-auth.ts; shared step 1 in
src/lib/pairing-server.ts), with its own table (kiosk_devices) and cookie
(rac_kiosk, httpOnly, 400 days, re-set on use).

- Flow: tablet opens /admin/patient-signin → set-up screen ("Please see
  the front desk" + Staff: "Show pairing code") → 6-char code → staff
  choose "Check-in kiosk" in Dashboard → Screens and type it → the PIN pad
  appears by itself. Code: src/components/kiosk/kiosk-gate.tsx, which
  stands in front of signin-keypad.tsx.
- A kiosk is never staff (do not regress). A browser carrying a rac_kiosk
  cookie gets no staff page — the login page included — and no staff API,
  whatever Google session it also holds: adminPageGate redirects it to
  the kiosk, getAdminEmail() returns null. Only the cookie's SHAPE is
  checked for this (src/lib/device-cookie.ts, Edge-safe); a forged one
  only takes access away. Whether the pairing is real is checked against
  the database by the kiosk's API routes.
- The exit is the dashboard: Revoke in Screens. The tablet's next status
  check answers "none" and clears the cookie, making it an ordinary
  browser again. An APPROVED kiosk cannot clear its own cookie (DELETE
  /api/kiosk/pair answers 409).
- The page never asks for a code by itself — only on the "Show pairing
  code" tap. Asking sets the cookie, and a staff member who merely opened
  the kiosk page on their own computer must not be locked out of the
  dashboard. (They get the PIN pad through their staff session.)
- Staff say what they are pairing, and the code is looked up only in that
  kind's table: a kiosk can do more than a screen (PIN lookup, PIN setup,
  check-in), so a kiosk code typed as a TV is "not found". Separate
  tables also mean a TV cookie can never open the kiosk's routes.
- A staff session still opens the kiosk's routes, so an unpaired tablet
  keeps working the old way ("Sign in as staff instead"), and staff can
  try the kiosk on their own computer.
- The gate re-checks every 60 s while the PIN pad is up (notices a
  revoke, keeps the cookie and "last seen" fresh). "error" (the pairing
  could not be checked) never takes a working PIN pad away; on load it
  shows "One moment, please" and retries. A 401 from a kiosk route
  re-checks instead of going to the staff login.
- The set-up and code screens follow the kiosk rules: TapButton, the
  350 ms screen-change guard, dvh sizes, fit 1024×700 and 768×950.

Written for patients who are not comfortable with screens. Three rules:
one question per screen in plain words; nothing changes without the
patient seeing why (no screen swaps for spinners); no dead ends. Code:
src/components/signin-keypad.tsx (screens), src/components/kiosk/
(number-pad, digit-slots, tap-button), src/lib/kiosk-entry.ts (what a key
press does — pure, tested), src/lib/tap-guard.ts.

Input rules (do not regress these — each fixes a way presses were lost):

- Number keys fire on touch-DOWN (pointerdown), not on click: click drops
  presses when a finger drifts, holds, or a second finger lands early.
  Other buttons (TapButton) fire on lift if the finger is still on them.
- Typed values go through reducers, never `value + digit` from a closure.
- NumberPad / TapButton are module-level components (a component defined
  inside the screen is rebuilt on every digit).
- touch-action: manipulation on the kiosk (no double-tap zoom, so "2200"
  is four presses); touchend is preventDefault-ed (no ghost clicks).
- For ~350 ms after any screen change all kiosk buttons ignore presses,
  so a double tap can't answer the next screen (Continue → Cancel sit in
  the same place).
- A notice must never move the pad: PadScreen reserves the notice slot.
- The confirmation dialog cannot be dismissed by tapping outside it, and
  does not catch touches while fading out.
- Layout scales with dvh and goes two-column in landscape; every screen
  must fit 1024×700 and 768×950 without scrolling.
- The page is pinned: no scroll, bounce, pan or zoom in any direction, by
  finger, wheel, trackpad or pinch. Three layers — `html.kiosk-locked` in
  globals.css (fixed body, no overflow/overscroll), touch-action: none on
  the kiosk, and src/components/kiosk/use-scroll-lock.ts cancelling
  wheel / touchmove / Safari gesture events. Buttons use pointer events,
  which that does not affect.

**Returning Patient**

- "Sign in — Tap your 4-digit PIN": four boxes, the next box outlined;
  the number just pressed is shown as a digit and turns into a dot when
  the next one is pressed (owner's decision — proof of what registered);
  pad is 1–9 / Clear · 0 · Delete; physical numpad also works
- The 4th digit checks the PIN by itself ("Checking…" under the boxes; the
  value is locked while checking)
- On match: "Is this you? / Is this your appointment?" with name +
  appointment time, big "Yes — check me in" / "No, that's not me"
- On confirm: log check-in, show "Thank you [first name]!" and "Please
  have a seat — your name and room will appear on the screen" for 8 s (or
  "Done"), reset
- Re-check-in within 4 hours: no duplicate row; shows "You're already
  checked in" instead
- On no match: stays on the pad with "We don't recognize that PIN. Please
  try again, or ask the front desk for help."
- Idle: after 40 s without a touch mid-flow, "Are you still there?" with a
  countdown; at 60 s the kiosk resets to the PIN pad (abandoned flows must
  not leave patient info on screen). Replies from the server that arrive
  after a reset are dropped.

**New Patient** ("First time here? Create your PIN")

- Step 1 of 3: "What is your phone number?" on the same big number pad,
  formatted as typed; "Use my email instead" switches to a text field.
  The lookup matches a phone stored with or without a leading 1.
  - Both emails and phones can match MULTIPLE patients (family members
    share contact info, esp. in the legacy PB import). Resolution: zero
    matches → "We couldn't find you" (Try again / Back to sign in); all
    matches have PINs → "You already have a PIN"; exactly one match
    without a PIN → proceed with that patient; several without PINs →
    "Which one is you?" listing each PIN-less match as first name + last
    INITIAL (never full last name). Patients who already have a PIN are
    never listed.
- Step 2 of 3: "Create your PIN" — two rows on one screen, "1 Choose 4
  numbers" and "2 Type the same 4 numbers again"; the digits are SHOWN
  here (owner's decision, so patients can check and remember them). A
  mismatch or an already-used PIN restarts the choice on the same screen
  with the reason. Then "Your PIN is saved" shows it once more and moves
  on by itself after 7 s.
- Step 3 of 3: the same confirmation as a returning patient
- On success: hash with bcrypt, save to patients table, proceed to
  appointment confirmation as a normal check-in

## Security Notes

- PINs hashed with bcryptjs (never stored plain text); the lookup
  fingerprint beside the hash is keyed with a server-only secret
- The stamping job (deploy/ops/stamp-pins.sh) works PINs out from their
  hashes in memory, to store the fingerprint the app would store itself:
  it writes no PIN anywhere, prints counts only, and takes hashes out of
  the database only through a pipe into its own memory. It runs inside
  Google Cloud as `rac-ops`, started by the owner
- All DB and API calls in server-side API routes only
- Supabase service role key used server-side only; RLS enabled with no
  policies, so the anon key can read nothing
- On Google Cloud: the database listens only inside the Cloud Run
  instance (PostgREST and the Cloud SQL Auth Proxy on loopback); PostgREST
  has no anonymous role, so only the app's token (DB_REST_JWT,
  server-side only) gets anything; RLS stays on with one policy per
  table, for the app's role alone; the service is reachable only through
  the load balancer; every secret is in Secret Manager, and the site's
  account (rac-app) may read only the secrets it uses — not the
  database's administrator password. A NEW secret must be allowed for
  rac-app before the deploy that needs it (deploy/RUNBOOK.md, "Who may
  read a secret"); never give the role on the whole project back
- The staff pages' redirect to the login page (src/proxy.ts) is a
  convenience, not the protection: Next.js has had more than one way
  around middleware (a crafted header skipped it on the version this
  site ran until November 2026 — fixed since, and the load balancer
  still removes that header; see "Hosting"). What protects staff data is
  the check inside every staff route (staffRoute)
- Staff auth = Google sign-in (NextAuth) restricted to ALLOWED_ADMIN_EMAILS;
  no shared password exists
- Patient API routes require a paired kiosk or the staff session (401
  otherwise)
- The check-in kiosk authenticates with a staff-approved device cookie
  that opens only the kiosk's own routes; a browser carrying one is never
  treated as staff
- Staff sign-ins end at 3 am clinic time; the dashboard has Sign out
- Staff sign-ins, sign-outs and refused sign-in attempts (a Google
  account that is not on the staff list — the address that tried) are
  recorded in staff_audit_log: who and when. No IP address, browser or
  device is stored. Refused rows are bounded so a stranger cannot fill
  the table (one per address per 15 minutes, 20 an hour in all), and the
  refused address is cut to 254 characters and only ever handled as text
- Dashboard patient searches, PIN resets, staff check-ins, check-in
  history views and exports, Appointments views
  (fees, notes and insurance are never stored: they exist only in the
  dashboard's reply), Daily Brief views (nothing of the brief is stored
  but its three written goals: names, notes, task text and form names
  exist only in the reply), removals from the rooms board and device
  pairing are recorded
  in staff_audit_log (who, when, which patients); patient names are never
  put in a request address
- A printed Daily Brief names patients and leaves the dashboard's lock:
  each print is written to staff_audit_log (brief_print), and the paper
  says to keep it at the front desk and shred it at the end of the day
- setup-pin PATCH refuses to overwrite an existing PIN (403) and enforces
  PIN uniqueness across patients
- Failed PIN lookups rate limited durably in Supabase (fails closed)
- No patient data logged to console. A caught error is logged only as
  `errorLabel(error)` (src/lib/error-label.ts, tested): its kind, a code,
  a status — never its message or the object, which often quote the row
  or the address being handled. error-label.test.ts fails if a file under
  src/ hands a caught error to console.* directly.
- The dashboard locks after 30 minutes without activity; its routes
  answer 423 until staff sign in again (see "Dashboard lock"). The rooms
  board, the kiosk and the TV do not lock
- Every answer of a staff route and of a kiosk route is `Cache-Control:
  no-store`: staffRoute and kioskRoute set it themselves (neverCached,
  staff-route.ts), so a route cannot forget.
- /admin/\* routes protected by src/proxy.ts (the login page and the
  kiosk page shell are open; the kiosk shell holds no patient data)
- Waiting-room screens authenticate with a staff-approved device cookie;
  they can read only "First L." + room name + the room's doctor ("Dr.
  First L.") of patients being called,
  the music setting, and a one-hour Spotify access token (which can play
  and control music on the clinic's Spotify account — nothing else)
- The Spotify refresh token is stored encrypted and is never sent to a
  browser; outside scripts/frames are allowed on /waiting-room only
