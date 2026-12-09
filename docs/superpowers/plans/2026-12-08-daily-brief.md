# Dashboard → Daily Brief Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Daily Brief" tab, first on the staff dashboard, that shows the team's written goals and what today holds: the day at a glance, new patients and their forms, approved visits running out, and open herbal medicine orders.

**Architecture:** One dashboard-only route reads today's sessions and the open tasks from Practice Better on every load, makes the per-patient look-ups through one shared limiter, and answers with each part loaded or failed; nothing but the three goals is stored (a second, tiny route over a new table). Pure rules live in `src/lib/brief.ts`. The work ships as two pull requests with an owner step between them: PR A (a migration and a script that reports the SHAPE of Practice Better's tasks and form requests), then PR B (the tab), built on what the script reported.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, vitest, supabase-js against PostgREST, the staff look (`src/app/admin/ui/`, `staff-theme.css`), Practice Better REST API.

**Spec:** `docs/superpowers/specs/2026-12-07-daily-brief-design.md` — read it first; this plan argues from it. The approved look is `docs/superpowers/specs/2026-12-07-daily-brief-mockup.html` (open it in a browser): sizes, spacing, wording and motion are copied from it.

## Global Constraints

- Read `CLAUDE.md` before any task: "Dashboard appointments", "Staff look", "Dashboard lock", "Staff audit log" apply to every task. The Appointments tab (`src/lib/appointments*.ts`, `AppointmentsPanel.tsx`) is the pattern to follow.
- Unknown is said as unknown. "Forms missing", "No forms sent", "Last approved visit", "Owes" and "Receipt signed" are shown only when Practice Better answered and the rule read it with certainty; anything else is "could not check" or no tag.
- Never read, copied or returned: `sessionNotes`, a form request's `completedForm` / answers / `review`, a task's `clientNotes` and `attachments`. Parsers copy only the fields this plan names.
- Names, notes, task text, fees and form names go nowhere but the route's reply and the open page: never into a table, a Realtime broadcast, a `console.*` call, an error message, a request address, or the audit row's `detail`.
- The only stored things are the three goals (`brief_goals`) and the audit row.
- Every new route under `/api/admin` is a `dashboardRoute`; `staff-route.test.ts` passes without touching `NEVER_LOCKED`. Replies are `no-store` (the wrapper sets it).
- Every colour in new UI is a `ui-*` name; a status is a pill with a mark; no shadow has a blur (`staff-theme.test.ts`, `look-guard.ts`). A section's colour is identity only — never the only sign of a warning.
- Practice Better: 5 requests a second, 10,000 a day. Look-ups: at most 4 at once, starts at least 150 ms apart, none after 8 s — one limiter for the whole load.
- All dates are calendar days in the clinic's timezone (`CLINIC_TZ`); the server may run in UTC.
- No migration fallback in code. The audit row fails open by the existing rule.
- Merging to `main` deploys to the live site: merge only with the owner's yes, after hours. Migrations are applied by the owner (job `rac-migrate`), never by this plan. The owner runs the shape script in a terminal of their own.
- `npx tsc --noEmit` is clean before every commit (vitest does not type-check); `npm run test:ops` needs Node 22.18 or newer (this machine's default shell Node is older — use nvm's Node 24).
- A fresh branch per pull request. Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. **A goal box is open when a refresh lands** (the 15-minute refresh, another tab's Save): the text being typed is never replaced or lost. → Task 9.
2. **A day with nothing on it** (a Sunday: no sessions, no open tasks): every section says so in words, the tiles show a grey 0, and no look-up or second sign-in to Practice Better is made. → Task 5, Task 8, Task 9.
3. **The server runs in UTC at 6 pm clinic time**: an order due today is "Due today", not "Overdue"; a goal changed this morning is not "not changed today". → Task 3 (`herbalOrders`, `goalIsStale`).
4. **A long or odd task note** (HTML, 2,000 characters, one unbroken 300-character string, no note at all): shown as plain text that wraps inside its box; "No note on this task." when empty; the page never scrolls sideways. → Task 3 (`parsePbTasks`), Task 9.
5. **One patient in two places** (two Initial Visit appointments; a new patient who also has a herbal order; two open orders): one New-patients row, one form-request look-up per patient per load, and no "Receipt signed" on either of two orders. → Task 5.

---

## File structure

| File | Responsibility |
| --- | --- |
| `supabase/migrations/0024_daily_brief.sql` | `brief_goals` table; `brief_view` joins the audit table's check |
| `supabase/tests/brief_goals.sql`, `supabase/tests/staff_audit_log.sql` | Database tests for both |
| `scripts/pb-brief-shape-lib.js` | Pure: the brief's patterns (script copies) and counts-only summaries |
| `scripts/pb-brief-shape.js` | Asks Practice Better and prints the counts |
| `src/lib/brief.ts` | Pure rules: initial visit, visit count, tasks, herbal orders, form requests, glance, goals |
| `src/lib/lookup-pool.ts` | The spaced, budgeted look-up runner, lifted out of `appointments-server.ts` |
| `src/lib/practice-better.ts` | Gains `fetchOpenTaskItems`, `fetchFormRequestItems` |
| `src/lib/brief-server.ts` | One load of the brief: fetch, join names, look-ups, memory of settled answers |
| `src/lib/brief-goals-server.ts` | Read and save the goals |
| `src/app/api/admin/brief/route.ts`, `…/brief/goals/route.ts` | The two routes |
| `src/app/admin/staff-theme.css` | `.ui-section-edge`, `.ui-edge-*`, `.ui-fold` |
| `src/app/admin/dashboard/brief-look.ts` | Pure: pills, words, summaries, section looks |
| `src/app/admin/dashboard/BriefSection.tsx`, `BriefGoals.tsx`, `BriefHerbal.tsx`, `BriefPanel.tsx` | The tab (flat in `dashboard/`, where the look guard scans) |
| `src/app/admin/dashboard/page.tsx` | The tab row; the brief opens first; Check-ins loads when first opened |

---

# Part 1 — PR A: groundwork (branch `daily-brief`, which already holds the spec, the mockup and this plan)

### Task 1: Migration 0024 — the goals table and the audit action

**Files:**
- Create: `supabase/migrations/0024_daily_brief.sql`, `supabase/tests/brief_goals.sql`
- Modify: `supabase/tests/staff_audit_log.sql`

**Interfaces:**
- Produces: table `public.brief_goals (period text primary key check (period in ('month','week','day')), body text not null default '' check (char_length(body) <= 500), updated_at timestamptz not null default now(), updated_by text not null)`, row-level security on, no policy of its own; `staff_audit_log_action_check` accepts `'brief_view'` as well as 0023's thirteen.

- [ ] **Step 1: Write the failing database tests.** `brief_goals.sql` in the style of `supabase/tests/day_schedule_cache.sql`: a row per period can be written and upserted on `period`; `period = 'year'` is refused (23514); a 501-character body is refused, 500 is accepted; RLS is enabled on the table. In `staff_audit_log.sql`: run 0024 a second time with rows of every action present (as the 0023 block does), and insert one `brief_view` row with detail `'2026-12-08'`.
- [ ] **Step 2: Run `npm run test:db`.** Expected: FAIL (no such table; 23514 on `brief_view`).
- [ ] **Step 3: Write the migration.** Header comment in the voice of 0023 / 0020: what it adds, "Apply AFTER 0023", safe to re-run (`create table if not exists`, drop-and-add the constraint with all fourteen actions listed), that grants and the `app_all` policy come from `rac-migrate`'s grants step, and that until it is applied the brief's goals answer "Database error" and its audit row is refused.
- [ ] **Step 4: Run `npm run test:db` and `npm run test:ops`.** Expected: PASS (`test:ops` applies every migration through `migrate.sh`).
- [ ] **Step 5: Commit** — `feat(brief): migration 0024 — the goals table and the brief's audit action`.

### Task 2: The shape check

**Files:**
- Create: `scripts/pb-brief-shape-lib.js`, `scripts/pb-brief-shape.js`, `scripts/pb-brief-shape-lib.test.ts`
- Modify: `deploy/RUNBOOK.md` (a short "Checking what Practice Better sends for the Daily Brief", beside the Appointments one)

**Interfaces:**
- Produces (CommonJS, `module.exports`):

```js
// The script's copies of the rules; Task 3's test holds them to src/lib/brief.ts.
HERBAL_TITLE_PATTERN  = /^[^\p{L}]*herbal\s+med/iu
INITIAL_VISIT_PATTERN = /\binitial\s+visit\b/i
RECEIPT_FORM_PATTERN  = /^\s*herbal\s+medicine\s+receipt\b/i
VISIT_COUNT_PATTERN   = /\bvisits?\s*[#:]?\s*(\d{1,3})\s*(?:\/|of)\s*(\d{1,3})(?!\d|\s*\/\s*\d)/i   // the first match in a note
DUE_LINE_PATTERN      = /^\s*due(?:\s+date)?\s*[:-]?\s*(?:[a-z]{3,9}\.?,?\s+)?(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\s*$/i
ORDERED_LINE_PATTERN  = /^\s*date\s+ordered\s*[:-]?\s*(?:[a-z]{3,9}\.?,?\s+)?(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/i
BALANCE_LINE_PATTERN  = /^\s*balance(?:\s+due)?\s*[:-]?\s*\$?\s*(\d{1,5}(?:\.\d{1,2})?)\s*$/i
summarizeBriefShape({ taskLists, sessions, formChecks, receiptChecks }) -> string[]   // lines of counts and type names only
```

- What the script asks (read-only, `scope: "read"`, 300 ms between requests, 20 s timeout, failures printed as step + HTTP status only — copy `request` / `failStep` from `pb-appointments-shape.js`):
  1. `GET /consultant/reminders?completed=false&limit=100` three ways: no `type`, `type=consultant`, `type=client`.
  2. Today's sessions (as `pb-appointments-shape.js`).
  3. `GET /consultant/formrequests?records=<id>&limit=100` for up to 5 of today's Initial Visit patients and up to 5 patients of open Herbal Med tasks.
  The request helpers both shape scripts use live in `scripts/pb-request.js` (not copied).
- What it prints, per gate question:
  - **G1** per task list: HTTP result, number of items, `hasMore`, a count per `reminderType`, per `isTeamShared`, per type of `completed`.
  - **G2** of the list with the most Herbal Med matches: how many titles match; of those, how many have `clientRecord.id` as text, `notes` per type, how many notes have a readable Due line, Ordered line and Balance line, how many have a `dueDate`.
  - **G3** per patient checked: number of requests, `hasMore`, completed true / false / other, types of `form.name`, `dateCompleted`, `dateCreated`; over all herbal patients, how many have a completed request matching the receipt rule.
  - **G4** of today's sessions: number with internal notes, number whose notes contain the word "visit", number where the rule reads a count, and of those how many are last / one left / over.
- Never printed: a title, a note, a name, a form's name, an id, a token, an amount, a date from the data.

- [ ] **Step 1: Write the failing tests** (`pb-brief-shape-lib.test.ts`, like `pb-shape-lib.test.ts`): given fixtures whose every text value contains `SENTINEL`, no output line matches `/SENTINEL/`; the G1–G4 counts are right for a fixture with 3 tasks (2 herbal, 1 without notes), 4 sessions (notes `"COPAY $10, Visit 4/5"`, `"Visit 12/10/2026"`, `"Visit 12/12"`, none) and 2 form-request lists; a task list that failed prints its failure and the others still print.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement the lib, then the script.**
- [ ] **Step 4: Run `npx vitest run scripts/pb-brief-shape-lib.test.ts` and `npm run lint`.** Expected: PASS. The script itself is not run here: it needs the owner's credentials.
- [ ] **Step 5: Commit, push, open PR A** — `feat(brief): groundwork — migration 0024 and a shape check of Practice Better's tasks and forms`. The description lists the owner's two steps (below) and says nothing is visible on the site yet. Do not merge.

### Gate — the owner, between the two pull requests

1. Merge PR A after hours; execute `rac-migrate`; its log shows `applied 0024_daily_brief.sql`.
2. In a terminal of their own: `node scripts/pb-brief-shape.js`, and paste the output.

Read the output before Part 2:

- **G1 — can the key see the tasks?** If every task list is empty or refused, STOP: Herbal orders cannot be built as designed; ask the owner. Otherwise note which `type` (if any) `fetchOpenTaskItems` must send.
- **G2** — if `notes` is not text in the list, or few notes have a readable Due line, adjust `parsePbTasks` / the Due pattern in Task 3 (both copies) and say so in PR B.
- **G3** — confirm `completed` is a boolean and `form.name` is text; every list's "for the patient asked: N of M" must have N equal to M — if `records=` did not narrow the list, STOP and ask.
- **G4** — if notes hold "visit" where the rule reads no count, look at the count of each and widen the rule only for a form the owner confirms.

Record the answers (with the date) in PR B's description and in CLAUDE.md (Task 10).

**The gate's answers (the owner's run, 2026-12-08, after #96 was merged):**

- **G1 — yes.** All three task lists answered. The Herbal Med tasks are the team's own tasks: `reminderType: consultant`, team-shared, 7 open, one page. The untyped list is mostly tasks assigned to clients (93 of its first 100, with more pages). So `fetchOpenTaskItems` sends `type=consultant`.
- **G2 — as designed.** 7 of 7 Herbal Med tasks carry a client record id and a text note; a readable Due line in 6, an Ordered line in 6, a Balance line in 5; none has a due date of its own in Practice Better. The patterns stay as they are: a note that does not follow the format shows "No due date" or no "Owes" tag, as designed.
- **G3 — as designed.** `completed` is a boolean and `form.name` is text everywhere; `records=` narrows the list (N of N for all five patients); `dateCompleted` is text when completed and absent when not; at most 22 requests for a patient (under the 100 a page). 2 of 5 herbal patients have a completed receipt.
- **G4 — as designed** (the owner's second run, for Monday 2026-12-07, after Task 2b gave the script a day): 29 sessions, internal notes on 20, the word "visit" in 18, a count read in 16 — 3 on the last visit, 2 with one left, 11 with more left, none over. Two notes hold "visit" without a count the rule reads; the owner was asked how they are worded. The three Initial Visit patients that day had every form completed.

---

# Part 2 — PR B: the tab (a fresh branch `daily-brief-tab` from the updated `main`)

### Task 2b: The shape check looks at any day

**Files:**
- Modify: `scripts/pb-brief-shape.js`, `scripts/pb-brief-shape-lib.js`, `scripts/pb-brief-shape-lib.test.ts`, `deploy/RUNBOOK.md`

**Interfaces:**
- Produces: `node scripts/pb-brief-shape.js [YYYY-MM-DD]` — without a day, the clinic's today (as now); with one, that day's sessions (`dayBounds(day)` from `scripts/pb-request.js`), exactly as `pb-appointments-shape.js` takes its day. A day not written `YYYY-MM-DD` stops with `The day must be written YYYY-MM-DD.` before anything is asked. The output's first lines say which day was checked (`Day checked: 2026-12-07` — the day asked for is the owner's own input, not data) and the G4 heading reads "that day's sessions". Tasks and form requests are not affected by the day.

- [ ] **Step 1: Write the failing test** — `summarizeBriefShape({ …, day: "2026-12-07" })` has the line `Day checked: 2026-12-07`; the SENTINEL test still passes with a day given.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement**; the runbook section gains the second command with a day and one sentence on why (a day the clinic was closed has no appointments to look at).
- [ ] **Step 4: Run `npx vitest run scripts/`, `npx tsc --noEmit`, `npm run lint`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(brief): the shape check takes a day, for a day the clinic was open`.

### Task 3: The rules — `src/lib/brief.ts`

**Files:**
- Create: `src/lib/brief.ts`, `src/lib/brief.test.ts`

**Interfaces:**
- Consumes: `DayAppointment`, `KnownPatient`, `noteText` from `./appointments`; `CLINIC_TZ`.
- Produces:

```ts
export function isInitialVisit(service: string | null): boolean;

export interface VisitCount { used: number; approved: number }
// One note: the first match of VISIT_COUNT_PATTERN anywhere in it; either number 0 → null.
export function visitCountFromNote(note: string): VisitCount | null;
export type VisitsKind = "last" | "one_left" | "over";
// Newest note first; the first note that holds a count decides. used === approved → last; used === approved - 1 → one_left; used > approved → over; else null.
export function visitsRunningOut(internalNotes: string[]): (VisitCount & { kind: VisitsKind }) | null;

export interface OpenTask { id: string; title: string; note: string | null; dueDate: string | null; createdAt: string | null; pbClientId: string | null; pbName: string | null }
// Copies only id, title, notes (through noteText), dueDate, dateCreated, clientRecord.id, clientRecord.profile first/last name. No id or no title → dropped. completed === true → dropped.
export function parsePbTasks(items: unknown): OpenTask[];
export function isHerbalTitle(title: string): boolean;
export function nameFromHerbalTitle(title: string): string | null;   // what follows "Herbal Med" / "Herbal Medicine", trimmed of spaces, ":" and dashes
export function dueFromNote(note: string): string | null;            // "YYYY-MM-DD"; first Due line; must be a real date; 2-digit year → 20yy
export function orderedFromNote(note: string): string | null;
export function balanceFromNote(note: string): number | null;        // cents; first Balance line

export interface HerbalOrder { id: string; patientId: string | null; pbClientId: string | null; name: string; note: string | null; due: string | null; dueInDays: number | null; owesCents: number | null; receiptSigned: boolean }
// Herbal tasks only. due = dueFromNote ?? the clinic day of task.dueDate ?? null. owesCents only when > 0.
// name: our patient → pbName → nameFromHerbalTitle → "Name not available".
// Sorted: due ascending, null last, ties by createdAt then id. receiptSigned from `signed` (task ids).
export function herbalOrders(tasks: OpenTask[], patients: KnownPatient[], signed: ReadonlySet<string>, todayYmd: string): HerbalOrder[];
// The day a receipt must be on or after: orderedFromNote ?? the clinic day of createdAt ?? null (null → never signed).
export function orderDay(task: OpenTask): string | null;

export interface FormRequestSeen { formName: string | null; completed: boolean; completedDay: string | null }
// null = unreadable: not an array, or any item whose `completed` is not a boolean.
export function parsePbFormRequests(items: unknown): FormRequestSeen[] | null;
export function isHerbalReceipt(formName: string | null): boolean;
export type FormsAnswer = { status: "complete" } | { status: "missing"; forms: string[] } | { status: "none_sent" } | { status: "unknown" };
// Receipt requests left out first. None left → none_sent. Any not completed → missing (names deduped, in order; a nameless one is "Untitled form"). Else complete.
export function formsAnswer(requests: FormRequestSeen[] | null): FormsAnswer;
export function receiptSignedSince(requests: FormRequestSeen[] | null, sinceYmd: string | null): boolean;

export interface Glance { count: number; firstAt: string | null; lastAt: string | null; byPractitioner: { name: string; count: number }[] }
// Group sessions count; byPractitioner most first then by name; a session with no practitioner is not in it.
export function glanceOf(appointments: DayAppointment[]): Glance;

export const GOAL_PERIODS = ["month", "week", "day"] as const;
export type GoalPeriod = (typeof GOAL_PERIODS)[number];
export const GOAL_MAX = 500;
// Text only; \r\n → \n; control characters other than \n removed; lines trimmed at the end; whole trimmed; over GOAL_MAX characters → null.
export function cleanGoalText(value: unknown): string | null;
// month: changed in an earlier clinic month; week: before this clinic week's Monday; day: before today. Never changed (null) → false.
export function goalIsStale(period: GoalPeriod, updatedAt: string | null, nowMs: number): boolean;
```

- [ ] **Step 1: Write the failing tests** (`brief.test.ts`). Cases that pin the rules:
  - `isInitialVisit`: `"Insurance 🟢🏥 Initial Visit"`, `"initial  visit"`, `"Worker's Compensation 👷⚠️ Initial Visit"` → true; `"Insurance 🏥 Follow Up Visit"`, `"Initial Consult"`, `null` → false.
  - `visitCountFromNote`: `"COPAY $10, Visit 4/5"` → 4/5; `"Dr. X | WC One Call $0 | Visit 6/12"` → 6/12; `"visit 12 / 12"`, `"Visit #3 of 6"`, `"Visits: 2/8"`, `"Follow up visit 3/6 today"` read (anywhere in the note — the owner: a note only carries its own appointment's count); `"Visit 12/10/2026"`, `"Visit 4/5/26"`, `"Visit 0/5"`, `"Visit 3/0"`, `"Visit 1234/5"`, `"revisit 4/5"`, `"Visit soon"` → null; `"Dr. Bob | COPAY $10 | Visit 4/5 | Expires 12/10/2026"` → 4/5.
  - `visitsRunningOut`: `["Visit 5/5"]` → last; `["Visit 4/5"]` → one_left; `["Visit 6/5"]` → over; `["Visit 3/5"]`, `[]`, `["no count"]` → null; `["call patient", "Visit 5/5"]` → last (first note WITH a count); `["Visit 2/5", "Visit 5/5"]` → null (the newer count decides); `["Visit 1/1"]` → last.
  - `parsePbTasks`: copies only the named fields — an item carrying `clientNotes: "SENTINEL"`, `attachments: ["SENTINEL"]` and an unknown field yields nothing matching `/SENTINEL/` in `JSON.stringify(result)`; `notes` as HTML becomes plain lines **(Review Focus 4)**; `notes: null` → `note: null`; not an array → `[]`; `completed: true` dropped.
  - `isHerbalTitle`: `"🌿🍵Herbal Med Ann Lee"`, `"herbal  med - Ann"`, `"  Herbal Medicine Ann"` → true; `"Sign Intake Note"`, `"Order herbal med"` → false. `nameFromHerbalTitle("🌿🍵Herbal Med Ann Lee")` → `"Ann Lee"`; `"Herbal Med"` → null.
  - `dueFromNote`: the spec's example note → `"2026-12-07"`; `"Due 12/12/2026"`, `"due: 1/5/27"` read; `"Due: 02/30/26"`, `"Due: 13/01/26"`, `"Due: soon"`, `"Balance due: $50"`, no Due line → null. `orderedFromNote` likewise. `balanceFromNote`: `"Balance: $120"` → 12000; `"Balance: $0"` → 0; `"Balance: 45.50"` → 4550; `"Balance: $1,000"`, `"Balance: $50-100"`, `"Balance: paid"` → null.
  - `herbalOrders` with today `"2026-12-07"`: a non-herbal task is left out; order is overdue, today, future, none; `dueInDays` −3 / 0 / 2 / null; `owesCents` 12000 for `"Balance: $120"`, null for `$0`; the task's own `dueDate` is used when the note has none, read as a clinic day — **(Review Focus 3)** `dueDate: "2026-12-08T02:00:00Z"` is `"2026-12-07"`; names fall back in the pinned order; `receiptSigned` only for ids in `signed`.
  - `parsePbFormRequests`: copies `form.name`, `completed`, the clinic day of `dateCompleted`; an item with `completed: "yes"` → null (whole answer); `completedForm: { answers: "SENTINEL" }` never appears. `formsAnswer`: all completed → complete; one not → missing with its name once; only a receipt request → none_sent; `[]` → none_sent; null → unknown. `receiptSignedSince`: a completed receipt on `"2026-12-07"` vs since `"2026-12-07"` → true; the day before → false; not completed → false; `since: null` → false; null requests → false.
  - `glanceOf`: counts, first / last ISO, `[{ name: "Dr. Ryu", count: 2 }, { name: "Dr. Park", count: 1 }]`; empty day → `{ count: 0, firstAt: null, lastAt: null, byPractitioner: [] }`.
  - `cleanGoalText`: trims; keeps inner line breaks; 500 characters ok, 501 → null; `42` → null; `"  "` → `""`. `goalIsStale` **(Review Focus 3)**: with now = Mon 2026-12-07 18:30 clinic time (`2026-12-08T02:30:00Z`): day goal changed `2026-12-07T16:00:00Z` → false, changed `2026-12-07T06:00:00Z` (Sunday night clinic time) → true; week goal changed Sunday → true, changed Monday → false; month goal changed Nov 30 clinic time → true; `null` → false.
  - **The copies agree:** as `appointments.test.ts:413` does for the co-pay pattern — each of the seven patterns' literal in `brief.ts` equals its literal in `scripts/pb-brief-shape-lib.js`.
- [ ] **Step 2: Run `npx vitest run src/lib/brief.test.ts`.** Expected: FAIL.
- [ ] **Step 3: Implement `brief.ts`.** File header: what the brief is, and the two rules it keeps (copy only named fields; unknown is never a warning). Patterns exactly as Task 2 pins them, adjusted only as the gate required (both copies).
- [ ] **Step 4: Run the test file.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(brief): the rules — who is new, whose visits run out, which herbal orders are open`.

### Task 4: One limiter for every look-up — `src/lib/lookup-pool.ts`

**Files:**
- Create: `src/lib/lookup-pool.ts`, `src/lib/lookup-pool.test.ts`
- Modify: `src/lib/appointments-server.ts`

**Interfaces:**
- Produces:

```ts
export const LOOKUPS_AT_ONCE = 4;
export const LOOKUP_SPACING_MS = 150;
export const LOOKUP_BUDGET_MS = 8_000;
// A job is handed `open`: false once the budget is spent — an answer that arrives then must not be used.
export type LookupJob = (open: () => boolean) => Promise<void>;
// Runs the jobs in order: at most `atOnce` running, starts at least `spacingMs` apart (the first at once),
// none started after `budgetMs`. Resolves when all are done or the budget is spent; leaves no timer behind. A job that throws is that job's loss only.
export function runLookups(jobs: LookupJob[], opts?: { atOnce?: number; spacingMs?: number; budgetMs?: number }): Promise<void>;

// appointments-server.ts
export function insuranceLookups(pbClientIds: string[], learntOn: string, fetchRecord: (id: string) => Promise<unknown>, memo?: InsuranceMemo): { found: Map<string, InsuranceFound>; jobs: LookupJob[] };
```

  `INSURANCE_LOOKUPS_AT_ONCE`, `INSURANCE_LOOKUP_SPACING_MS`, `INSURANCE_LOOKUP_BUDGET_MS` stay exported from `appointments-server.ts` as aliases of the three constants (tests and CLAUDE.md name them). `loadAppointments` becomes `insuranceLookups(…)` + `runLookups(jobs)`.

- [ ] **Step 1: Write the failing tests** (`lookup-pool.test.ts`, fake timers): never more than 4 running; starts 150 ms apart even when answers are instant; after 8 s no job starts and `open()` is false for those still running; a throwing job does not stop the rest; resolves with no pending timers (`vi.getTimerCount() === 0`); an empty list resolves at once.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement** by moving the scheduler out of `lookUpInsurance` unchanged in behaviour.
- [ ] **Step 4: Run `npx vitest run src/lib/lookup-pool.test.ts src/lib/appointments-server.test.ts src/lib/appointments-route.test.ts`.** Expected: PASS — the two Appointments files with no change to their assertions.
- [ ] **Step 5: Commit** — `refactor(appointments): the look-up limiter stands by itself, for the brief to share`.

### Task 5: One load of the brief — `src/lib/brief-server.ts`

**Files:**
- Create: `src/lib/brief-server.ts`, `src/lib/brief-server.test.ts`
- Modify: `src/lib/practice-better.ts`, `src/lib/practice-better.test.ts`

**Interfaces:**
- Consumes: Task 3, Task 4; `fetchDaySessionItems`, `parsePbAppointments`, `isInsuranceService`, `clinicDayBounds`, `getPbToken`.
- Produces:

```ts
// practice-better.ts
// GET /consultant/reminders?completed=false&type=consultant&limit=100 (gate G1: the Herbal Med tasks are the team's `consultant` tasks), before_id cursor as fetchDaySessionItems, at most 3 pages. Throws when unreachable or refused.
export async function fetchOpenTaskItems(): Promise<{ items: unknown[]; complete: boolean }>;
// GET /consultant/formrequests?records=<id>&limit=100, one page; complete = !hasMore. PB_TIMEOUT_MS. Throws on a non-2xx.
export async function fetchFormRequestItems(recordId: string, token?: string): Promise<{ items: unknown[]; complete: boolean }>;

// brief-server.ts
export interface BriefPerson { id: string; at: string; patientId: string | null; name: string; service: string | null; practitioner: string | null }
export interface BriefReply {
  day: string;
  fetchedAt: string;
  // null = Practice Better's sessions could not be read.
  today: null | {
    glance: Glance; cancelled: number; complete: boolean;
    newPatients: (BriefPerson & { forms: FormsAnswer })[];
    visits: (BriefPerson & VisitCount & { kind: VisitsKind; internalNotes: string[] })[];
    insurance: { none: number; unknown: number };
  };
  // null = the tasks could not be read.
  herbal: null | { orders: HerbalOrder[]; complete: boolean };
}
export interface BriefMemo { readonly __brief: true }
export function createBriefMemo(): BriefMemo;
// Throws only when our patients table cannot be read.
export async function loadBrief(supabase: SupabaseClient, nowMs: number, deps?: {
  fetchDay?: typeof fetchDaySessionItems; fetchTasks?: typeof fetchOpenTaskItems;
  fetchForms?: (pbClientId: string) => Promise<{ items: unknown[]; complete: boolean }>;
  fetchRecord?: (pbClientId: string) => Promise<unknown>;
  memo?: BriefMemo; insuranceMemo?: InsuranceMemo;
}): Promise<{ reply: BriefReply; patientIds: string[] }>;
```

- Pinned behaviour:
  - Sessions and tasks are fetched at the same time; either failing nulls its own part only (`console.error` with a fixed line, no error object).
  - `newPatients`: individual sessions with `isInitialVisit(service)`, one row per `pbClientId` (the earliest), in time order. `visits`: every individual session with `visitsRunningOut(internalNotes)`, in time order. Names: ours → Practice Better's → `"Name not available"`.
  - Form requests are fetched once per patient per load — for new patients, and for herbal patients with exactly one open order and a non-null `orderDay` — sharing one sign-in (`sharedToken` as `appointments-server.ts` does). `complete: false` (more than 100) or a throw → that patient's answer is unknown / not signed.
  - One `runLookups` call, jobs in this order: new patients' forms, insurance (`insuranceLookups`, the process's shared insurance memo), receipts.
  - `BriefMemo` remembers, for the clinic day only and by id only (cleared when the day changes, capped at 2,000): pbClientIds whose forms were `complete`, task ids whose receipt was signed. A remembered answer costs no request.
  - `insurance.none` / `unknown` count appointment ROWS of insurance services, as the Appointments summary does.
  - `patientIds`: every patient of ours named in any part, deduplicated.

- [ ] **Step 1: Write the failing tests.** `practice-better.test.ts`: `fetchOpenTaskItems` sends `completed=false&type=consultant&limit=100`, pages with `before_id`, stops at 3 pages with `complete: false`, throws on 500; `fetchFormRequestItems` sends `records=<id>`, uses the token given, `complete: false` when `hasMore`. `brief-server.test.ts` (the in-memory database `src/lib/testing/fake-supabase.ts`, injected fetchers):
  - `"a full day"` — the reply's parts match fixtures (two new patients, one visit row, three orders).
  - `"sessions down → today is null, herbal still shows"` and the reverse; `"patients unreadable → throws"`.
  - **(Review Focus 5)** `"two Initial Visits for one patient are one row"`; `"a new patient who also has a herbal order is asked about once"` — `fetchForms` called once for that id; `"two open orders for one patient: neither is signed and no receipt is asked for"`.
  - `"forms that could not be fetched are unknown, never none_sent"`; `"more than 100 requests → unknown"`.
  - `"the budget: a look-up that never answers leaves its patient unknown and the reply arrives"` (fake timers, 8 s).
  - **(Review Focus 2)** `"a day with nothing"` — no sessions, no tasks: `today` has `glance.count: 0` and empty lists, `herbal.orders` is `[]`, and `fetchForms` / `fetchRecord` are never called.
  - `"settled answers are remembered for the day"` — a second load asks `fetchForms` only for the patient whose forms were missing; a load on the next clinic day asks again.
  - `"nothing but named fields leaves"` — sessions carry `sessionNotes: "SENTINEL"`, tasks `clientNotes: "SENTINEL"`, forms `completedForm: "SENTINEL"`; `JSON.stringify(reply)` and every `console.*` argument do not match `/SENTINEL/`.
- [ ] **Step 2: Run both files.** Expected: FAIL.
- [ ] **Step 3: Implement.** File header as `appointments-server.ts`: what it reads, what it never keeps.
- [ ] **Step 4: Run both files.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(brief): one load — today's sessions, open tasks and the look-ups behind them`.

### Task 6: The goals — table access and route

**Files:**
- Create: `src/lib/brief-goals-server.ts`, `src/app/api/admin/brief/goals/route.ts`, `src/lib/brief-goals-route.test.ts`

**Interfaces:**
- Consumes: `GOAL_PERIODS`, `GoalPeriod`, `cleanGoalText`, `goalIsStale` (Task 3); `dashboardRoute`; table `brief_goals` (Task 1).
- Produces:

```ts
export interface Goal { period: GoalPeriod; text: string; updatedAt: string | null; stale: boolean }
// Always three, in GOAL_PERIODS order; a period with no row is { text: "", updatedAt: null, stale: false }. Throws on a database error.
export async function readGoals(supabase: SupabaseClient, nowMs: number): Promise<Goal[]>;
// Upsert on `period`, updated_at = now, updated_by = the staff email (lowercased). Returns the stored goal.
export async function saveGoal(supabase: SupabaseClient, period: GoalPeriod, text: string, staffEmail: string, nowMs: number): Promise<Goal>;
```

  `GET /api/admin/brief/goals` → 200 `{ goals: Goal[] }`; 500 `{ error: "Database error" }`. `PUT` with JSON `{ period, text }` → 200 `{ goal: Goal }`; 400 `{ error: "Unknown goal" }` for a period not in `GOAL_PERIODS`; 400 `{ error: "A goal is at most 500 characters." }` when `cleanGoalText` is null; 400 for a body that is not JSON; 500 `{ error: "Database error" }`. `updated_by` is never in a reply. No audit row.

- [ ] **Step 1: Write the failing tests** (mocked like `appointments-route.test.ts`): three goals from an empty table; a saved goal is read back trimmed with `updatedAt` set and `stale: false`; saving `""` clears it; a second save replaces the first (one row per period); the pinned 400s write nothing; a locked dashboard gets 423 on GET and PUT and nothing is written; the reply never contains the staff email; a database error → 500 with no error text logged beyond `errorLabel`.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npx vitest run src/lib/brief-goals-route.test.ts src/lib/staff-route.test.ts src/lib/error-label.test.ts`.** Expected: PASS with no change to `staff-route.test.ts`'s lists.
- [ ] **Step 5: Commit** — `feat(brief): the goals — three written lines the whole dashboard shares`.

### Task 7: The brief's route and its audit row

**Files:**
- Create: `src/app/api/admin/brief/route.ts`, `src/lib/brief-route.test.ts`
- Modify: `src/lib/audit-log.ts`, `src/lib/audit-log.test.ts`

**Interfaces:**
- Consumes: `loadBrief` (Task 5); `recordStaffActionOnce(supabase, { staffEmail, action, patientIds, detail }, nowMs)`.
- Produces: `GET /api/admin/brief` → 200 `BriefReply` (also when a part is null); 500 `{ error: "Database error" }`; 401 / 423 from the wrapper. `StaffAction` gains `"brief_view"` (after `appointments_view`, comment `// (migration 0024)`), label `"Viewed the daily brief"`.

- [ ] **Step 1: Write the failing tests**: the label and `isStaffAction("brief_view")`; 200 and `no-store`; `"both of Practice Better's reads down → 200 with both parts null, and no audit row"` (nothing was shown); `"patients unreadable → 500"`; `"locked → 423 and Practice Better is not asked"`; `"a view is written once per 15 minutes for the same person and day"` — action `brief_view`, detail the clinic day, `patient_ids` the reply's patients; `"the audit row and the logs carry no note, task text or form name"` (SENTINEL fixtures); `"the brief still shows when the audit row cannot be written"`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement**, in the shape of `src/app/api/admin/appointments/route.ts`.
- [ ] **Step 4: Run `npx vitest run src/lib/brief-route.test.ts src/lib/audit-log.test.ts src/lib/staff-route.test.ts src/lib/audit-route.test.ts`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(brief): the route — locked with the dashboard, a view in the log`.

### Task 3b: Three kinds of visit count (the owner's decision of 2026-12-08, after seeing real notes)

The notes carry up to three counts — the approval (`Visit 4/5`), the year (`Annual 23/24`, `Annual Visit 9/20`) and the month (`Dec Visit 2/2`) — and the pill must say which limit it is. Spec section 5 is rewritten for it; this task changes what Tasks 2, 3 and 5 built.

**Files:**
- Modify: `src/lib/brief.ts`, `src/lib/brief.test.ts`, `scripts/pb-brief-shape-lib.js`, `scripts/pb-brief-shape-lib.test.ts`, `src/lib/brief-server.ts`, `src/lib/brief-server.test.ts`, `src/lib/brief-route.test.ts` (only if a fixture depends on the old shape)

**Interfaces:**
- Produces:

```ts
// brief.ts — two more patterns, each with its copy in scripts/pb-brief-shape-lib.js (nine in all)
MONTH_VISIT_PATTERN  = /\b(?:month(?:ly)?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?(?:\s*[.:–—-]\s*|\s+)visits?\s*[#:]?\s*(\d{1,3})\s*(?:\/|of)\s*(\d{1,3})(?!\d|\s*\/\s*\d)/i
ANNUAL_COUNT_PATTERN = /\b(?:semi-?|bi-?)?(?:annual(?:ly)?|yearly)(?:(?:\s*[.:–—-]\s*|\s+)visits?)?\s*[#:]?\s*(\d{1,3})\s*(?:\/|of)\s*(\d{1,3})(?!\d|\s*\/\s*\d)/i
// (Widened in the task's fix round, after review: a separator or a year may sit between the month and "Visit";
// "Month" / "Monthly" are a month's count; "Annually" / "Yearly", with "semi" / "bi" in front or not, a year's.
// Matched spans are blanked with "|", which the approval pattern cannot read across.)

export type VisitScope = "approval" | "year" | "month";
export interface VisitFlag extends VisitCount { scope: VisitScope; kind: VisitsKind }
// One note. At most one count per scope, returned in the order approval, year, month: the first match of each.
// The month's and the year's matches are found first and taken out of the text, and VISIT_COUNT_PATTERN reads what is left —
// so "Dec Visit 1/2" and "Annual Visit 9/20" are never also an approval count. Either number 0 → that count is not read.
export function visitCountsFromNote(note: string): (VisitCount & { scope: VisitScope })[];
// Newest note first; the first note that holds ANY count decides for every scope.
// approval and year: last / one_left / over. month: last / over only (never one_left). Order approval, year, month. [] = nothing to flag.
export function visitsRunningOut(internalNotes: string[]): VisitFlag[];

// brief-server.ts — a visit row carries its flags
visits: (BriefPerson & { flags: VisitFlag[]; internalNotes: string[] })[];   // only sessions with at least one flag
```

  `visitCountFromNote` is removed (nothing else uses it). The script's G4 block prints, per scope, `approval: last a | one left b | more left c | over d`, and the same line for `year` and `month` — counts only.

- [ ] **Step 1: Write the failing tests.** `brief.test.ts`:
  - `visitCountsFromNote`: `"Dr. X | COPAY $0 | Exp 12/21/26 | Visit 1/5"` → `[{ scope: "approval", used: 1, approved: 5 }]`; `"Copay: $30 | Exp 11/07/26 ~ ext to 12/05/26 | Visit 8/8 *MNR"` → approval 8/8; `"NO CPS | Copay: $0 | Annual 2/24 | Dec Visit 1/2"` → `[year 2/24, month 1/2]` and NO approval count; `"CPS July 1 - June 20 | Annual Visit 9/20"` → `[year 9/20]` only; `"Unlimited Visits | Copay $15"` → `[]`; `"Visit 4/5 | Annual 23/24 | December visit 2 of 2"` → approval 4/5, year 23/24, month 2/2 in that order; `"Sept. Visit 2/2"`, `"may visit 1/2"` read as month; `"Annual 12/10/2026"`, `"Dec Visit 12/10/2026"`, `"Annual 0/24"`, `"Visit 12/10/2026"`, `"Visit 4/5/26"`, `"Visit 0/5"`, `"Visit 1234/5"`, `"revisit 4/5"`, `"Visit soon"` → `[]`; every case the old `visitCountFromNote` test read (`"COPAY $10, Visit 4/5"`, `"visit 12 / 12"`, `"Visit #3 of 6"`, `"Visits: 2/8"`, `"Follow up visit 3/6 today"`) → one approval count with the same numbers.
  - `visitsRunningOut`: `["Visit 5/5"]` → `[{ scope: "approval", kind: "last", used: 5, approved: 5 }]`; `["Visit 4/5"]` → approval one_left; `["Visit 6/5"]` → approval over; `["Visit 3/5"]`, `[]`, `["no count"]`, `["Unlimited Visits"]` → `[]`; `["Annual 24/24"]` → year last; `["Annual 23/24"]` → year one_left; `["Annual 25/24"]` → year over; `["Dec Visit 2/2"]` → month last; `["Dec Visit 3/2"]` → month over; `["Dec Visit 1/2"]` → `[]` (a month is never "one left"); `["Annual 2/24 | Dec Visit 1/2"]` → `[]`; `["Annual 23/24 | Dec Visit 2/2"]` → `[year one_left, month last]`; `["Visit 5/5 | Annual 24/24 | Dec Visit 2/2"]` → three flags in the order approval, year, month; `["call patient", "Visit 5/5"]` → approval last; `["Annual 2/24", "Visit 5/5"]` → `[]` (the newer note holds a count, so it decides for every scope); `["Visit 1/1"]` → approval last.
  - "The copies agree" covers nine patterns.
  - `pb-brief-shape-lib.test.ts`: the G4 fixture gains notes `"Annual 23/24 | Dec Visit 2/2"` and `"Annual Visit 9/20"`; the three scope lines have the right counts; no SENTINEL leaks.
  - `brief-server.test.ts`: a session with notes `["Annual 23/24 | Dec Visit 2/2"]` is one visit row with two flags; one with `["Annual 2/24 | Dec Visit 1/2"]` is not a visit row; the existing visit-row assertions move to `flags`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** in brief.ts, the script lib, and brief-server.ts.
- [ ] **Step 4: Run `npm test`, `npx tsc --noEmit`, `npm run lint`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(brief): three kinds of visit count — the approval, the year and the month`.

### Task 8: The look — classes and words

**Files:**
- Create: `src/app/admin/dashboard/brief-look.ts`, `src/app/admin/dashboard/brief-look.test.ts`
- Modify: `src/app/admin/staff-theme.css`

**Interfaces:**
- Consumes: `BriefReply`, `FormsAnswer`, `VisitFlag` (Task 3b), `HerbalOrder`, `Goal`, `Glance` (types); `PillLook`; `formatMoney`; `CLINIC_TZ`.
- Produces (pure):

```ts
export type SectionKey = "goals" | "glance" | "newPatients" | "visits" | "herbal" | "insurance";
// Static class names (Tailwind must see them whole).
export const SECTION_LOOK: Record<SectionKey, { emoji: string; title: string; tint: string; edge: string }>;
export function formsLook(a: FormsAnswer): { look: PillLook | null; label: string };
export function visitLook(flag: VisitFlag): { look: PillLook; label: string };
export function dueLook(order: Pick<HerbalOrder, "due" | "dueInDays">): { main: string; sub: string; tone: "late" | "today" | "plain" };
export function orderTags(order: HerbalOrder): { look: PillLook; label: string }[];
export function goalChangedLine(goal: Goal, nowMs: number): string;
export function newPatientsSummary(rows: { forms: FormsAnswer }[]): string;
// A row counts once: "on a last visit" when any of its flags is last or over, otherwise "with one visit left".
export function visitsSummary(rows: { flags: VisitFlag[] }[]): string;
export function herbalSummary(orders: HerbalOrder[]): string;
export function glanceTiles(reply: BriefReply): { key: SectionKey; value: string; zero: boolean; name: string; lines: string[] }[];   // five, in the spec's order
export const REFRESH_MS = 15 * 60_000;
export const REFRESH_REST_MS = 30_000;
```

Pinned looks and words (existing tones only):

| | section | emoji | tint | edge class |
| --- | --- | --- | --- | --- |
| goals | Goals | 🎯 | `bg-ui-st-complete-bg` | `ui-edge-complete` |
| glance | Today at a glance | 📅 | `bg-ui-st-doctor-bg` | `ui-edge-doctor` |
| newPatients | New patients | 👋 | `bg-ui-st-called-bg` | `ui-edge-called` |
| visits | Approved visits running out | ⏳ | `bg-ui-st-waiting-bg` | `ui-edge-waiting` |
| herbal | Herbal orders | 🌿 | `bg-ui-st-in-use-bg` | `ui-edge-in-use` |
| insurance | Without insurance on file | 🏥 | `bg-ui-st-next-bg` | `ui-edge-next` |

| | tone | mark | words |
| --- | --- | --- | --- |
| forms complete | `finished` | `check` | Forms complete |
| forms missing | `open` | `alert` | Forms missing |
| none sent | `open` | `alert` | No forms sent |
| forms unknown | — (plain, `text-ui-text-3`) | — | Forms: could not check |
| approval last | `open` | `alert` | Last approved visit · 12 of 12 |
| approval one_left | `waiting` | `dot` | One visit left · 4 of 5 |
| approval over | `open` | `alert` | Over the approved count · 6 of 5 |
| year last | `open` | `alert` | Last visit of the year · 24 of 24 |
| year one_left | `waiting` | `dot` | One visit left in the year · 23 of 24 |
| year over | `open` | `alert` | Over the year's count · 25 of 24 |
| month last | `open` | `alert` | Last visit of the month · 2 of 2 |
| month over | `open` | `alert` | Over the month's count · 3 of 2 |
| owes | `waiting` | `dot` | Owes $120 |
| receipt | `finished` | `check` | Receipt signed |

`dueLook`: overdue → `{ main: "Overdue", sub: "was due Fri, Dec 4", tone: "late" }`; today → `{ "Due today", "Mon, Dec 7", "today" }`; future → `{ "Wed, Dec 9", "in 2 days" | "tomorrow", "plain" }`; none → `{ "No due date", "none found in the note", "plain" }`. `goalChangedLine`: `""` when never changed; `"Changed today, 7:31 am"`; `"Changed Tue, Dec 1"`; stale adds `" · not changed this month" | "this week" | "today"`. Summaries and tile lines: the spec's "Today at a glance" table and the mockup's strings, word for word (`"3 today · 2 still need forms"`, `"5 open · 1 overdue · 1 due today · 2 owe"`, `"2 cancelled, not counted"`, `"None today"`, `"All on file"`, `"Could not be loaded"` with value `"—"`); a singular is singular (`"1 still needs forms"`).

CSS, added to `staff-theme.css` with a comment that the colour is identity, not status:

```css
.ui-section-edge { box-shadow: inset 0 3px 0 var(--edge), var(--ui-lift-2); }
.ui-edge-complete { --edge: var(--ui-st-complete); }   /* …and doctor, called, waiting, in-use, next */
/* The fold: copy .order .fold from the mockup as .ui-fold / .ui-fold[data-open] / .ui-fold > div,
   260ms cubic-bezier(0.22, 1, 0.36, 1); under prefers-reduced-motion only the opacity changes. */
```

- [ ] **Step 1: Write the failing tests** (`brief-look.test.ts`): every row of both tables; the three warning looks share `open` + `alert` and no other answer does; `dueLook` for −3, 0, 1, 2, null; `goalChangedLine` for the four cases; each summary with zero, one and several; `glanceTiles` for a full reply, for `today: null` (three tiles `"—"` / "Could not be loaded", herbal tile still a number), and for `herbal: null`; **(Review Focus 2)** for an empty day every tile is `zero: true` with `"0"` and the lines `["No appointments today"]`, `["None today"]`, `["None today"]`, `["None open"]`, `["All on file"]`; `SECTION_LOOK` has six different tints and six different emoji.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement the file and the CSS.**
- [ ] **Step 4: Run `npx vitest run src/app/admin/dashboard/brief-look.test.ts src/lib/staff-theme.test.ts`.** Expected: PASS (the theme test reads the CSS: no blur, names in both themes).
- [ ] **Step 5: Commit** — `feat(brief): the look — one colour and emoji per section, pills for what needs doing`.

### Task 9: The tab

**Files:**
- Create: `src/app/admin/dashboard/BriefSection.tsx`, `BriefGoals.tsx`, `BriefHerbal.tsx`, `BriefPanel.tsx`
- Modify: `src/app/admin/dashboard/page.tsx`

**Interfaces:**
- Consumes: Task 8; `BriefReply`, `Goal` (types); `Panel`, `Button`, `Banner`, `Pill`, `fieldClass`, `buttonClass`; `leaveDashboard(status)`; `noteText` is NOT needed (the server sends plain text).
- Produces: `export default function BriefPanel({ active, onOpenAppointments }: { active: boolean; onOpenAppointments: () => void })`.

- [ ] **Step 1: `BriefSection.tsx`** — the frame every section shares: `Panel` + `ui-section-edge` + the edge class; a head row with the tinted square (34 px, emoji, `aria-hidden`), the title as an `h3`, the summary, an optional action; then `children`, or the empty line, or the failed state (`Practice Better could not be reached for this part. The rest of the brief is up to date.` + "Try again"); an optional foot line. Props: `section: SectionKey`, `summary?`, `action?`, `state: "ok" | "loading" | "failed"`, `empty?: string`, `foot?: string`, `onRetry?`.
- [ ] **Step 2: `BriefGoals.tsx`** — reads `GET /api/admin/brief/goals` on mount; three columns `GOAL · THIS MONTH / THIS WEEK / TODAY` (the word "Goal" in the section's colour). Edit → a `<textarea>` (`fieldClass`, `maxLength={500}`, focus at the end, `ui-fade-in`), the line "Everyone on the dashboard sees this.", Cancel and Save (`primary`); Save sends `PUT`, disabled while it is in flight; on success the words fade up (`ui-settle`); on failure the box stays open with its text and a `Banner` "The goal could not be saved." Empty goal: "No goal written for today." + "Write one". Escape cancels. If the goals cannot be read: "The goals could not be loaded." + "Try again", and nothing else on the page is affected. **(Review Focus 1)** goals are re-read only when `refreshKey` (a prop the panel bumps on a pressed Refresh) changes, and never applied to a period whose box is open. 401 / 423 → `leaveDashboard`.
- [ ] **Step 3: `BriefHerbal.tsx`** — the list: per order a row (due label per `dueLook`; name 17 px semibold; `orderTags`; a "Details" `Button` `sm` with a chevron, `aria-expanded`, `aria-controls`), and under it `.ui-fold` holding the note box labelled "Task note" (`whitespace-pre-wrap break-words`, **(Review Focus 4)** `[overflow-wrap:anywhere]`; `"No note on this task."` when `note` is null). Open ids are kept in a `Set` keyed by task id so a refresh keeps them open. "Show all details" / "Hide all details" in the section's action. A caution `Banner` when `complete` is false: "There are more open tasks than could be read. This list is incomplete."
- [ ] **Step 4: `BriefPanel.tsx`** — the day line (`"Monday, December 7"` from `reply.day`, "Updated 7:42 am", Refresh that rests `REFRESH_REST_MS` and spins its icon while loading), `BriefGoals`, the glance (`glanceTiles`; the insurance tile's "See it in Appointments" is a button styled with `linkClass` calling `onOpenAppointments`), then the two-column grid at `min-[1100px]` (New patients + Approved visits left, Herbal orders right) per the mockup. Loading, refresh, the request counter, the failed-refresh banner ("…This brief is from 7:42 am."), visibility rules and 401 / 423 exactly as `AppointmentsPanel.tsx` does them, with `REFRESH_MS` = 15 minutes. Before the first reply every section shows its heading with "Loading…"; the first content fades up (`ui-settle`), a refresh animates nothing except "Updated" fading to its new time (`ui-fade-in`). New-patient and visit rows as the mockup: time 16 px semibold tabular, name, `service · practitioner`, the pill, then the forms list ("Sent, not filled in:" + names; "Nothing has been sent to this patient yet.") or the notes box labelled "Internal note" (each note its own block).
- [ ] **Step 5: `page.tsx`.** `Tab` gains `"brief"`; `TABS` starts with `["brief", "Daily Brief", Sunrise]` (lucide-react). `tabFromAddress`: accepts `checkins` too; nothing asked → `"brief"` (Spotify's way back still → `"setup"`). `open`: `brief` deletes the `tab` parameter, every other tab sets it. Initial state `useState<Tab>("brief")`. A `checkinsOpened` state like `appointmentsOpened`: `CheckinsPanel` mounts the first time its tab is opened (or asked for by the address) and stays. A first `role="tabpanel"` div (`id="panel-brief"`, no display class) holding `<BriefPanel active={tab === "brief"} onOpenAppointments={() => open("appointments")} />`. Update the header comments (six tabs; which panels load when).
- [ ] **Step 6: Run `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build`.** Expected: all pass, `staff-theme.test.ts` included.
- [ ] **Step 7: Walk it in a browser** (the project's way: a minted staff cookie and a simulated server with `page.route` — memory note "Local verification without Supabase"; Chromium AND WebKit), stubbing `/api/admin/brief` and `/api/admin/brief/goals`. In light and dark at 1280×800, 1024×768 and 700 wide, compare against the mockup and check:
  - a full day, a day with nothing (every section says so in words), `today: null`, `herbal: null`, both null;
  - **(Review Focus 4)** a 2,000-character note and a 300-character unbroken string: no sideways scroll at any width;
  - **(Review Focus 1)** with a goal box open and text typed, trigger the 15-minute refresh (fake the clock) and a pressed Refresh: the text is still there;
  - details glide open and shut, cannot be tabbed into while closed, stay open across a refresh; with reduced motion they switch without gliding;
  - Save, Cancel, Escape, a failed Save; a 423 from either route shows the lock screen;
  - the dashboard opens on the brief; `?tab=checkins` opens Check-ins and only then is `/api/admin/checkins` asked; `?tab=patients` and `?spotify=ok#music` behave as before; the tab thumb sits on the right tab after a reload.
  Save the screenshots in the scratchpad and name them in the PR.
- [ ] **Step 8: Commit** — `feat(dashboard): Daily Brief — goals, the day at a glance, new patients, approved visits, herbal orders`.

### Task 10: Write it down, verify, open PR B

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: `CLAUDE.md`.** (a) Route Structure: the dashboard line becomes six tabs, the brief first and the opening tab; add `/api/admin/brief` and `/api/admin/brief/goals`. (b) A new section "Daily Brief (migration 0024 — applied <date>)" before "Dashboard check-ins", in the document's voice: what it is for; each section's rule with its "do not regress" (unknown is never a warning; the visit count's first-word rule; herbal title rule; what a receipt tag needs; notes as written); what is never read; nothing stored but the goals; the request cost, the shared limiter and the day's memory; refresh rules; the goal editor and refreshes; section colours are identity; the fold; Check-ins now loads when first opened; the audit action; what the gate found (G1–G4, with the date); the two copies of the patterns; file map. (c) "Dashboard appointments": the limiter's new home. (d) The audit table gains `brief_view` and 0024 in its heading. (e) Supabase Schema: `brief_goals`. (f) Security Notes: the brief's view is recorded; nothing of it is stored.
- [ ] **Step 2: Full verification.** `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build`, `npm run test:db`. Expected: all pass. Paste the summary lines into the PR.
- [ ] **Step 3: Commit, push, open PR B.** The description says: what staff will see; the gate's answers; that 0024 is already applied; what was verified and what was not (no real Practice Better task or form request has been rendered — only stubs); and the owner's last step: compare one morning's brief against Practice Better (the new patients and their forms, two herbal orders, anyone on a last visit) before relying on it. Do not merge.
