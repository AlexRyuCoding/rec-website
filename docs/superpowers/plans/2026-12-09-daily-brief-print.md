# Daily Brief — printed page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Print button on the dashboard's Daily Brief that prints the brief as a newspaper-style page, in colour, with each section kept together on one page — readable by staff and doctors who are not at home on a screen.

**Architecture:** A print-only component in the brief's tab, styled by a plain CSS file and shown by a print stylesheet only while the Daily Brief is the tab on show; the button calls the browser's own print. It prints what is on screen (no request to Practice Better, no file). A print is written to the staff audit log when the browser is about to print; the new audit action needs migration 0025, which ships as its own pull request and is applied before the feature's.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, plain CSS for the paper, vitest, supabase-js, Playwright (Chromium `page.pdf`) for the walk.

**Spec:** `docs/superpowers/specs/2026-12-07-daily-brief-design.md` — the section "Addendum, 2026-12-09 — a printed brief" (and the rest of the design for the brief itself). The approved look: `docs/superpowers/specs/2026-12-08-daily-brief-print-mockup.html` — open it, read its CSS, print it to PDF; the paper's sizes, colours, order and wording are copied from it.

## Global Constraints

- Read `CLAUDE.md`'s sections "Daily Brief", "Staff look (dashboard and rooms board)", "Dashboard lock (30 minutes)" and "Staff audit log" before any task.
- The paper prints what is on the screen at that moment and nothing else: no request to Practice Better, no file, nothing stored. Every label, pill word and summary comes from `src/app/admin/dashboard/brief-look.ts` — the paper does not word anything a second time.
- Unknown is said as unknown on paper too: a part that could not be loaded says so; "could not check" is plain words, never a warning.
- The paper is always light: its colours are the screen's section colours in their LIGHT values, written literally in `brief-print.css`, whatever theme the dashboard is in. Every status carries its words and a mark, so a black-and-white print loses nothing.
- Each section — and the top block (masthead, goals, numbers) — is `break-inside: avoid`. Inside a section the list is split into two halves by the page itself (`twoHalves`), never by CSS columns. No person and no order is ever split across pages.
- Printing any OTHER dashboard tab is unchanged: the paper, the page size (`@page`) and the audit row exist only while the Daily Brief is the tab on show and a brief is on screen.
- A print writes one `staff_audit_log` row, every time (`recordStaffAction`, not the once-per-15-minutes one): action `brief_print`, label "Printed the daily brief", detail = the day, patients = those named on the page. It fails open: the paper prints whether or not the row could be written. Names, notes and task text go into no log line, address or audit detail.
- Every new route under `/api/admin` is a `dashboardRoute` (`staff-route.test.ts` passes with no change to its lists).
- The look guard still passes: components use `ui-*` classes for anything shown on SCREEN; the paper's own classes (`bp-…`) live in `brief-print.css` and are not Tailwind classes.
- `npx tsc --noEmit` is clean before every commit; `npm run test:ops` runs under Node 24 (`source ~/.nvm/nvm.sh && nvm use 24`).
- Migrations are applied by the owner (`rac-migrate`), never by this plan. Merging is the owner's, after hours.
- Stage files by name; never `git add -A` (two untracked hosting documents stay uncommitted). Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Review Focus

1. **The dashboard is in its dark look when Print is pressed:** the paper is white with dark text and the light section colours — nothing light-on-light, nothing dark. → Task 3 (walk).
2. **Printing another tab (Check-ins, Appointments) with the browser's Print command:** no newspaper page, no `brief_print` row, the browser's default page size and margins. → Task 3 (walk), Task 2 (no route call).
3. **A long day — 12 herbal orders, 8 new patients:** sections run to more pages; no person or order is cut in two; a section that fits a page is never split. → Task 3 (`twoHalves` tests, walk).
4. **A part that is missing or old:** `today: null` prints "could not be loaded" in those sections and "—" in the four numbers; a kept part prints the time it is from; Print is disabled until a brief is on screen. → Task 3.
5. **A 2,000-character task note and a 300-character unbroken string on paper:** wrapped inside their column, nothing clipped or running off the sheet. → Task 3 (walk).

---

## File structure

| File | Responsibility |
| --- | --- |
| `supabase/migrations/0025_audit_brief_print.sql` | `brief_print` joins the audit table's check |
| `supabase/tests/staff_audit_log.sql` | Holds it |
| `src/lib/audit-log.ts` | The action and its label |
| `src/app/api/admin/brief/print/route.ts` | POST: write the audit row for a print |
| `src/app/admin/dashboard/brief-look.ts` | `twoHalves`, `asOfLine` (pure, tested) |
| `src/app/admin/dashboard/brief-print.css` | The paper: every rule of the printed page |
| `src/app/admin/dashboard/BriefPrint.tsx` | The print-only sheet, built from what is on screen |
| `src/app/admin/dashboard/BriefPanel.tsx`, `BriefGoals.tsx`, `page.tsx` | The Print button; goals handed to the sheet; what is hidden on paper |

---

# Part 1 — its own pull request (branch `brief-print-migration`, cut from `main`)

### Task 1: Migration 0025 — the audit action for a print

**Files:**
- Create: `supabase/migrations/0025_audit_brief_print.sql`
- Modify: `supabase/tests/staff_audit_log.sql`

**Interfaces:**
- Produces: `staff_audit_log_action_check` accepts `'brief_print'` as well as 0024's fourteen actions. No table, column or function: it needs no grants.

- [ ] **Step 1: Write the failing database test.** In `staff_audit_log.sql`: the block that runs the latest constraint a second time with rows of every action present now runs 0025 (re-running 0024 would drop `brief_print`; say so in its comment, as the block does for 0023 / 0024), and one `brief_print` row with detail `'2026-12-09'` is inserted, counted and deleted, as the `brief_view` block does.
- [ ] **Step 2: Run `npm run test:db`.** Expected: FAIL (23514 on `brief_print`).
- [ ] **Step 3: Write the migration**, in the voice and shape of `0023_audit_appointments_view.sql`: header (what it adds; "Apply AFTER 0024"; safe to re-run; no grants needed; until it is applied the print still works and only its audit row is refused, 23514, logged as "audit log write failed"), then drop-and-add the constraint listing all fifteen actions.
- [ ] **Step 4: Run `npm run test:db` and `npm run test:ops`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(brief): migration 0025 — a print of the daily brief is a known audit action`.

---

# Part 2 — on the feature branch `daily-brief-tab` (pull request #97)

### Task 2: The print's audit row — action, label and route

**Files:**
- Create: `src/app/api/admin/brief/print/route.ts`, `src/lib/brief-print-route.test.ts`
- Modify: `src/lib/audit-log.ts`, `src/lib/audit-log.test.ts`

**Interfaces:**
- Consumes: `dashboardRoute`; `recordStaffAction(supabase, { staffEmail, action, patientIds, detail })`; `clinicDayBounds`; `stepDay` (`src/lib/appointments.ts`).
- Produces: `StaffAction` gains `"brief_print"` (right after `"brief_view"`, comment `// (migration 0025)`), label `"Printed the daily brief"`. `POST /api/admin/brief/print` with JSON `{ day: string, patientIds: string[] }` → 200 `{ ok: true }`; 400 `{ error: "Bad request" }` when the body is not a JSON object, `day` is not the clinic's today or yesterday (`YYYY-MM-DD`; a brief left open past midnight is yesterday's), or `patientIds` is not an array of at most 300 UUID strings; 401 / 423 from the wrapper. The row: action `brief_print`, detail = `day`, `patient_ids` = the ids, lower-cased and de-duplicated. Written every time. The reply is 200 also when the row could not be written (the log fails open). No GET.

- [ ] **Step 1: Write the failing tests** (mocked like `brief-route.test.ts`): the label and `isStaffAction("brief_print")`; a print writes one row with the day and the ids (given twice and in capitals → stored once, lower-case); two prints write two rows; the three kinds of bad body → 400 and no row; 301 ids → 400; yesterday accepted, two days ago refused; locked → 423 and no row; the insert refused → still 200; nothing but a fixed line reaches the logs.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Header comment on the route: what a print is (the open page on paper — names, notes, balances outside the dashboard's lock), that every print is logged, that the patients come from the page (the authoritative record of who was SHOWN is the `brief_view` row the server wrote), and that nothing else is stored.
- [ ] **Step 4: Run `npx vitest run src/lib/brief-print-route.test.ts src/lib/audit-log.test.ts src/lib/staff-route.test.ts src/lib/audit-route.test.ts`, `npx tsc --noEmit`.** Expected: PASS.
- [ ] **Step 5: Commit** — `feat(brief): a print is written to the audit log`.

### Task 3: The paper

**Files:**
- Create: `src/app/admin/dashboard/brief-print.css`, `src/app/admin/dashboard/BriefPrint.tsx`
- Modify: `src/app/admin/dashboard/brief-look.ts`, `brief-look.test.ts`, `BriefPanel.tsx`, `BriefGoals.tsx`, `page.tsx`

**Interfaces:**
- Consumes: `ShownBrief`, `glanceTiles`, `formsLook`, `visitLook`, `dueLook`, `orderTags`, the three summaries, `SECTION_LOOK`, `clinicTime` (`brief-look.ts`); `Goal`; the route of Task 2.
- Produces:

```ts
// brief-look.ts (pure)
// The list in two halves, in order: the split that makes the TALLER half as small as possible; a tie goes to the left.
// [] → [[], []]; one item → [[item], []].
// (Changed in the task's fix round: the first rule, "the shortest run from the start that weighs at least half", always made the left half the taller and pushed the mockup's own day onto a third page.)
export function twoHalves<T>(items: T[], weight: (item: T) => number): [T[], T[]];
// A list too long for one page, as consecutive groups that each fit one: a group closes before the item that would take it over `budget`
// (a single item heavier than the budget is a group by itself). A list within the budget is one group. Order always kept.
export const PRINT_GROUP_BUDGET = 48;   // weight units ≈ printed lines, both halves together
export function pageGroups<T>(items: T[], weight: (item: T) => number, budget?: number): T[][];
// "As of 7:42 am" — the time the figures on the paper are from, in clinic time.
export function asOfLine(fetchedAt: string): string;

// BriefPrint.tsx — rendered by BriefPanel only while the brief's tab is on show and a brief is on screen.
export default function BriefPrint(props: { shown: ShownBrief; goals: Goal[] | null }): JSX.Element;

// BriefGoals.tsx — tells the panel what goals are on screen (for the paper).
onGoals?: (goals: Goal[] | null) => void;
```

- Pinned behaviour:
  - **On screen the sheet does not exist** (`.bp-sheet { display: none }`); the Print `Button` (lucide `Printer`, label "Print") sits beside Refresh and is disabled until a brief is on screen. It calls `window.print()`.
  - **While the brief's tab is on show and a brief is on screen**, `<html>` carries `data-print="brief"` (set and removed by an effect in `BriefPanel`), and `BriefPrint` is mounted. Under `@media print`, `html[data-print="brief"]` hides everything marked `data-print-hide` (the dashboard's header, the corner kiosk link, the brief's on-screen content, the lock's notice) and the photo backdrop, sets the page white, and shows `.bp-sheet`. Without the attribute, printing is exactly as it was.
  - **The `@page` rule** (US Letter portrait, margins `0.5in 0.55in 0.7in`, the foot line "This page names patients. Keep it at the front desk and shred it at the end of the day." bottom-left and "Page N of M" bottom-right) is rendered by `BriefPrint` in a `<style>` element, so it exists only while the sheet is mounted.
  - **The sheet**, top to bottom, as the mockup: the over-line (clinic name from `SITE` in `src/lib/site.ts` if it holds one, else "Ryu Acupuncture Clinic"; "For staff only · shred at the end of the day"; `asOfLine`), "The Daily Brief", the date band (`reply.day` as "Monday, December 7, 2026"); the three goals (`Goal · this month` …; "No goal written." when empty; the block left out when `goals` is null); the five numbers from `glanceTiles` (value, name, lines — the link line printed as words); then New patients today, Approved visits running out, Herbal orders — each a section with its emoji, title, summary, and its list in `twoHalves` (weight: a person = 3 + the number of missing forms or note lines; an order = 3 + the note's lines).
  - A person: time, name, `service · practitioner`, the pill words (`formsLook` / `visitLook` per flag), then the missing forms or the internal notes. An order: a tick box, the name, `dueLook` (main and sub), `orderTags`, and the task note OPEN and in full ("No note on this task." when empty).
  - Warning pills (`open` + `alert` looks) print their words in capitals with "⚠"; `waiting` looks with "●"; `finished` looks with "✓"; no look → plain words.
  - A part that is null: its sections print "Could not be loaded. See the dashboard."; a kept part prints "From 7:42 am." under its summary; an empty part prints its empty line from the screen.
  - **The audit row:** a `beforeprint` listener, alive only while `data-print="brief"` is set, POSTs `{ day, patientIds }` (every non-null `patientId` on the page, de-duplicated) to `/api/admin/brief/print` with `keepalive: true`; it does not wait for the reply and never blocks or cancels the print; a second `beforeprint` within 2 seconds writes nothing more.
  - Notes wrap inside their column (`overflow-wrap: anywhere`).

- [ ] **Step 1: Write the failing tests** (`brief-look.test.ts`): `twoHalves` — `[]`, one item, equal weights of 4 → 2 + 2, of 5 → 3 + 2, weights `[10, 1, 1]` → `[[10], [1, 1]]`, `[1, 1, 10]` → `[[1, 1], [10]]`, `[8, 8, 8, 8, 7]` → 2 + 3, order always kept; `pageGroups` — within the budget → one group; 12 items of weight 8 with budget 48 → two groups of 6; an item of weight 60 alone → its own group; `[]` → `[]`; `asOfLine("2026-12-07T15:42:00Z")` → `"As of 7:42 am"`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** the two helpers, `brief-print.css` (from the mockup's CSS, classes prefixed `bp-`, fonts `var(--font-serif)` / `var(--font-sans)`, a header comment saying why its colours are literal), `BriefPrint.tsx`, and the changes to `BriefPanel.tsx`, `BriefGoals.tsx` and `page.tsx` (`data-print-hide`).
- [ ] **Step 4: Run `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`.** Expected: PASS, the look guard included.
- [ ] **Step 5: Walk it** (the earlier walks' scripts are in the scratchpad `…/brief-walk-2/`; a simulated server, made-up patients; Chromium for `page.pdf`). With `page.emulateMedia({ media: "print" })` and `page.pdf({ preferCSSPageSize: true, printBackground: true })`, turning each PDF page into a picture (`sips -s format png`) and LOOKING at it:
  - a full day → 2 pages; each section whole; compare with the mockup's PDF;
  - **(Review Focus 1)** the same with the dashboard in its dark look → identical paper;
  - **(Review Focus 3)** 12 herbal orders and 8 new patients → more pages, no person or order cut, the top block whole;
  - **(Review Focus 4)** `today: null`; a kept part; an empty day; goals that failed to load;
  - **(Review Focus 5)** the 2,000-character note and the 300-character string;
  - **(Review Focus 2)** with Check-ins as the tab on show: `<html>` has no `data-print`, the printed page has no `.bp-sheet`, and dispatching `beforeprint` calls no route;
  - dispatching `beforeprint` on the brief → exactly one POST with the day and the ids; twice within 2 s → still one; the Print button is disabled before the first reply;
  - on SCREEN nothing changed: no sideways scroll, the sheet takes no space, the earlier walk's checks still pass.
- [ ] **Step 6: Commit** — `feat(dashboard): the Daily Brief prints as a newspaper page`.

### Task 4: Write it down

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1:** In the "Daily Brief" section add a bullet group "On paper" in the section's voice: what it is for and for whom (the owner's words); it prints what is on screen, asks Practice Better nothing, makes no file; always light, statuses as words + marks (why); sections never split, and how (`twoHalves`, not CSS columns — do not regress); exists only while the brief is the tab on show (`data-print="brief"`, the `@page` rule in the component) so other tabs print as before; the audit row (`brief_print`, every time, from `beforeprint`, fails open, ids from the page); the foot line; what was not seen (a real printer, Safari / iPad). Add the route to Route Structure, `brief_print` (0025) to the audit table and its heading, a line to Security Notes, and bring the "migrations applied" sentence up to date truthfully: 0025 is written and must be applied before this code is merged — say "applied" only if the owner has confirmed it.
- [ ] **Step 2: Run `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npm run test:db`, `npm run test:ops`.** Expected: PASS.
- [ ] **Step 3: Commit** — `docs(brief): CLAUDE.md — the brief on paper`.
