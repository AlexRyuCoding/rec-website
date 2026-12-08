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
- For insurance patients the amount to collect is written in the internal
  note, in a line like
  `Dr. Bob XX | COPAY $10 | Visit 4/5 | Expires 12/10/2026`. If the
  appointment's fee is not filled in, the amount comes from that note.
- No rule about which services show insurance: show what the appointment
  carries.
- (2026-12-07) For an insurance patient the appointment's fee SHOULD hold
  the co-pay. When it does not, the internal note has it. So: the fee
  first, the note second.
- Each appointment has its own internal note(s). Notes are never taken
  from another appointment. A past day's appointments (with their own
  notes) are looked at only by opening that day — for charging a visit
  after the fact.

## Goals

1. A new dashboard tab, "Appointments", listing every appointment of the
   clinic's day in order of time.
2. Per appointment: time, patient's full name, service, practitioner,
   fee, co-pay found in the internal note, paid / partly paid / unpaid,
   insurance, the internal notes and the booking note.
3. Appointments with something to collect stand out; appointments with
   nothing to collect are visibly quiet. That is the minutes saved.
4. No extra clicks and no extra accounts: it opens with the dashboard.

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
  always labelled "from note", with the note itself beside it.
- **Money or notes anywhere but the dashboard.** Not in the shared
  schedule copy the rooms board reads, not in a live-update message, not
  in a server log, not in a request address.
- **Using up Practice Better's request allowance** (10,000 a day for
  everything the clinic does).

## What was found

- Practice Better's list of sessions (`GET /consultant/sessions`, the
  call the "Expected" list already makes for the whole day) describes
  each session with, per its published spec: `fee` (Money, in cents),
  `paymentStatus` (`unpaid` | `partial` | `paid` | null),
  `internalNotesHistory` (oldest to newest), `notes` / `notesHistory`
  (notes by the practitioner or the client), `insurancePoliciesChecked`
  (payer, co-payment, deductible, member and group ids),
  `confirmationStatus` (… `cancelled`, `noshow`), `clientRecord`,
  `service`, `consultant`, `sessionDate`, `endDate`.
- **No real reply has ever been looked at for these fields.** The code
  reads only time, service, practitioner and the client's id today. The
  spec does not say whether the LIST reply fills in the internal notes
  and the insurance, or only the single-appointment reply does.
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
requests to Practice Better per load (a token, a page of sessions) —
about 200 a day at the very most with the tab left open all day.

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
‹  Mon, Dec 7 · Today  ›                      Updated 2:14 pm  [Refresh]
14 appointments · 6 to collect · 2 cancelled are not shown

TIME      PATIENT        SERVICE · PRACTITIONER      FEE               PAID
9:00 am   Ann Licater    Acupuncture · Dr. Bob Ryu   $10               ● Unpaid
          Aetna · co-pay $10 · deductible $500
          Dr. Bob XX | COPAY $10 | Visit 4/5 | Expires 12/10/2026
9:30 am   Sam Ortiz      Initial visit · Dr. Bob Ryu $120              ✓ Paid
10:00 am  Kim Park       Acupuncture · Dr. Bob Ryu   $10 (from note)   ● Unpaid
          Dr. Bob XX | COPAY $10 | Visit 2/5 | Expires 1/15/2027
10:30 am  Lee Tran       Follow-up · Dr. Bob Ryu     $0                —
```

- **Fee** is one amount per row — the owner's order: the appointment's
  fee from Practice Better when it is more than $0; when the fee is $0
  or was not sent, the co-pay found in this appointment's internal note,
  marked "(from note)"; otherwise the fee as sent ("$0"), or "—" when
  none was sent. The note is on the row either way.
- **To collect** (the row stands out, and is counted in the summary): the
  appointment is unpaid or partly paid — or has no payment status — AND
  that amount is more than $0.
- **Nothing to collect** (the row is quiet): paid; or the amount is $0.
- **Unknown**: no fee was sent and the note has no co-pay. Shown as "—",
  neither standing out nor quiet.
- The co-payment on an insurance policy is shown on the insurance line
  but decides nothing: the note is where the clinic writes what to
  collect.
- **Paid** is a pill, like every status on the dashboard: Paid / Partly
  paid / Unpaid, each with its own shape as well as colour; "—" when
  Practice Better recorded none.
- **Insurance**: for each policy on the appointment, the payer's name,
  co-payment and deductible. The line is absent when there is none.
- **Notes**: this appointment's newest internal note in full; if the
  same appointment has more than one, the others behind "Earlier notes
  (2)". Never a note from another appointment. The booking note (by the practitioner or the
  client), if there is one, on its own line, labelled "Booking note".
- A **no-show** appointment carries a "No-show" tag. **Cancelled**
  appointments are left out and counted in the summary line.
- A **group session** (no single patient) is one row: "Group session"
  where the name would be, fee and paid "—".
- A patient with two appointments has two rows.
- ‹ › step one clinic day at a time; "Today" returns. Other days cost the
  same as today.

### The co-pay in a note

Pure and tested (`copayFromNote`): the first amount that follows the word
"copay" / "co-pay" / "co pay", any capitals, with or without `$`, `:` or
a space — `COPAY $10`, `Copay: 10.50`, `co-pay $0`. It is only looked
for when the appointment's fee is $0 or missing, and only in that
appointment's NEWEST internal note — the one shown open on the row. Earlier
entries are never searched: it is not known whether Practice Better's
history is separate notes or the earlier wordings of one note, and an
amount from a wording that was since replaced must not come back. (The
cost: if a newer, unrelated note sits on top, the co-pay shows "—" and
the owner opens "Earlier notes" on the row.) `COPAY $0` is a co-pay of
$0 (nothing to collect), which is different from no co-pay found.
Nothing else in the note is interpreted ("Visit 4/5", "Expires …" are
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
fetches one single appointment, to tell "the list leaves this field out"
from "nobody had one that day". Beyond presence it prints counts of
kinds, still never a value:

- fee: absent / 0 / above 0 — each split by "the newest internal note
  has a co-pay" and "has an insurance policy". This says what the fee
  holds for an insurance patient.
- internal notes per session: none / one / several.
- the policy's co-payment and deductible: whole number or with decimals,
  and under or over 500. (Practice Better's spec gives the fee in cents
  but these two as plain numbers with no unit; a $10–$50 co-pay is under
  500 in dollars and over it in cents.) **If the unit cannot be told,
  the insurance line shows the payer's name only** — never an amount
  that may be a hundred times off.

What follows from it:

- If the list reply carries the fee, payment status and internal notes:
  build as designed.
- If the internal notes or the insurance are only in the
  single-appointment reply: **stop and come back to the owner.** That is
  one request per appointment per load, and changes the design (it would
  need a short-lived copy after all).
- The owner then compares three or four real appointments on the finished
  page against Practice Better before relying on it.

## Calls made (Claude's, for the owner to check)

- Approach B, and nothing stored.
- One Fee column: the fee, or the note's co-pay marked "(from note)" when
  the fee is $0 or missing (the owner's order, 2026-12-07). The first
  step still counts how often the fee is filled in for insurance
  patients, so a surprise shows before the page is relied on.
- Within one appointment, the co-pay is read from its newest internal
  note only.
- The insurance policy's own co-payment is shown but decides nothing.
- Migration 0023 goes in its own change, merged and applied first.
- Insurance shows payer, co-payment and deductible; member and group ids
  are left off — they are not needed to see what a patient pays.
- No dollar total for the day: part of it would come from free text and
  it would look more certain than it is. The count "6 to collect" is
  shown instead.
- Cancelled appointments are counted, not listed.
- Any day can be opened, one day at a time; no range, no export.
- The tab sits second, after Check-ins.
- Views are logged like check-in history views.

## Left to the builder

- Names and layout of the new files beyond those named here; the panel
  follows the staff look (pieces in `src/app/admin/ui/`, `ui-*` colours
  only, pills for statuses) and the Check-ins panel's habits.
- The exact look of "stands out" and "quiet" within the staff look, and
  the pill shapes for the three payment statuses (never colour alone).
- Whether the tab stays mounted when another tab shows (it should not
  refresh while hidden either way).
- How a day is validated and how far it may be from today.
- The tests: the parser against odd and missing fields, `copayFromNote`
  (the owner's example among the cases), the to-collect rule, the route
  (locked, no-store, logged once), and the lists in
  `staff-route.test.ts`.
- CLAUDE.md gets a section for this feature when it is built.
