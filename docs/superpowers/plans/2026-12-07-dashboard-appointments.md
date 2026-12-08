# Dashboard → Appointments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A dashboard tab listing the clinic day's Practice Better appointments — time, patient, service, fee, paid, insurance on file, internal notes — so the owner reads what each patient pays without opening each appointment.

**Architecture:** A dashboard-only route asks Practice Better for one clinic day on every load and stores nothing; pure rules in `src/lib/appointments.ts` turn Practice Better's sessions into rows; `src/lib/appointments-server.ts` joins names from our `patients` table and looks up "insurance on file" on the patient's Practice Better record for insurance services only. The work ships as two pull requests with an owner step between them: PR A (a migration and a script that reports the SHAPE of Practice Better's reply), then PR B (the feature), built on what the script reported.

**Tech Stack:** Next.js 16 App Router, TypeScript, vitest, supabase-js against PostgREST, the staff look (`src/app/admin/ui/`), Practice Better REST API.

**Spec:** `docs/superpowers/specs/2026-12-07-dashboard-appointments-design.md` — read it first; this plan argues from it.

## Global Constraints

- Read `CLAUDE.md` before any task. Its rules (staff look, dashboard lock, audit log, "no patient data logged") apply to every task.
- A fee Practice Better did not send is `null` and is shown as "—", never "$0". An amount read from a note is always marked "(from note)".
- "No insurance on file" is shown only when Practice Better was asked and answered none. A look-up that failed is "Could not check".
- Fees, notes and insurance go nowhere but the route's reply and the open page: never into `day_schedule_cache`, a Realtime broadcast, a `console.*` call, an error message, a request address, or the audit row's `detail`.
- Practice Better's `sessionNotes` (the clinical chart note) is never read, copied or returned. The parser copies only the fields this plan names.
- Nothing is written to the database except the audit row. No new table, no new column.
- The route is a `dashboardRoute`; `staff-route.test.ts` must pass without adding it to `NEVER_LOCKED`.
- Every colour in new UI is a `ui-*` name; statuses are pills, never colour alone (`staff-theme.test.ts`, `look-guard.ts`).
- Practice Better limits: 5 requests a second, 10,000 a day. Insurance look-ups run at most 4 at once.
- No migration fallback in code. The audit row fails open by the existing rule (`recordStaffAction`).
- Merging to `main` deploys to the live site in about six minutes: merge only with the owner's yes, after hours. Migrations are applied by the owner (job `rac-migrate`), never by this plan.
- Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. **A note that is not plain text** (HTML tags, entities, line breaks, 2,000 characters): shown as readable plain text, line breaks kept, wrapping inside its column. → Task 3 (`noteText`), Task 6 (column wraps).
2. **A day with more sessions than one fetch reads** (`complete: false`): the list says "This day has more appointments than could be read", it does not look complete. → Task 4, Task 6.
3. **An appointment late in the evening, with the server running in UTC**: an 11:30 pm clinic-time session belongs to that clinic day, and ‹ › step calendar days across a clock change (23- and 25-hour days). → Task 3 (`parsePbAppointments`, `stepDay`).
4. **A slow or failing insurance look-up**: that row says "Could not check"; the rest of the list still arrives, within the look-up budget. → Task 4.
5. **A slow reply for a day the owner has already stepped away from**: only the reply for the day now shown is ever displayed. → Task 6.

---

## File structure

| File | Responsibility |
| --- | --- |
| `supabase/migrations/0023_audit_appointments_view.sql` | `appointments_view` joins the audit table's check constraint |
| `scripts/pb-shape-lib.js` | Pure: turn Practice Better replies into counts of kinds (no values) |
| `scripts/pb-appointments-shape.js` | Runs the shape check against Practice Better and prints the counts |
| `src/lib/appointments.ts` | Pure rules: parse sessions, note text, co-pay, fee shown, insurance service, rows, days |
| `src/lib/appointments-server.ts` | One day's appointments: fetch, join names, insurance look-ups with a memory of "yes" |
| `src/app/api/admin/appointments/route.ts` | GET, dashboard-only, logged once per 15 min |
| `src/app/admin/ui/StatusPill.tsx` | Gains a generic `Pill` (tone + mark) that `StatusPill` renders |
| `src/app/admin/dashboard/appointment-look.ts` | Pure: which pill each payment status and insurance answer gets |
| `src/app/admin/dashboard/AppointmentsPanel.tsx` | The tab's panel |
| `src/app/admin/dashboard/page.tsx` | Fifth tab |

---

# Part 1 — PR A: groundwork (branch `dashboard-appointments`, which already holds the spec and this plan)

### Task 1: Migration 0023 — the audit action

**Files:**
- Create: `supabase/migrations/0023_audit_appointments_view.sql`
- Modify: `supabase/tests/staff_audit_log.sql`

**Interfaces:**
- Produces: the `staff_audit_log.action` check accepts `'appointments_view'` (used by Task 5).

- [ ] **Step 1: Add the failing database test.** At the end of `supabase/tests/staff_audit_log.sql` (inside its transaction), in the style of the 0022 block: insert a row `('desk@example.com', 'appointments_view', '2026-12-07')` (`staff_email, action, detail`), assert one such row exists, delete it. Update the header comment's migration list to include 0023.
- [ ] **Step 2: Run `npm run test:db`.** Expected: FAIL, check constraint violation (23514) on `appointments_view`.
- [ ] **Step 3: Write the migration.** Copy `0022_audit_signins.sql` exactly in form (drop constraint if exists, add constraint), with the thirteen values: the twelve of 0022 plus `'appointments_view'`. Header comment: what the action is ("the dashboard's Appointments list was shown; detail = the day"), "Apply AFTER 0022", "Safe to re-run", and "Until this is applied the list still shows; only its audit row is refused (23514)".
- [ ] **Step 4: Run `npm run test:db`.** Expected: PASS. Also `npm run test:ops` (migrate.sh applies every migration): PASS.
- [ ] **Step 5: Commit** — `feat(audit): appointments_view joins the audit log's actions (migration 0023)`.

### Task 2: The shape check

**Files:**
- Create: `scripts/pb-shape-lib.js`, `scripts/pb-shape-lib.test.ts`, `scripts/pb-appointments-shape.js`
- Modify: `deploy/RUNBOOK.md` (a short section, after the Practice Better webhook step's section)

**Interfaces:**
- Produces: `summarizeShape({ sessions, singleSession, records }) → string[]` (lines to print). `sessions`: the `items` of the day's list; `singleSession`: one session fetched by id, or null; `records`: `{ ok: boolean, record: unknown }[]` — the client records fetched for patients with an insurance service.
- Produces (for Task 3's agreement test): `COPAY_PATTERN` (RegExp) and `isInsuranceServiceName(name)` exported from `scripts/pb-shape-lib.js`.

The two rules, fixed here and copied into Task 3:

```js
// The first amount after "copay" / "co-pay" / "co pay", any capitals.
const COPAY_PATTERN = /\bco[\s-]?pay(?:ment)?s?\b\s*[:=-]?\s*\$?\s*(\d{1,5}(?:\.\d{1,2})?)(?![\d,])/i;
// An insurance service: the name begins with the word "Insurance".
const isInsuranceServiceName = (name) =>
  typeof name === "string" && /^\s*insurance\b/i.test(name);
```

- [ ] **Step 1: Write the failing tests** in `scripts/pb-shape-lib.test.ts` (import with `createRequire` or a default import — match how vitest resolves CommonJS here):
  - `"prints counts and type names only, never a value"`: build three sessions whose every string is a sentinel (`"SENTINEL-NAME"`, service `"Insurance SENTINEL-SVC"`, note `"SENTINEL COPAY $987654"`, booking note `"SENTINEL-BOOKING"`, fee `{ amount: 987654, currency: "USD" }`, `sessionNotes: { name: "SENTINEL-CHART" }`, a record with payer `"SENTINEL-PAYER"` and `memberId: "SENTINEL-MEMBER"`). Assert `summarizeShape(...).join("\n")` matches neither `/SENTINEL/` nor `/987654/`.
  - `"counts presence and type per field"`: for `fee`, `paymentStatus`, `internalNotesHistory`, `notes`, `confirmationStatus`, `clientRecord`, `service`, `consultant`, `sessionDate` — a line `<field>  <present>/<total>  <types>` where types are from `string|number|boolean|null|array|object` only. With two of three sessions carrying `fee`, the fee line contains `2/3` and `object`.
  - `"counts fee kinds, split by insurance service and by a co-pay in a note"`: fixtures give exactly `absent 1 | zero 1 | above zero 1` overall and the stated split.
  - `"counts internal notes per session"`: `none 1 | one 1 | several 1`; and `notes containing "<": 1` for one HTML note.
  - `"says whether the client record inside a session carries insurance"`: a line containing `healthInsuranceProfile key 1/3`.
  - `"counts fetched records"`: `key absent 1 | null 1 | present 1`, `policies: none 2 | one 1 | several 0`, `policy has payer name: 1/1`, and a failed fetch counted as `could not be fetched 1`.
  - `"compares the single session with the list"`: for each of `fee`, `paymentStatus`, `internalNotesHistory`, `notes`, a `yes`/`no` for the single session; `singleSession: null` prints `single session: not fetched`.
  - `"survives junk"`: `sessions: [null, 7, "x", {}]` does not throw.
  - `COPAY_PATTERN`: matches and captures `10` in `"Dr. Bob XX | COPAY $10 | Visit 4/5 | Expires 12/10/2026"`; `"10.50"` in `"Copay: 10.50"`; `"0"` in `"co-pay $0"`; `"25"` in `"co pay 25"`; no match in `"copay waived"`, `"No copay"`, `"Visit 4/5"`, `"COPAY: N/A"`.
  - `isInsuranceServiceName`: true for `"Insurance 🏥 Follow Up Visit"`, `"Insurance 🟢🏥 Initial Visit"`, `"insurance follow up"`; false for `"Worker's Compensation 👷⚠️ Initial Visit"`, `"Personal Injury 🚗💥 Follow Up Visit"`, `"Regular 🚪 Follow Up Visit"`, `"Uninsured visit"`, `null`.
- [ ] **Step 2: Run `npx vitest run scripts/pb-shape-lib.test.ts`.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement `scripts/pb-shape-lib.js`** (CommonJS, no dependencies): `summarizeShape`, `COPAY_PATTERN`, `isInsuranceServiceName`. First line it returns: `Practice Better shape check — counts only, no values`. Cancelled sessions (`cancelled === true`) are counted in a `sessions: N (cancelled C, without a client record G)` line and left out of every other count.
- [ ] **Step 4: Run the test.** Expected: PASS.
- [ ] **Step 5: Implement `scripts/pb-appointments-shape.js`**, modelled on `scripts/setup-pb-webhook.js` (same token call, `scope: "read"`, `require("dotenv")` kept). `node scripts/pb-appointments-shape.js [YYYY-MM-DD]`; without a day, the clinic's today (`America/Los_Angeles`). It makes, in order: the token; `GET /consultant/sessions?date_gte&date_lte&limit=100` for that clinic day (bounds built as `clinicDayBounds` in `src/lib/practice-better.ts` builds them); `GET /consultant/sessions/{id}` for the first non-cancelled session; `GET /consultant/records/{id}` for each distinct patient with an insurance service, at most 10, 300 ms apart. It prints only `summarizeShape`'s lines. On any failed request it prints the step and the HTTP status only — never a response body — and exits 1.
- [ ] **Step 6: Run it without credentials** (`node scripts/pb-appointments-shape.js`). Expected: exits 1 with a one-line "PB_CLIENT_ID / PB_CLIENT_SECRET are not set" message and no stack trace.
- [ ] **Step 7: RUNBOOK section** "Checking what Practice Better sends for appointments": why (the Appointments list is built on it), the command — the two `gcloud secrets versions access latest --secret=pb-client-id` / `pb-client-secret` assignments in front of `node scripts/pb-appointments-shape.js`, exactly as the webhook step writes them — and one sentence: "It prints counts and type names only, so its output may be copied to Claude. Run it on a clinic day with at least one insurance appointment."
- [ ] **Step 8: `npm test` and `npm run lint`.** Expected: PASS, no new warnings.
- [ ] **Step 9: Commit** — `feat(scripts): a shape check of Practice Better's appointments — counts only`. Push, open PR A.

### GATE — the owner's step (nothing in Part 2 starts before this)

1. The owner merges PR A (after hours), executes the job `rac-migrate`, and runs the RUNBOOK command on a day with insurance appointments; the output is pasted into the session.
2. Record the output's answers at the top of the Part 2 branch's first commit message and in the PR B description:

| | Question, and the output line that answers it | If yes | If no |
| --- | --- | --- | --- |
| G1 | The LIST carries internal notes as the single reply does: the line `single session internalNotesHistory:` says the same for "in the list" and "by itself" (for example `array (one)` both times), and `internal note entries with a string "notes"` is n/n. (If that day's notes are all `none`, run a day that has one.) | continue | **STOP — back to the owner** (spec: changes the design) |
| G2 | `fee` and `paymentStatus` are present in the LIST (the field table), `fee` is an `object`, and `paymentStatus kinds` shows no `other word` | continue | **STOP — back to the owner** |
| G3 | fetched records: `profile.healthInsuranceProfile` `present` ≥ 1 and `policies` `one`/`several` ≥ 1 (a `null` or an absent key is not "present"; if only the top-level probe is ever present, STOP — the app reads `profile.…`) | Task 4 as written | **STOP — back to the owner** (the flag has no source) |
| G4 | `insurance patients, the record inside the session and the record fetched by itself agree on having a policy` is m/m with m ≥ 1, AND at least one of them has a policy | Task 4 variant "embedded" | Task 4 variant "look-up" |
| G5 | `fee kinds, insurance services`: mostly above zero | nothing changes | tell the owner in the PR: the note fallback will be the usual case |
| G6 | `fee amounts above zero that are multiples of 100` is n/n or nearly (the fee is in cents, as Practice Better's spec says) | continue | **STOP — back to the owner** (the unit of the fee is not what the spec says) |
| G7 | `internal notes containing "<"` | `noteText` (Task 3) is exercised by real data — say so in the PR | nothing changes (`noteText` is built either way) |

--- | --- | --- | --- |
| G1 | `internalNotesHistory` present in the LIST | continue | **STOP — back to the owner** (spec: changes the design) |
| G2 | `fee` and `paymentStatus` present in the LIST | continue | **STOP — back to the owner** |
| G3 | fetched records: `profile.healthInsuranceProfile` `present` ≥ 1 (a `null` or an absent key is not "present"; if only the top-level probe is ever present, STOP — the app reads `profile.…`) | Task 4 as written | **STOP — back to the owner** (the flag has no source) |
| G4 | the record INSIDE a session: `profile.healthInsuranceProfile` `present` ≥ 1 | Task 4 variant "embedded" | Task 4 variant "look-up" |
| G5 | `fee kinds` for insurance services: mostly above zero | nothing changes | tell the owner in the PR: the note fallback will be the usual case |

---

### GATE RESULT — 2026-12-07 (the owner ran the shape check for the clinic day 2026-12-04)

Conclusions only; the counts stay out of this public repository.

| | Answer | What follows |
| --- | --- | --- |
| G1 | yes — the list carries the internal notes exactly as the single reply does; every entry has a string `notes` | continue |
| G2 | yes — `fee` is an object on every session. `paymentStatus` is the word `paid` or is NOT SENT at all; `unpaid` and `partial` did not occur | continue — see the ruling below |
| G3 | yes — a client record fetched by itself carries `profile.healthInsuranceProfile` with policies and payer names; a patient with none has NO such key | Task 4 as written |
| G4 | no — the record inside a session never carries the insurance | Task 4 is the "look-up" variant only; the "embedded" variant is not built |
| G5 | about half of the insurance appointments have a fee above zero; the rest are $0 with the co-pay in the internal note | the "(from note)" fallback is an everyday case, not a rarity — say so in PR B |
| G6 | yes — the fee is in cents (the amounts that are not whole dollars fit the clinic's $112.50 service) | continue |
| G7 | no note contains "<" | `noteText` is built all the same |

**Ruling after the gate — the Paid column.** The owner asked for "a boolean for if it's been paid", and Practice Better sends `paid` or nothing. So an appointment with no payment status is shown as **Not paid** (the same look as Unpaid), not as "—". `unpaid` and `partial` keep their own words if Practice Better ever sends them. `DayAppointment.paymentStatus` stays `null` in the data; only the page words it.

**Request cost, re-checked with real numbers:** a clinic day has roughly twenty insurance patients, so the first load makes about twenty record look-ups (four at a time), and every later load re-asks only the patients with no insurance on file. Well inside 10,000 a day.

# Part 2 — PR B: the feature (a FRESH branch `dashboard-appointments-tab` from `origin/main` after PR A is merged — PRs are squash-merged, never reuse PR A's branch)

### Task 3: The rules — `src/lib/appointments.ts`

**Files:**
- Create: `src/lib/appointments.ts`, `src/lib/appointments.test.ts`

**Interfaces:**
- Consumes: `CLINIC_TZ` from `./clinic-time`; `COPAY_PATTERN`, `isInsuranceServiceName` from `scripts/pb-shape-lib.js` (in the test only, to hold the two copies together).
- Produces:

```ts
export type PaymentStatus = "unpaid" | "partial" | "paid";

// One Practice Better session, reduced to what the list shows.
export interface DayAppointment {
  id: string;                    // the session's id
  at: string;                    // ISO start
  pbClientId: string | null;     // null = a group session
  pbName: string | null;         // the name inside Practice Better's reply
  service: string | null;
  practitioner: string | null;
  feeCents: number | null;       // null = Practice Better sent none
  paymentStatus: PaymentStatus | null;
  noShow: boolean;
  internalNotes: string[];       // this appointment's own, newest first
  bookingNote: string | null;
}

export interface InsuranceFound { onFile: boolean; payer: string | null }

export function parsePbAppointments(items: unknown, dayYmd: string):
  { appointments: DayAppointment[]; cancelled: number };
export function noteText(raw: unknown): string | null;
export function copayFromNote(note: string): number | null;        // cents
export function feeShown(feeCents: number | null, internalNotes: string[]):
  { cents: number | null; fromNote: boolean };
export function formatMoney(cents: number): string;                // "$10", "$10.50"
export function isInsuranceService(name: string | null): boolean;
export function insuranceFromRecord(record: unknown): InsuranceFound | null;  // null = the record does not say
export type InsuranceStatus = "on_file" | "none" | "unknown";

export interface AppointmentRow {
  id: string;
  at: string;
  patientId: string | null;      // ours; null when not in our table
  name: string;                  // full name | "Group session" | "Name not available"
  group: boolean;
  service: string | null;
  practitioner: string | null;
  fee: { cents: number | null; fromNote: boolean };
  paymentStatus: PaymentStatus | null;
  noShow: boolean;
  insurance: { status: InsuranceStatus; payer: string | null } | null; // null = not an insurance service
  internalNotes: string[];
  bookingNote: string | null;
}

export interface KnownPatient {
  id: string; first_name: string | null; last_name: string | null; pb_client_id: string | null;
}
// insurance: keyed by pbClientId; a patient with an insurance service and
// no entry is "unknown".
export function appointmentRows(
  appointments: DayAppointment[],
  patients: KnownPatient[],
  insurance: Map<string, InsuranceFound>
): AppointmentRow[];

export function parseDay(value: string | null, nowMs: number): string | null; // YYYY-MM-DD; null = not a usable day
export function stepDay(day: string, delta: number): string;
export function clinicNoon(day: string): Date;   // an instant inside that clinic day
export const DAY_RANGE = 366;                    // days either side of today a day may be
```

Rules the tests pin (each is one `it`, named for the rule):

- [ ] **Step 1: Write the failing tests.**
  - `parsePbAppointments`
    - reads a full session: `fee: { amount: 1000, currency: "USD" }` → `feeCents: 1000`; `paymentStatus: "unpaid"`; `service.name`, consultant's `profile.firstName lastName` → `"Jay Ryu"`; `clientRecord.id` → `pbClientId`; `clientRecord.profile.firstName/lastName` → `pbName`; `notes: " hi "` → `bookingNote: "hi"`.
    - `internalNotesHistory: [{ notes: "old" }, { notes: "new" }]` (oldest first, as Practice Better sends) → `internalNotes: ["new", "old"]`; blank and non-string entries dropped.
    - a missing or odd field loses the field, not the row: `fee: "ten"`, `fee: { amount: -5 }`, `fee: { amount: "10" }` → `feeCents: null`; `paymentStatus: "comped"` → `null`; `internalNotesHistory: "x"` → `[]`.
    - `fee: { amount: 0 }` → `feeCents: 0` (zero is a fee; absent is not).
    - `cancelled: true` is left out and counted: two cancelled of five → `cancelled: 2`, three appointments.
    - `confirmationStatus: "noshow"` → `noShow: true`.
    - no `clientRecord` → `pbClientId: null` (a group session), kept.
    - no `sessionDate`, an unparseable one, or a session on another clinic day → dropped, not counted as cancelled.
    - **(Review Focus 3)** `sessionDate: "2026-12-08T07:30:00Z"` (11:30 pm on Dec 7 in the clinic) belongs to `"2026-12-07"` and not to `"2026-12-08"`.
    - sorted by time, then by `id`, so two sessions at the same minute keep one order.
    - never copies `sessionNotes`: a session with `sessionNotes: { name: "CHART" }` → `JSON.stringify(result)` does not contain `"CHART"`.
    - junk (`null`, `"x"`, `[null, 3]`) → `{ appointments: [], cancelled: 0 }`.
  - `noteText` **(Review Focus 1)**: `"<p>COPAY $10</p><p>Visit 4/5</p>"` → `"COPAY $10\nVisit 4/5"`; `"a<br>b"` → `"a\nb"`; `"Tom &amp; Ann &lt;3"` → `"Tom & Ann <3"`; `"  a \n\n\n b  "` → `"a\n\nb"`; `""`, `"   "`, `"<p></p>"`, `7` → `null`; a 5,000-character note is returned whole.
  - `copayFromNote`: the owner's line `"Dr. Bob XX | COPAY $10 | Visit 4/5 | Expires 12/10/2026"` → `1000`; `"Copay: 10.50"` → `1050`; `"co-pay $0"` → `0`; `"co pay 25"` → `2500`; `"copay waived"`, `"No copay"`, `"Visit 4/5"`, `"COPAY: N/A"`, `""` → `null`.
  - `COPAY_PATTERN` and `isInsuranceServiceName` from `scripts/pb-shape-lib.js` agree with `copayFromNote` / `isInsuranceService` on every case above and in Task 2 (one loop over the shared cases).
  - `feeShown` (the owner's order: the fee first, the note second):
    - `(1000, ["COPAY $25"])` → `{ cents: 1000, fromNote: false }`
    - `(0, ["COPAY $10"])` → `{ cents: 1000, fromNote: true }`
    - `(null, ["COPAY $10"])` → `{ cents: 1000, fromNote: true }`
    - `(0, ["running late", "COPAY $10"])` → `{ cents: 1000, fromNote: true }` (the newest note that has one)
    - `(0, ["COPAY $15", "COPAY $10"])` → `1500` (newest wins)
    - `(0, ["COPAY $0"])` → `{ cents: 0, fromNote: true }`
    - `(0, [])` → `{ cents: 0, fromNote: false }`; `(null, [])` → `{ cents: null, fromNote: false }`
  - `formatMoney`: `1000` → `"$10"`, `1050` → `"$10.50"`, `0` → `"$0"`, `11250` → `"$112.50"`, `100000` → `"$1,000"`.
  - `isInsuranceService`: the Task 2 cases.
  - `insuranceFromRecord`:
    - `{ profile: { healthInsuranceProfile: { policies: [{ payer: { name: "Aetna" } }] } } }` → `{ onFile: true, payer: "Aetna" }`
    - two policies with payers `"Aetna"`, `"VSP"` → `payer: "Aetna, VSP"`; a policy with no payer name → `{ onFile: true, payer: null }`
    - `policies: []`, `policies: null`, `healthInsuranceProfile: null`, no `healthInsuranceProfile` key → `{ onFile: false, payer: null }`
    - `null`, `{}`, `{ profile: "x" }` (no profile object) → `null`
  - `appointmentRows`:
    - name: our table first (`"Ann Licater"` from `first_name`/`last_name`), then `pbName`, then `"Name not available"`; a group session is `"Group session"`, `group: true`, `patientId: null`.
    - `insurance` is `null` unless the service is an insurance service; for one: map entry `{ onFile: true, payer: "Aetna" }` → `{ status: "on_file", payer: "Aetna" }`; `{ onFile: false }` → `{ status: "none", payer: null }`; no entry → `{ status: "unknown", payer: null }`.
    - a patient with two appointments has two rows.
    - `fee` is `feeShown(...)` of that appointment's own notes.
  - `parseDay` (NOW = 10:00 on 2026-12-07 in the clinic): `null` → `"2026-12-07"`; `"2026-12-06"` → itself; `"2026-02-30"`, `"12/07/2026"`, `"2026-12-7"`, `""`, a day 367 days away → `null`; at 23:30 clinic time on Dec 7 (07:30Z Dec 8) `null` → `"2026-12-07"`.
  - `stepDay` **(Review Focus 3)**: `("2026-12-07", 1)` → `"2026-12-08"`; `("2026-12-31", 1)` → `"2027-01-01"`; `("2027-03-14", 1)` → `"2027-03-15"` and `("2027-11-07", 1)` → `"2027-11-08"` (clock-change days); `("2026-03-01", -1)` → `"2026-02-28"`.
  - `clinicNoon("2026-12-07")` falls on `"2026-12-07"` in `CLINIC_TZ`; so does `clinicNoon("2027-03-14")`.
- [ ] **Step 2: Run `npx vitest run src/lib/appointments.test.ts`.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement `src/lib/appointments.ts`.** Follow `parsePbSessions` in `src/lib/expected.ts` for the defensive reading. `copayFromNote` uses the pattern of Task 2 verbatim. `noteText`: block tags (`</p>`, `<br>`, `</div>`, `</li>`) become line breaks, other tags are removed, the five entities `&amp; &lt; &gt; &quot; &#39;` and `&nbsp;` are decoded AFTER tags are removed, runs of 3+ line breaks become 2, each line trimmed. `stepDay` does its arithmetic on a UTC date, never by adding 24 hours to a local one. `clinicNoon(day)` is `new Date(`${day}T20:00:00.000Z`)`. Money rounds to a whole cent. Header comment in the file's voice: what the list is for, "Pure", and the two anti-goals (unknown is not $0; `sessionNotes` is never read).
- [ ] **Step 4: Run the test.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(appointments): the rules — what a Practice Better session shows, the fee, the co-pay in a note`.

### Task 4: One day's appointments — `src/lib/appointments-server.ts`

**Files:**
- Create: `src/lib/appointments-server.ts`, `src/lib/appointments-server.test.ts`

**Interfaces:**
- Consumes: Task 3's exports; `fetchDaySessionItems(now: Date) → { items, complete }` and `fetchClientRecord(id) → record | null` (throws on a failed request) and `clinicDayBounds` from `./practice-better`; `fakeSupabase` from `./testing/fake-supabase`.
- Produces:

```ts
export interface AppointmentsReply {
  day: string;          // the clinic day listed
  today: string;        // the clinic's today, for the page's "Today"
  fetchedAt: string;    // ISO
  complete: boolean;    // false = the day had more sessions than were read
  cancelled: number;
  rows: AppointmentRow[];
}
export class PracticeBetterUnavailable extends Error {}
export interface InsuranceMemo { /* opaque */ }
export function createInsuranceMemo(): InsuranceMemo;
export const INSURANCE_LOOKUPS_AT_ONCE = 4;
export const INSURANCE_LOOKUP_BUDGET_MS = 8_000;
export async function loadAppointments(
  supabase: SupabaseClient,
  day: string,
  nowMs: number,
  deps?: {
    fetchDay?: typeof fetchDaySessionItems;
    fetchRecord?: (pbClientId: string) => Promise<unknown>;
    memo?: InsuranceMemo;          // default: one per server process
  }
): Promise<{ reply: AppointmentsReply; patientIds: string[] }>;
```

Behaviour:

- `fetchDay(clinicNoon(day))`; a throw → `PracticeBetterUnavailable`. Then `parsePbAppointments(items, day)`.
- Names: one query, `patients` `select("id, first_name, last_name, pb_client_id").in("pb_client_id", ids)`; an error throws `Error("patients fetch failed")` (the route answers "Database error"). `patientIds` = the ids of the patients matched (for the audit row), without duplicates.
- Insurance, only for appointments where `isInsuranceService(service)` and `pbClientId` is set, each patient once:
  - for each patient not in the memo, `fetchRecord(pbClientId)` → `insuranceFromRecord`. At most `INSURANCE_LOOKUPS_AT_ONCE` running; the whole round stops starting new look-ups after `INSURANCE_LOOKUP_BUDGET_MS` and waits no longer than that for those running. A throw, a `null` record, an answer of `null`, or one not finished in time → no entry (the row is "unknown"). (The record inside a session never carries the insurance — gate G4 — so it is not read for this.)
  - The memo remembers only `onFile: true` answers (`pbClientId → payer`), only for the clinic day they were learnt on (`clinicDayBounds(new Date(nowMs)).day`); a "no" is asked again on every load. At 2,000 entries it is emptied.
- Nothing is written to the database. Nothing is logged except `console.error("PB appointments fetch failed")` and `console.error("PB insurance lookup failed")` — fixed strings, no id, no status text.

- [ ] **Step 1: Write the failing tests** (fixtures in the style of `expected-server.test.ts`: `DAY = "2026-12-07"`, a `pbItem(id, pbClientId, time, extra)` helper, `fakeSupabase({ patients: [...] })`, a counting `fetchRecord`):
  - `"lists the day in time order with names from our table"` — two sessions, two known patients → two rows, `patientIds` both ids, `reply.day === DAY`, `reply.today` the clinic day of `nowMs`, `fetchedAt === iso(NOW)`.
  - `"a patient not in our table keeps the name Practice Better sent"`.
  - `"asks Practice Better for the day asked, not for today"` — `day: "2026-12-05"`; the `Date` given to `fetchDay` falls on Dec 5 in the clinic.
  - `"Practice Better down → PracticeBetterUnavailable"`; `"patients cannot be read → throws"`.
  - **(Review Focus 2)** `"an incomplete day says so"` — `fetchDay` returns `complete: false` → `reply.complete === false`.
  - `"looks up insurance only for insurance services"` — one insurance session, one regular → `fetchRecord` called once, with the insurance patient's id; the regular row has `insurance: null`.
  - `"one look-up per patient with two insurance appointments"`.
  - `"on file / none / could not check"` — three patients: a record with a policy, a record with none, a `fetchRecord` that throws → `on_file` (with payer), `none`, `unknown`.
  - `"remembers yes, asks no again"` — two loads with one memo: the patient on file is fetched once in total; the patient with none is fetched on both loads; after the second load's record gains a policy the row is `on_file`.
  - `"a remembered yes is not used on another clinic day"` — second load with `nowMs` a day later fetches again.
  - `"never more than four look-ups at once"` — ten insurance patients, a `fetchRecord` that records its concurrency → max 4.
  - **(Review Focus 4)** `"a look-up that never answers leaves that row unknown and the list still arrives"` — one `fetchRecord` never resolves; with fake timers advanced `INSURANCE_LOOKUP_BUDGET_MS`, `loadAppointments` resolves, that row is `unknown`, the others are answered.
  - `"writes nothing"` — after a load the fake database's tables are unchanged (no `day_schedule_cache` row, no audit row).
  - `"logs no patient data"` — spy on `console.error`; with a failing look-up, every logged argument is one of the two fixed strings.
- [ ] **Step 2: Run `npx vitest run src/lib/appointments-server.test.ts`.** Expected: FAIL, module not found.
- [ ] **Step 3: Implement** per "Behaviour" (say in the file's header comment that the insurance is looked up on the patient's own record because the record inside a session does not carry it — checked against Practice Better on 2026-12-07). The default `fetchRecord` is `fetchClientRecord`.
- [ ] **Step 4: Run the test.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(appointments): one day's list — names from our table, insurance on file from Practice Better`.

### Task 5: The route and its audit row

**Files:**
- Create: `src/app/api/admin/appointments/route.ts`, `src/lib/appointments-route.test.ts`
- Modify: `src/lib/audit-log.ts` (the action and its label), `src/lib/audit-log.test.ts`

**Interfaces:**
- Consumes: `loadAppointments`, `PracticeBetterUnavailable` (Task 4); `parseDay` (Task 3); `dashboardRoute`; `recordStaffActionOnce(supabase, { staffEmail, action, patientIds, detail }, nowMs)`.
- Produces: `GET /api/admin/appointments[?day=YYYY-MM-DD]` → 200 `AppointmentsReply`; 400 `{ error: "day must be a date (YYYY-MM-DD)" }`; 502 `{ error: "Practice Better could not be reached." }`; 500 `{ error: "Database error" }`; 401 / 423 from the wrapper. `StaffAction` gains `"appointments_view"`, label `"Viewed appointments"`.

- [ ] **Step 1: Write the failing tests.**
  - `audit-log.test.ts`: `ACTION_LABELS.appointments_view` is `"Viewed appointments"`; `isStaffAction("appointments_view")`.
  - `appointments-route.test.ts`, mocked like `audit-route.test.ts` (`@/lib/supabase`, `@/lib/admin-auth` with a mutable `dashAt`) plus `vi.mock("@/lib/practice-better", …)` keeping `clinicDayBounds` real and replacing `fetchDaySessionItems` / `fetchClientRecord`:
    - `"answers the day's rows, never cached"` — 200, `cache-control: no-store`, `rows` as expected.
    - `"without ?day it is the clinic's today"`; `"a day that is not a date is refused"` — `?day=12/07/2026` → 400 and Practice Better is not asked.
    - `"Practice Better down → 502"`; `"patients unreadable → 500"`.
    - `"a locked dashboard gets 423 and Practice Better is not asked"` — `dashAt` 31 minutes old.
    - `"a view is written once per 15 minutes for the same person and day"` — two requests → one `staff_audit_log` row: `action: "appointments_view"`, `detail: "2026-12-07"`, `patient_ids` the matched patients; a request for another day writes a second row.
    - `"the audit row and the logs carry no fee, note or insurer"` — the session has note `"SENTINEL COPAY $77"` and payer `"SENTINEL-PAYER"`; the audit rows and every `console.*` argument do not match `/SENTINEL/`.
    - `"the list still shows when the audit row cannot be written"` — the fake database refuses inserts into `staff_audit_log` → 200.
- [ ] **Step 2: Run both test files.** Expected: FAIL.
- [ ] **Step 3: Implement.** Add the action after `checkins_export` in `STAFF_ACTIONS` with a `// (migration 0023)` comment. The route follows `src/app/api/admin/checkins/route.ts` in shape: `export const GET = dashboardRoute(async (req, { email: staffEmail }) => { … })`; the audit row is written after a successful load and before the reply. Header comment: what the reply holds, that it is logged once per 15 minutes, and that the day may travel in the address because it is not patient information.
- [ ] **Step 4: Run `npx vitest run src/lib/appointments-route.test.ts src/lib/audit-log.test.ts src/lib/staff-route.test.ts`.** Expected: PASS — `staff-route.test.ts` passes with no change to its lists.
- [ ] **Step 5: Commit** — `feat(appointments): the dashboard's route — locked with the dashboard, a view in the log`.

### Task 6: The tab

**Files:**
- Create: `src/app/admin/dashboard/appointment-look.ts`, `src/app/admin/dashboard/appointment-look.test.ts`, `src/app/admin/dashboard/AppointmentsPanel.tsx`
- Modify: `src/app/admin/ui/StatusPill.tsx` (export `Pill`), `src/app/admin/dashboard/page.tsx`

**Interfaces:**
- Consumes: `AppointmentsReply` (type only), `AppointmentRow`, `PaymentStatus`, `InsuranceStatus`, `formatMoney`, `stepDay`, `DAY_RANGE`; `CLINIC_TZ`; `leaveDashboard(status)`; `Panel`, `Button`, `Banner`, `Tag`, `tableClass / thClass / trClass / tdClass`.
- Produces:

```ts
// StatusPill.tsx — StatusPill now renders this.
export function Pill(props: { tone: PillLook["tone"]; mark: PillLook["mark"]; children: ReactNode }): JSX.Element;

// appointment-look.ts (pure)
export function paymentLook(status: PaymentStatus | null): { look: PillLook; label: string };
export function insuranceLook(status: InsuranceStatus): { look: PillLook | null; label: string };
export function summaryLine(reply: Pick<AppointmentsReply, "rows" | "cancelled">): string;
export const REFRESH_MS = 5 * 60_000;
export const REFRESH_REST_MS = 30_000;
```

Pinned looks and words (existing tones only — no new theme variable):

| | tone | mark | words |
| --- | --- | --- | --- |
| paid | `finished` | `check` | Paid |
| partial | `next` | `dot` | Partly paid |
| unpaid | `waiting` | `dot` | Unpaid |
| no status sent (`null`) | `waiting` | `dot` | Not paid |
| insurance none | `open` | `alert` | No insurance on file |
| insurance on file | — (plain text) | — | On file · {payer} / On file |
| insurance unknown | — (plain text, `text-ui-text-3`) | — | Could not check |

- [ ] **Step 1: Write the failing tests** (`appointment-look.test.ts`):
  - the three payment looks have three different tones, and `paid` carries the `check` mark; `paymentLook(null)` is `Not paid` with the look of `unpaid` (Practice Better sends `paid` or nothing — gate G2);
  - `insuranceLook("none")` is `{ tone: "open", mark: "alert" }` with `"No insurance on file"`; `"on_file"` and `"unknown"` have no pill (`look: null`) and the words above;
  - `summaryLine`: 14 rows, 1 with `insurance.status === "none"`, `cancelled: 2` → `"14 appointments · 1 without insurance on file · 2 cancelled are not shown"`; with neither → `"14 appointments"`; one row → `"1 appointment"`; none → `"No appointments on this day"`; two "none" rows of the same patient count twice (it counts rows).
  - `StatusPill.test.ts` still passes unchanged.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement `appointment-look.ts` and export `Pill`** from `StatusPill.tsx` (move the `<span>` into `Pill`; `StatusPill` becomes `<Pill {...pillLook(status)}>`; its rendered markup must not change).
- [ ] **Step 4: Implement `AppointmentsPanel.tsx`** — `export default function AppointmentsPanel({ active }: { active: boolean })`:
  - A toolbar `Panel`: ‹ and › `Button`s, the day (`"Mon, Dec 7"` + `" · Today"` when `reply.day === reply.today`), a "Today" `Button` shown when another day is open, "Updated 2:14 pm", and "Refresh" — disabled for `REFRESH_REST_MS` after any load finishes. › is disabled at `DAY_RANGE` days ahead, ‹ at `DAY_RANGE` back.
  - The summary line (`summaryLine`), then a `Panel` holding a table (`tableClass`…): **Time · Patient · Service · Fee · Paid · Insurance · Internal notes**.
    - Time in `CLINIC_TZ` (`"9:00 am"`). Patient: the name; a `Tag` "No-show" when `noShow`.
    - Service: the name as sent; the practitioner under it (`text-ui-text-2`); "Booking note: …" under that when there is one.
    - Fee: `formatMoney(cents)` + `" (from note)"` when `fromNote`; "—" when `cents === null`. Tabular numbers, right-aligned.
    - Paid: `Pill` per `paymentLook` (a `null` status reads "Not paid"); "—" only for a group session.
    - Insurance: per `insuranceLook`; empty when `row.insurance === null`.
    - Internal notes: each note in its own block, newest first, `whitespace-pre-wrap break-words`, the column at least 16rem and never wider than the space left **(Review Focus 1)** — a 2,000-character note wraps and does not widen the page.
  - Every row is rendered the same way: no class depends on the fee or on the payment status other than the pill itself.
  - The first load asks without `?day`; stepping asks with `?day=`. The first day's load shows "Loading…" in place of the table; a refresh of the same day never blanks it.
  - **(Review Focus 5)** a request counter (as `requestRef` in `AuditPanel.tsx`): a reply is shown only if it is the latest request's.
  - 401 / 423 → `leaveDashboard(status)`.
  - A failed load with a list on screen keeps the list under a `Banner`: `"Practice Better could not be reached. This list is from 2:14 pm."` (or `"The list could not be updated. This list is from 2:14 pm."` for any other failure). With no list: the error in a `Banner` and a "Try again" `Button`.
  - **(Review Focus 2)** `reply.complete === false` → a `Banner`: `"This day has more appointments than could be read. Some are missing from this list."`
  - Refresh by itself every `REFRESH_MS` while `active` and `document.visibilityState === "visible"`; on becoming active or visible again, at once if the list is older than `REFRESH_MS`. Never while hidden.
  - No row animation; a new day's table may use the existing fade the check-ins numbers use, a refresh animates nothing.
- [ ] **Step 5: Add the tab in `page.tsx`.** `Tab` gains `"appointments"`; `TABS` becomes Check-ins, **Appointments** (`CalendarDays` from lucide-react), Patients, Setup, Log; `tabFromAddress` accepts `appointments`; an `appointmentsOpened` state like `setupOpened` (the panel mounts the first time the tab is opened and stays mounted); a fifth `role="tabpanel"` div (`id="panel-appointments"`, `hidden={tab !== "appointments"}`, no display class) holding `{appointmentsOpened && <AppointmentsPanel active={tab === "appointments"} />}`. Update the file's header comment (five tabs) and "The four panels" comment.
- [ ] **Step 6: Run `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build`.** Expected: all pass — `staff-theme.test.ts` included (it scans the dashboard's classes).
- [ ] **Step 7: Walk it in a browser** (the project's way: a minted staff cookie and a simulated server — see the memory note "Local verification without Supabase"; Chromium AND WebKit). With a stub for `/api/admin/appointments` returning: an insurance row on file, an insurance row with none, one "could not check", a `$0` row, a "(from note)" row, a "—" fee, a no-show, a group session, a row with two notes, and a 2,000-character note. Check, in light and dark at 1280×800 and 1024×768:
  - every row shows every column, and a `$0` paid row looks the same as an unpaid one apart from its pill;
  - the long note wraps; the page has no sideways scroll at 1280;
  - ‹ › and Today change the day and the address is unchanged apart from `?tab=appointments`;
  - Refresh rests for 30 s; a failed refresh keeps the list under the banner;
  - switching to another tab and back does not reload a fresh list;
  - the dashboard lock (stub a 423) replaces the page with the lock screen.
  Save the screenshots in the scratchpad and name them in the PR.
- [ ] **Step 8: Commit** — `feat(dashboard): Appointments — the day's fees, notes and insurance in one list`.

### Task 7: Write it down, verify, open PR B

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: `CLAUDE.md`.** (a) Route Structure: the dashboard line becomes five tabs with Appointments described in one clause; add `/api/admin/appointments`. (b) A new section "Dashboard appointments (migration 0023 — should be applied)" after "Dashboard check-ins", in the document's voice, covering: what it is for; fee first, note second, "(from note)"; unknown is "—"; every row the same; notes are the appointment's own; the insurance rule (`isInsuranceService`, on file / none / could not check, the memory of "yes"); nothing stored and never in the shared schedule copy; `sessionNotes` never read; the request cost; refresh rules; the audit action; what the gate found (G1–G5, with the date); file map. (c) The audit table gains the `appointments_view` row and 0023 in its heading. (d) Security Notes: the list is recorded in the audit log.
- [ ] **Step 2: Full verification.** `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build`, `npm run test:db`. Expected: all pass. Paste the summary lines into the PR.
- [ ] **Step 3: Commit, push, open PR B.** The description says: what the owner will see; the gate's answers; that 0023 must already be applied (it was, in the gate); what was verified and what was not (no real Practice Better reply has been rendered — only the stub); and the owner's last step from the spec: compare three or four real appointments on the live page against Practice Better before relying on it. Do not merge.
