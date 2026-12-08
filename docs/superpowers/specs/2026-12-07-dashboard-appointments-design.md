# Dashboard → Appointments — design

Status: written 2026-12-07 for the owner's approval. Nothing is built.

## Intent

Each day the owner opens every appointment in Practice Better, one by
one, to see what that patient pays. Often the answer is $0 and the click
was wasted. The dashboard gets one list of the day's appointments with
the money and the notes already on it, so "who pays what today" is read
in one look.

## Decided by the owner

- The list shows what the appointment shows: patient name, service, date
  and time, the fee, whether it is paid, the internal notes, insurance.
- For an insurance patient the appointment's fee SHOULD hold the co-pay.
  When it does not, the internal note has it, in a line like
  `Dr. Bob XX | COPAY $10 | Visit 4/5 | Expires 12/10/2026`. So: the fee
  first, the note second.
- Every appointment shows everything asked for, whatever its fee. No row
  is hidden, shortened or dimmed because the fee is $0 or the visit is
  paid.
- The fee and the internal notes are two separate columns.
- Each appointment has its own internal note(s) — usually one, sometimes
  several. Notes are never taken from another appointment. A past day's
  appointments (with their own notes) are looked at only by opening that
  day — for charging a visit after the fact.
- **Second feature — missing insurance.** When the service is an
  insurance service and the patient has no insurance information
  entered, the row is flagged. It depends on nothing but the service.
  The clinic has two insurance services (Practice Better → My Services,
  2026-12-07): "Insurance 🏥 Follow Up Visit" and "Insurance 🟢🏥
  Initial Visit". Worker's Compensation and Personal Injury are not
  insurance services for this.

## Goals

1. A new dashboard tab, "Appointments", listing every appointment of the
   clinic's day in order of time.
2. Per appointment, in columns: time, patient's full name, service (with
   the practitioner), fee, paid / partly paid / unpaid, insurance,
   internal notes.
3. Every row is complete and looks the same whatever the amount: the
   fee is read down one column. That is the minutes saved.
4. An insurance appointment whose patient has no insurance entered says
   so on its row.
5. No extra clicks and no extra accounts: it opens with the dashboard.

## Non-goals

- Changing anything in Practice Better (marking paid, editing a note or a
  fee). The site's key stays read-only for this.
- Invoices, packages and balances from earlier visits. Only what the
  appointment itself carries.
- A dollar total for the day, and an export. (See "Calls made".)
- The rooms board, the kiosk and the TV: none of this appears there.

## Anti-goals

- **A wrong amount shown as fact.** A fee that Practice Better did not
  send is shown as "—", never as "$0"; an amount read out of a note is
  always labelled "from note", with the note in the next column.
- **A wrong insurance flag.** "No insurance on file" is shown only when
  Practice Better was asked and answered that there is none. If it could
  not be asked, the row says "Could not check" — never the flag, and
  never silence that reads as "fine".
- **Money or notes anywhere but the dashboard.** Not in the shared
  schedule copy the rooms board reads, not in a live-update message, not
  in a server log, not in a request address.
- **Using up Practice Better's request allowance** (10,000 a day for
  everything the clinic does; 5 a second).

## What was found

- Practice Better's list of sessions (`GET /consultant/sessions`, the
  call the "Expected" list already makes for the whole day) describes
  each session with, per its published spec: `fee` (Money, in cents),
  `paymentStatus` (`unpaid` | `partial` | `paid` | null),
  `internalNotesHistory` (oldest to newest), `notes` (the latest note by
  the practitioner or the client), `confirmationStatus` (… `cancelled`,
  `noshow`), `clientRecord`, `service`, `consultant`, `sessionDate`.
- A patient's insurance is on their client record, not on the
  appointment: `profile.healthInsuranceProfile.policies` — "the list of
  insurance policies on file for this client record. Null or empty if
  none are set." The list of records sends it only when asked with
  `details=true`. (A session has `insurancePoliciesChecked`, but that is
  "policies already checked for eligibility for the session" — a
  different thing, not used here.)
- **No real reply has ever been looked at for these fields.** The code
  reads only time, service, practitioner and the client's id today. The
  spec does not say whether the LIST of sessions fills in the internal
  notes, nor whether the client record inside a session carries its
  insurance.
- The shared copy of the day (`day_schedule_cache`) deliberately holds no
  names: `{pbClientId, at, practitioner, service}`.
- The dashboard locks after 30 minutes; a route only the dashboard uses
  is a `dashboardRoute`, and a locked dashboard unmounts its panels.
- The audit log's actions are a fixed list in the database (a check
  constraint): a new action needs a migration, applied before the code.

## Approaches

**A. Put the details into the shared copy of the day.** No extra requests
to Practice Better at all. But fees, insurance and free-text notes would
then be stored in our database and loaded by the rooms board's route, and
"paid" could be five minutes old. Rejected: it breaks the rule that the
shared copy holds nothing sensitive, for a saving that is not needed.

**B. The dashboard asks Practice Better itself and keeps nothing
(chosen).** The Appointments tab has its own route. It asks Practice
Better for the day, joins names from our patients table, and answers.
The details exist only in that reply and on the open page. Cost: two
requests to Practice Better per load (a token, a page of sessions), plus
the insurance look-ups below — a few hundred a day at the very most with
the tab left open all day.

**C. Read invoices as well, for the true balance.** Closest to "what the
patient owes", but one more request per patient per load, a second set
of data to match to appointments, and the owner's own source for
insurance patients is the note, not the invoice. Rejected for now.

Chosen by Claude on the owner's behalf (the owner asked for the outcome
and left the how): **B**.

## The design

### What the owner sees

A fifth tab, second in the row: Check-ins · **Appointments** · Patients ·
Setup · Log. `?tab=appointments` opens it directly.

```
‹  Mon, Dec 7 · Today  ›                                Updated 2:14 pm  [Refresh]
14 appointments · 1 without insurance on file · 2 cancelled are not shown

TIME     PATIENT      SERVICE                      FEE              PAID      INSURANCE                INTERNAL NOTES
9:00 am  Ann Licater  Insurance 🏥 Follow Up Visit  $10              ● Unpaid  On file · Aetna          Dr. Bob XX | COPAY $10 | Visit 4/5 | Expires 12/10/2026
                      Dr. Jay Ryu
9:30 am  Sam Ortiz    Regular 🚪 Follow Up Visit    $100             ✓ Paid
                      Dr. Jay Ryu
10:00 am Kim Park     Insurance 🟢🏥 Initial Visit   $10 (from note)  ● Unpaid  ⚠ No insurance on file   Dr. Bob XX | COPAY $10 | Visit 1/5 | Expires 1/15/2027
                      Dr. Jay Ryu                                                                       Called 12/5, will bring card
10:30 am Lee Tran     Fire Cupping 🔥               $0               —
                      Dr. Jay Ryu
```

- **Every row shows all of it, the same way**, whatever the amount and
  whether or not it is paid. The page does not sort, group, hide or dim
  rows by what is owed; the Fee and Paid columns say it.
- **Service** is the name as Practice Better holds it (emoji and all),
  with the practitioner under it. A booking note (by the practitioner or
  the client), if there is one, is a small line under that, labelled
  "Booking note".
- **Fee** is one amount per row — the owner's order: the appointment's
  fee from Practice Better when it is more than $0; when the fee is $0
  or was not sent, the co-pay found in this appointment's internal
  notes, marked "(from note)"; otherwise the fee as sent ("$0"), or "—"
  when none was sent.
- **Paid** is a pill, like every status on the dashboard: Paid / Partly
  paid / Unpaid, each with its own shape as well as colour. Practice
  Better turned out to send "paid" or nothing at all (checked
  2026-12-07), and the owner asked for a yes-or-no: an appointment with
  no payment status reads **Not paid**.
- **Insurance** — see "Missing insurance" below. Empty for a service
  that is not an insurance service.
- **Internal notes** is its own column: every internal note of THIS
  appointment in full, newest first, one under the other (usually there
  is one). Never a note from another appointment.
- A **no-show** appointment carries a "No-show" tag. **Cancelled**
  appointments are left out and counted in the summary line.
- A **group session** (no single patient) is one row: "Group session"
  where the name would be, fee and paid "—".
- A patient with two appointments has two rows.
- ‹ › step one clinic day at a time; "Today" returns.

### Missing insurance

- **An insurance service** is one whose name begins with the word
  "Insurance", capitals aside (`isInsuranceService`, pure, tested with
  the clinic's two names and with the Worker's Compensation and Personal
  Injury names, which must answer no). One named rule in one place: a
  third insurance service named the same way is picked up by itself.
- **Insurance on file** = the patient's record in Practice Better has at
  least one insurance policy.
- The Insurance column, for an insurance service only:
  - on file → "On file" and the payer's name when the policy has one;
  - none → the flag "No insurance on file" — a warning pill with its own
    shape, not colour alone — and the summary line counts these;
  - Practice Better could not be asked about that patient → "Could not
    check".
- The flag is about the patient's record as it is NOW, also when a past
  day is open.
- Nothing more of the policy is shown (no member or group id, no
  co-payment or deductible): the column answers one question.

### The co-pay in a note

Pure and tested (`copayFromNote`): the first amount that follows the word
"copay" / "co-pay" / "co pay", any capitals, with or without `$`, `:` or
a space — `COPAY $10`, `Copay: 10.50`, `co-pay $0`. It is only looked
for when the appointment's fee is $0 or missing, in that appointment's
own internal notes, newest first; the newest note that has one wins.
`COPAY $0` is a co-pay of $0, which is different from no co-pay found.
Nothing else in a note is interpreted ("Visit 4/5", "Expires …" are
shown, not read).

### Where the data comes from

- New route `GET /api/admin/appointments?day=YYYY-MM-DD` (a
  `dashboardRoute`; no-store; the day is not patient information, so it
  may travel in the address). Without `day` = the clinic's today.
- It asks Practice Better for that clinic day (the existing whole-day
  call, made to take a day), reads each session defensively with a new
  pure parser (`src/lib/appointments.ts`, tested) and joins names:
  our patients table by `pb_client_id` first, the name in Practice
  Better's reply second, "Name not available" last.
- A session with a missing or odd field loses that field, not the row;
  a session with no start time is dropped. Nothing is fatal.
- The parser copies only the fields named in this document. Practice
  Better's session also carries `sessionNotes` — the clinical chart
  note — which must never be read, forwarded or shown.
- **Insurance on file** is read from the patient's record in Practice
  Better, and only for appointments with an insurance service:
  - if the client record inside each session already carries its
    insurance (the first step finds out), that is used and costs
    nothing;
  - otherwise the route asks Practice Better for those patients' records
    — one request per patient with an insurance appointment that day, a
    few at a time (5 a second is Practice Better's limit), all on ONE
    sign-in to Practice Better per load, not one each. A "yes" is
    remembered in the server's memory for the rest of the day (the
    patient's Practice Better id and the insurer's name — what the row
    shows — and nothing else), so each patient is asked about once; a "no" is asked again on every load, which is what
    makes the flag go away on the next refresh after the insurance is
    entered. The memory is a saving only: when it is empty (a restart)
    the patients are simply asked again.
  - a look-up that fails marks only that row "Could not check".
- Nothing is written to the database except the audit row. The shared
  schedule copy and the rooms board are not touched.
- Money arrives in cents and is shown in dollars ("$10", "$10.50").

### Keeping it current

- Loads when the tab is first opened; again by itself every 5 minutes
  while the tab is the one showing and the browser tab is visible; and on
  "Refresh", which rests for 30 seconds after any load.
- A refresh never blanks the list ("Loading…" is only for a new day).
- If Practice Better cannot be reached: the list already on screen stays,
  under a banner "Practice Better could not be reached. This list is from
  2:14 pm." With no list yet: the error and "Try again".
- The page's own refreshes are not "activity" for the dashboard lock
  (already the lock's rule); when the dashboard locks, the list leaves
  the page with the other panels.

### The audit log

- New action `appointments_view`, "Viewed appointments" on the Log page;
  detail = the day; patients = those matched in our table.
- Written at most once per 15 minutes for the same person and day
  (`recordStaffActionOnce`, as for the check-in history) — the server
  decides, not the page.
- Migration `0023`: the action joins the table's check constraint. Until
  it is applied the view still works and the row is not written (the
  log's fail-open rule). Apply it before merging the code.

### First step: look at one real reply

Before the page is built, a small script (run by the owner the way
`scripts/setup-pb-webhook.js` is run: secrets read from Secret Manager on
the command, never pasted or printed) asks Practice Better for one day
and prints, for the fields above, only **whether each is present and of
what type, counted over the day's sessions — never a value.** It also
fetches one single appointment and one client record, to tell "the list
leaves this field out" from "nobody had one that day". Beyond presence it
prints counts of kinds, still never a value:

- fee: absent / 0 / above 0 — each split by "an internal note has a
  co-pay" and "the service is an insurance service". This says how often
  the fee is filled in for insurance patients.
- internal notes per session: none / one / several.
- insurance: whether the client record INSIDE a session carries
  `healthInsuranceProfile`; whether a client record fetched by itself
  does; and, for patients with an insurance service that day, how many
  have no policy / one / several.

What follows from it:

- If the list of sessions carries the fee, payment status and internal
  notes: build as designed.
- If the internal notes are only in the single-appointment reply: **stop
  and come back to the owner.** That is one request per appointment per
  load and changes the design.
- If a client record fetched by itself does not carry the insurance
  either: stop and come back — the flag then has no source as designed.
- The owner then compares three or four real appointments on the finished
  page against Practice Better before relying on it.

## Calls made (Claude's, for the owner to check)

- Approach B, and nothing stored in the database.
- "Insurance service" = the service's name begins with "Insurance".
- "Insurance entered" = at least one policy on the patient's record in
  Practice Better. A policy that exists but is half filled in counts as
  entered.
- A row whose insurance could not be checked says so, instead of showing
  the flag or nothing.
- The Insurance column shows "On file" and the payer's name, nothing
  more of the policy.
- All of an appointment's internal notes are shown, newest first; the
  co-pay comes from the newest one that has it.
- The booking note sits under the service, not in the internal notes
  column.
- Migration 0023 goes in its own change, merged and applied first.
- No dollar total for the day: part of it would come from free text and
  it would look more certain than it is.
- Cancelled appointments are counted, not listed.
- Any day can be opened, one day at a time; no range, no export.
- The tab sits second, after Check-ins.
- Views are logged like check-in history views.

## Left to the builder

- Names and layout of the new files beyond those named here; the panel
  follows the staff look (pieces in `src/app/admin/ui/`, `ui-*` colours
  only, pills for statuses) and the Check-ins panel's habits.
- The pill shapes for the three payment statuses and the insurance flag
  (never colour alone); how the table behaves on a narrow window.
- How many insurance look-ups run at once, and how the server's memory
  of "yes" answers is bounded and emptied.
- Whether the tab stays mounted when another tab shows (it should not
  refresh while hidden either way).
- How a day is validated and how far it may be from today.
- The tests: the parser against odd and missing fields, `copayFromNote`
  (the owner's example among the cases), the Fee column's rule (fee,
  then note), `isInsuranceService`, the three insurance answers (on
  file, none, could not check), the route (locked, no-store, logged
  once), and the lists in `staff-route.test.ts`.
- CLAUDE.md gets a section for this feature when it is built.
