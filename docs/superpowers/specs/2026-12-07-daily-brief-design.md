# Dashboard → Daily Brief — design

Status: written 2026-12-07 for the owner's approval. Nothing is built.
The look was approved from the mockup beside this file
(`2026-12-07-daily-brief-mockup.html`; every patient, note and number in
it is made up). Where this text and the mockup disagree about a look,
the mockup wins; about a rule, this text wins.

## Intent

Doctors and staff start the day by reading one page that tells them what
the day holds, so nobody is surprised at the desk or in a room: who is
new and whether their forms are in, whose approved visits are running
out, which herbal medicine orders are open, and what the team is aiming
at this month, this week and today. It replaces opening appointments and
the task list in Practice Better one by one.

The owner's bar for it: elegant, and "extremely readable … without any
confusion. Everything about it should be obvious. Fast loading of info"

## Decided by the owner

- A new dashboard tab named **Daily Brief**.
- **Goals** are words the team writes, one for the month, one for the
  week, one for today. Not numbers the page counts. Sales quotas are
  left out. The word "Goal" is on that section.
- **New patient** = an appointment today whose service has "Initial
  Visit" in its name.
- New patients show whether their forms are filled in.
- **Herbal orders** are Practice Better tasks titled `🌿🍵Herbal Med
<patient>`, linked to the patient. The task's notes are written like
  this, and are the most accurate record of where an order stands (the
  supplement / invoice side is often charged only at the end):

  ```
  Date Ordered: TUE 12/01/26
  Full Med - Powder
  Paid: $100 on TUE 12/01/26
  Balance: $100
  Due: MON 12/07/26
  ```

  (The shape is the clinic's; the values here are made up.)

  Staff tick the task when the order is finished. The patient is also
  sent a form, "Herbal Medicine Receipt", to acknowledge receiving the
  herbs. Whether an order is done is otherwise for staff to talk about;
  the page does not decide it.

- **Last approved visits** are read from the day's internal notes. Both
  insurance and worker's compensation notes carry the count as
  `Visit 6/12` (e.g. `Dr. X | WC One Call $0 | Visit 6/12`,
  `COPAY $10, Visit 4/5`).
- The sections, in this order: Goals, Today at a glance, New patients,
  Approved visits running out, Herbal orders. "Today at a glance" and a
  count of insurance patients with no insurance on file were proposed
  and accepted.
- It is obvious what each section is: each has a heading.
- A herbal order's details (its task note) are collapsible.
- A splash of colour and emoji, used with taste.
- Smooth motion on the collapsible details "and anywhere else where
  appropriate".

## Goals

1. One page that answers "what does today look like?" in the time it
   takes to read five numbers, with the detail under them.
2. Nothing on it needs explaining: every section is named, every number
   has its unit and its breakdown, every list says where it comes from,
   and an empty or failed part says so in words.
3. Nothing is guessed. A count, a date or an amount the page cannot read
   with certainty is not shown as if it could.
4. It costs staff nothing to keep up: it reads what they already write
   in Practice Better. Only the goals are typed here.

## Non-goals

- Sales numbers, quotas, revenue, a dollar total of any kind.
- Changing anything in Practice Better (ticking a task, sending a form).
  The site's key stays read-only.
- Another day than today. The brief has no ‹ › and no date field.
- Exporting. (Printing was a non-goal too until 2026-12-09: see the
  addendum at the end.)
- Authorisation expiry dates ("Expires 12/31/26"). The note is shown in
  full, so staff see it; the page does not interpret it.
- The rooms board, the kiosk and the TV: none of this appears there.
- An automatic "goal history" or clearing goals on a schedule.

## Anti-goals (it has failed if…)

- It flags a patient wrongly — "No forms sent" for someone whose forms
  are in, "Last approved visit" from a date that looked like a count —
  and staff chase a problem that does not exist. Unknown is always said
  as unknown ("Could not check"), never as the warning.
- One part failing blanks the page. The herbal list not loading must not
  hide who is new today.
- It stores fees, notes, names or task text anywhere. Only the three
  goals are stored.
- It reads the clinical chart note (`sessionNotes`), a form's answers,
  or a task's client-facing notes or attachments.
- The colours or emoji make a warning harder to see, or a section is
  told from another by colour alone.

## Constraints

- Staff dashboard only, behind the 30-minute dashboard lock: its routes
  are `dashboardRoute`s; the locked dashboard takes the panel off the
  page.
- A view is written to the staff audit log (new action `brief_view`,
  "Viewed the daily brief"; detail = the day; patients = everyone named
  on the page who is in our table), at most once per 15 minutes for the
  same person and day (`recordStaffActionOnce`). The log fails open.
- Replies are `no-store`. Nothing patient-related goes into an address,
  a log line, an error message or a Realtime broadcast.
- Practice Better allows 5 requests a second and 10,000 a day for
  everything the clinic does. See "What it costs Practice Better".
- The staff look and its tests (`staff-theme.test.ts`,
  `look-guard.ts`): every colour a `ui-*` name, 4.5:1 text, no blurred
  shadow, statuses are pills with a mark as well as a colour.
- Migrations are applied before the code that needs them; a merge to
  `main` deploys to the live site, so merges happen after hours.

## Approaches

**A. One live read, each part on its own (chosen).** One route asks
Practice Better for today's appointments and the open tasks at the same
time, then makes the per-patient look-ups, and answers with every part
marked loaded or failed. The goals are a second, tiny read from our own
database, so they show at once. Nothing but the goals is stored.
Trade-off: the first load of the day waits a few seconds for the
look-ups.

**B. A snapshot made once each morning.** A scheduled job builds the
brief and stores it; the page only reads it. Instant, and almost free
for Practice Better. Rejected: it would store names, notes and money in
the database (the Appointments tab's rule is that these exist only in
the reply), and it goes stale the moment a form is filled in or a task
is ticked — the very things staff do after reading it.

**C. One route per section.** Five requests; a slow part never holds a
fast one. Rejected: New patients, Approved visits and the glance all
need the same appointments, so they would be fetched three times, each
with its own sign-in to Practice Better and its own audit row. A gets
the same resilience inside one request.

The owner left the how to the builder; A is the builder's pick.

## The page

Tab "Daily Brief", first in the tab row, and the tab the dashboard opens
on. An address with no `tab` opens the brief — so do the two plain links
to the dashboard (the rooms board's and the public footer's);
`?tab=checkins` now opens Check-ins; `?tab=patients`, `?tab=setup` and
the way back from Spotify work as before. The brief loads when first
shown and then stays mounted like the other tabs.

Check-ins is no longer the tab on show when the dashboard opens, so it
loads the first time it is opened (as Appointments does) and then stays
mounted: loading it unseen would write a "Viewed check-ins" row for a
list nobody looked at. Patients stays mounted from the start, as today.

The sizes are the mockup's, a step above the rest of the dashboard on
purpose (it is read standing up, by several people): names 17 px, a
goal's words 19 px, a note 15 px, the five numbers 40 px, nothing under
13 px.

Top to bottom is general to specific. Every section is a panel with a
heading: a tinted square holding the section's emoji, the title, a
one-line summary, and a line of the section's colour along the panel's
top edge.

| Section                                 | Emoji | Colour (existing names) |
| --------------------------------------- | ----- | ----------------------- |
| Goals                                   | 🎯    | `st-complete`           |
| Today at a glance                       | 📅    | `st-doctor`             |
| New patients                            | 👋    | `st-called`             |
| Approved visits running out             | ⏳    | `st-waiting`            |
| Herbal orders                           | 🌿    | `st-in-use`             |
| (glance tile) Without insurance on file | 🏥    | `st-next`               |

The colour says which section it is — identity, never status. Warnings
come from the pills alone. Emoji are decoration (`aria-hidden`); the
title carries the meaning.

Wide screens: New patients and Approved visits on the left, Herbal
orders on the right. Under 1100 px everything stacks in the agreed
order; the glance tiles go two across; under 760 px the goals stack.

### 1. The day line

"Monday, December 7" (the clinic's today, from the server), "Updated
7:42 am", and Refresh.

### 2. Goals

One panel, "🎯 Goals — What we are working toward", three columns:
`GOAL · THIS MONTH`, `GOAL · THIS WEEK`, `GOAL · TODAY`. Each shows its
words large, when it was last changed, and an Edit button.

- Edit turns the words into a text box with Cancel and Save, and the
  line "Everyone on the dashboard sees this." Save stores the text
  trimmed; line breaks are kept; at most 500 characters. Saving an empty
  box clears the goal: "No goal written for today." with "Write one".
- A goal stays until someone changes it. Nothing clears by itself. To
  make an old one visible, the "Changed" line adds "· not changed this
  month / this week / today" when the last change was before the
  current month / week (weeks start on Monday) / day, in the clinic's
  timezone.
- Who changed it is stored with it; the page shows only when.
- Two people editing the same goal: the last Save wins.
- If the goals cannot be read, the section says "The goals could not be
  loaded." with Try again; the rest of the page is unaffected. A Save
  that fails keeps the box open with the typed text and says so.

### 3. Today at a glance

Five tiles, each a large number, its name, and its breakdown:

| Tile                        | Number                                         | Under it                                                                                                               |
| --------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Appointments                | today's sessions, cancelled ones left out      | first and last start time; per practitioner ("Dr. Ryu 11 · Dr. Park 7"); "2 cancelled, not counted" / "None cancelled" |
| New patients                | section 4's rows                               | "2 still need forms" / "All forms complete" / "None today"                                                             |
| Approved visits running out | section 5's rows                               | "1 on a last visit · 1 with one visit left" / "None today"                                                           |
| Herbal orders open          | section 6's rows                               | "1 overdue · 1 due today" and "2 owe a balance" / "None open"                                                          |
| Without insurance on file   | today's insurance appointments answered "none" | "See it in Appointments" (opens that tab) / "All on file" / "None today" on a day with no insurance appointment; plus "2 could not be checked" when so                       |

A zero is shown as a grey 0 with its words. A tile whose part failed
shows "—" and "Could not be loaded". Numbers never count up.

A group session counts as one appointment and is in nobody's list.

### 4. New patients

Anyone with an appointment today whose service name contains "Initial
Visit" (any capitals). One row per patient — their first such
appointment: time, full name, service · practitioner, and one of:

| Shown                                                                                   | When                                                                        |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| pill **Forms complete** (grey, check)                                                   | the patient has form requests and every one is completed                    |
| pill **Forms missing** (warning outline) + "Sent, not filled in:" and each form's name  | at least one request is not completed                                       |
| pill **No forms sent** (warning outline) + "Nothing has been sent to this patient yet." | Practice Better answered, and the patient has no form request at all        |
| plain "Forms: could not check"                                                          | the look-up failed, did not finish in time, or the answer could not be read |

A "Herbal Medicine Receipt" request is not an intake form and is left
out of this answer. The page never opens a form's answers; it reads the
form's name and whether it is completed, nothing else.

Empty: "No new patients today." Foot line: "Anyone whose appointment
today is an Initial Visit."

### 5. Approved visits running out

Read from the internal notes of today's appointments (each
appointment's own notes, as on the Appointments tab). A note can carry
up to three counts, each written as a number, "/" or "of", and a number
(the owner's real notes, 2026-12-08: `Visit 1/5`, `Visit 8/8 *MNR`,
`Annual 2/24 | Dec Visit 1/2`, `Annual Visit 9/20`, `Unlimited Visits`):

| Count        | Written                                                        | Example                             |
| ------------ | -------------------------------------------------------------- | ----------------------------------- |
| the approval | "Visit" and the count, with no month and no "Annual" before it | `Visit 4/5`, `Visit #3 of 6`        |
| the year     | "Annual" or "Annual Visit" and the count                       | `Annual 23/24`, `Annual Visit 9/20` |
| the month    | a month's name or short form, "Visit", and the count           | `Dec Visit 2/2`                     |

Staff do not all type alike, so the year's and the month's counts are
read generously — a separator or a year may sit between the word and the
count ("Dec: Visit 1/2", "Mar 2026 Visit 2/2", "Annual - Visit 23/24"),
"Monthly" is a month's count, "Yearly" and "Annually" a year's. What
matters is that such a count is never mistaken for the approval's.

Anywhere in the note: an appointment's note only ever carries that
appointment's own counts, never a future visit's (the owner,
2026-12-08). A count is refused when a slash and more digits follow
(`Visit 12/10/2026` is a date) or when either number is 0. "Unlimited
Visits" holds no count. The newest note that holds any count is the one
used; from it, the first count of each kind.

The pill says which limit it is, so staff know whether to rebook for
next month or to ask for a new approval:

| Count        | Last (warning outline)             | One left (amber)                    | Over (warning outline)           |
| ------------ | ---------------------------------- | ----------------------------------- | -------------------------------- |
| the approval | **Last approved visit · 8 of 8**   | **One visit left · 4 of 5**         | **Over the approved count · 6 of 5** |
| the year     | **Last visit of the year · 24 of 24** | **One visit left in the year · 23 of 24** | **Over the year's count · 25 of 24** |
| the month    | **Last visit of the month · 2 of 2** | not flagged                       | **Over the month's count · 3 of 2** |

A month's count is not flagged at one left (builder's call): with two
visits a month, every first visit of the month would carry a pill. A row
may carry more than one pill (approval, year, month, in that order), and
is listed when it has at least one.

Each row: time, full name, service · practitioner, the pill or pills,
and that appointment's internal notes in full in a box labelled
"Internal note". Any service, not only insurance and worker's
compensation: the count is what decides. Order: by time.

The summary counts each row once: "2 on a last visit · 1 with one visit
left" — a row with any warning pill is "on a last visit", otherwise
"with one visit left".

Empty: "Nobody today is on a last approved visit or the one before it."
Foot line: "Read from the counts in today's internal notes — "Visit
4/5", "Annual 23/24", "Dec Visit 2/2". A note without a count is not
listed."

### 6. Herbal orders

Every open (not completed) Practice Better task whose title, once
anything in front of its first letter is ignored (the emoji), begins
with "Herbal Med" in any capitals.

Each order is one line: when it is due, the patient, at most two tags,
and a "Details" button that opens the task's note under it, in full and
exactly as written, in a box labelled "Task note". Closed by default.
"Show all details" / "Hide all details" in the heading. What is open
stays open across a refresh; a reload starts closed.

- **Patient:** the task's linked client — our table's name first,
  Practice Better's second; without a linked client, what follows
  "Herbal Med" in the title; failing that "Name not available".
- **Due:** the first line of the note that starts with "Due", read as
  month/day/year with an optional weekday in front (`Due: SAT 12/12/26`,
  `Due 12/12/2026`). It must be a real date. With none readable, the
  task's own due date in Practice Better if it has one; else "No due
  date — none found in the note".
- **Shown as:** "Overdue · was due Fri, Dec 4" (warning colour) /
  "Due today" (blue) / "Wed, Dec 9 · in 2 days". Calendar days in the
  clinic's timezone.
- **Order:** soonest due first (overdue on top); no due date last;
  ties by when the task was created.
- **Tag "Owes $120"** (amber): the first line that starts with
  "Balance" holds an amount above $0. An amount the page cannot read
  whole (a thousands comma, a range) gives no tag — the note is one
  press away.
- **Tag "Receipt signed"** (grey, check): the patient has a completed
  "Herbal Medicine Receipt" signed on a LATER day than the order's "Date
  Ordered" line (or, if that cannot be read, the day the task was
  created) — and only when the patient has exactly one open order, every
  open order is linked to a patient, and the whole task list was read,
  so a receipt is never credited to the wrong order. A later day, not
  the same day (the final review, 2026-12-08): a patient who collects
  one order and orders a refill that day signs the FIRST order's
  receipt. No tag means nothing either way, also when the look-up
  failed. What cannot be told apart: an earlier order's receipt signed
  days after the refill was ordered.

Heading summary: "5 open · 1 overdue · 1 due today · 2 owe". Empty: "No
herbal orders are open." Foot line: "Every open "Herbal Med" task in
Practice Better, soonest due first. Tick the task there when the order
is done and it leaves this list." If there were more open tasks than
could be read (over 300), a caution line says the list is incomplete.

### When something cannot be loaded

- Practice Better's appointments cannot be read: New patients, Approved
  visits and the four tiles fed by appointments each say "Practice
  Better could not be reached for this part. The rest of the brief is up
  to date." with Try again. Herbal orders still show.
- The tasks cannot be read: the same message in Herbal orders only.
- Our patients table cannot be read: the brief answers "Database error"
  as a whole (names would be wrong everywhere).
- A refresh that fails keeps what is on screen under a banner with the
  time it is from, as the Appointments tab does. So does a refresh in
  which only one part failed: that part stays as it was, with a line
  saying what time it is from, as long as it is the same clinic day.
  When neither part could be read it is a failed load, said once — not
  once per section.
- First load: the section headings are on the page at once with
  "Loading…" in each, so nothing jumps when the content arrives.

### Refreshing

Loads when the tab is first shown. Refreshes by itself once it is 15
minutes old, while this tab is showing and the browser tab is visible
(at once on coming back to a stale one). "Refresh" rests 30 seconds
after any load. These refreshes are not activity for the dashboard
lock. A refresh never blanks the page and animates nothing; only the
reply to the latest request is shown.

### Motion

The dashboard's own rules: short, after the fact, nothing a person is
about to press moves.

- Coming to the tab from another: the content rises in (`ui-enter`),
  as every tab's does — not on the page's first paint. First content
  after "Loading…" fades up (`ui-settle`).
- An order's details glide open and shut in about 260 ms, and its
  chevron turns. Built as in the mockup — a grid row going from 0 to the
  note's own height, the note fading with it — not with `AutoHeight`,
  which would take the note away at once on closing and glide an empty
  box. Closed details cannot be seen, clicked or tabbed to. "Show all
  details" moves them together.
- Edit a goal: the text box fades in; saved words fade up.
- Refresh: the arrow turns once; "Updated" fades to its new time; no
  row moves.
- A pill or a due label that changes on refresh cross-fades its colour.
- The theme cross-fades, buttons press 2 px, as everywhere.
- `prefers-reduced-motion`: fades stay, gliding and turning go.

## The data

### Practice Better (read-only, per its published spec)

| For             | Request                                                                                          | Fields copied — and nothing else                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Appointments    | `GET /consultant/sessions` for the day (existing `fetchDaySessionItems` + `parsePbAppointments`) | as the Appointments tab                                                                               |
| Herbal orders   | `GET /consultant/reminders?completed=false`, 100 a page, at most 3 pages                         | `id`, `title`, `notes`, `dueDate`, `dateCreated`, `clientRecord.id`, the client's first and last name |
| Forms, receipts | `GET /consultant/formrequests?records=<one patient>` , 100                                       | `form.name`, `completed`, `dateCompleted`, `dateCreated`                                              |
| Insurance count | the Appointments tab's look-up and its memory, shared                                            | as today                                                                                              |

Never read or copied: `sessionNotes`, a form's `completedForm` /
answers / review, a task's `clientNotes` and `attachments`. The parsers
copy only the fields they name, so a field added to Practice Better's
reply tomorrow cannot reach the page.

Practice Better's replies are read defensively, as elsewhere: a missing
or odd field loses that field or that row, never the page.

### What is not known until it is asked (the shape check)

The spec says these fields exist; it does not say what the clinic's own
data looks like. Before the parsers are final, the owner runs a new
script in a terminal of their own, `node scripts/pb-brief-shape.js`,
built like `pb-appointments-shape.js`: it prints counts and type names
only — never a title, a note, a name, an id or a token — so its output
can be pasted into a chat. It answers:

1. Can the site's key see the tasks at all? They belong to a doctor and
   are shared with the team. How many open tasks; how many by
   `reminderType`; whether a `type` or `consultants` filter is needed.
2. How many open tasks match the "Herbal Med" rule; how many of those
   carry a client record; whether `notes` arrives in the list as text;
   how many notes have a readable "Due" line and "Balance" line.
3. For today's Initial Visit patients: how many form requests each,
   how many completed, and the types of `form.name` / `dateCompleted`.
4. Whether any note today holds a visit count the rule reads, and how
   many hold the word "visit" without one (a sign the rule is too
   narrow).

If (1) says the key cannot see the tasks, Herbal orders cannot be built
as designed and the owner is asked before anything else is done.

The title rule, the visit-count pattern and the Due / Balance patterns
then exist in two copies (a script cannot import from `src`); a test
holds each pair together, as for the co-pay pattern.

### What it costs Practice Better

One load: 1 sign-in + 1 page of sessions + 1–3 pages of tasks, then one
look-up per new patient (forms), per insurance patient not already
known to have insurance, and per patient with an open herbal order
(receipt). The look-ups of a load share one limiter — the Appointments
tab's: at most 4 at once, each started at least 150 ms after the one
before, and none started after 8 s — in that order of priority. (One
limiter per load: two loads at the same moment pace separately.) What
was not reached is "Could not check" (forms, insurance) or no tag
(receipt).

Answers that cannot go back are remembered in the server's memory for
the clinic day, by id only: insurance on file (already so) and a signed
receipt. "Forms complete" is NOT remembered (the final review,
2026-12-08): a form can be sent after the brief said so, and the brief
would go on saying "complete" until midnight — so forms are asked on
every load. A first load of the day is roughly 20–35 requests and a few
seconds; later loads a few fewer. Left open all day at a refresh every
15 minutes, that is still well under a tenth of the 10,000. The memory
is a saving only: after a restart the patients are simply asked again.

### Ours

Migration `0024`:

- `brief_goals`: `period` text primary key, one of `month` / `week` /
  `day`; `body` text, at most 500 characters; `updated_at`;
  `updated_by` (the staff email). Row-level security on, no policy but
  the app's, like every table.
- `staff_audit_log`'s action check gains `brief_view`.

It is applied (job `rac-migrate`) before the code that needs it is
merged.

### Routes

- `GET /api/admin/brief` — the day: the glance, the three lists, each
  part loaded or failed. Writes the audit row.
- `GET /api/admin/brief/goals` — the three goals.
  `PUT /api/admin/brief/goals` `{period, text}` — set or clear one.
  Goals hold no patient information and are not written to the audit
  log; the row itself says who and when.

All three are `dashboardRoute`s: 401 without a staff sign-in, 423 when
the dashboard is locked, `no-store`.

## Rollout

1. **Groundwork** (one pull request): this design, the mockup,
   migration 0024, `scripts/pb-brief-shape.js`. The owner applies the
   migration and runs the script.
2. **The tab** (a second pull request), with the rules adjusted to what
   the script showed, and a "Daily Brief" section in CLAUDE.md.
3. The owner compares one morning's brief against Practice Better.

## Calls made (the builder's, for the owner to check)

- The brief is the tab the dashboard opens on.
- "Over the approved count" is flagged like the last visit.
- A month's count is flagged on its last visit, not at one left.
- Approved-visit counts are read on any service.
- Weeks start on Monday for "not changed this week".
- A receipt is credited only when the patient has one open order.
- A "Herbal Medicine Receipt" is not counted among a new patient's
  forms.
- "Forms complete" means every form that was sent is filled in. The
  page does not know which forms a new patient _should_ have been sent.
- Goals are at most 500 characters and are not in the audit log.
- Section colours reuse the status colours' names for identity. The
  approved mockup shows the result.
- No automatic refresh more often than every 15 minutes.
- Check-ins loads when first opened instead of with the page.
- The Appointments tile counts every session that is not cancelled,
  no-shows included (in the morning there are none yet).

## Left to the builder

File and function names (the pattern is `src/lib/brief.ts` pure and
tested, `brief-server.ts`, `dashboard/BriefPanel.tsx`,
`dashboard/brief-look.ts`); the reply's exact shape; how the shared
limiter is lifted out of `appointments-server.ts`; the top-edge line as
a class in `staff-theme.css` (a zero-blur shadow, so the look guard
accepts it); test lay-out. Tests follow the Appointments tab's: every
rule above has cases for what it reads and what it refuses.

## Addendum, 2026-12-09 — a printed brief

Asked for by the owner on 2026-12-09, before pull request #97 was
merged: "add a print button to print this brief out for staff to see.
Print in a newspaper format. Something easy to view for staff. Consider
that older tech illiterate staff / doctors will be viewing this
printout." It reverses the non-goal "Printing or exporting" above, for
printing only. The approved look is
`2026-12-08-daily-brief-print-mockup.html` beside this file (made-up
patients); where this text and the mockup disagree about a look, the
mockup wins.

### Decided by the owner

- A **Print** button on the Daily Brief.
- The paper is laid out like the front page of a newspaper.
- It is **in colour** ("If we need it to be black and white, we can
  print it that way").
- **Each section stays together on one page.**

### What the paper is

- A masthead — the clinic's name, "For staff only", the time the figures
  are from, "The Daily Brief", and the date on a band — then the three
  goals as the headlines, the five numbers in tinted boxes, and the
  three sections: New patients today, Approved visits running out,
  Herbal orders.
- For readers who are not at home on a screen: large type (names about
  14.5 pt, text about 12 pt, nothing under 9 pt), plain words, and every
  status spelled out with a mark as well as a colour ("⚠ FORMS MISSING",
  "✓ Forms complete"), so a black-and-white print loses nothing but the
  colour. The colours are the screen's own section colours in their
  LIGHT values, whatever theme the dashboard is in: paper is white.
- Herbal orders print with their task note OPEN (paper cannot be
  pressed) and a box to tick with a pen.
- It prints what is on the screen at that moment — the same people, the
  same words (`brief-look.ts`), a part kept from an earlier load with
  the time it is from, a part that could not be loaded saying so, goals
  that could not be loaded saying so (the final review, 2026-12-09:
  first they were simply left off). The goals are the saved ones, never
  a half-typed edit; Print waits until both the brief and the goals have
  answered. No request is made to Practice Better for a print.
- US Letter, portrait. A full day is about two pages; a longer day runs
  on by itself.

### Sections stay together

The top block (masthead, goals, numbers) and each section are never
split across pages: a section that does not fit in what is left of a
page starts on the next one, leaving white space behind it. Inside a
section the people or orders are in two columns, split into two halves
by the page itself (not by CSS columns: the browser then knows the
section's true height) — the split that makes the taller half as short
as it can be. A section's heading is part of its first block, so the two
cannot be parted. Only a section longer than a whole page is split — and
then into consecutive blocks that each fit a page, each with its own two
halves, so the reading order runs straight on; a later block is headed
"Herbal orders, continued · Mon, Dec 7". No person and no order is ever
cut in two. How much fits a page is an estimate of printed height
(tested rules in `brief-look.ts`), set by looking at printed pages: the
clinic's ordinary seven or eight herbal orders are one block.

### Privacy

- The paper names patients and carries notes and balances, outside the
  dashboard's lock. Every page says so: "This page names patients. Keep
  it at the front desk and shred it at the end of the day." (builder's
  wording; the owner saw it in the mockup). Every page's foot also names
  the day — "Daily Brief · Mon, Dec 7 · Page 2 of 3" — so a loose page
  can be dated (added by the final review, 2026-12-09; not in the
  mockup).
- A print is written to the staff audit log every time, like an export:
  action `brief_print`, "Printed the daily brief", detail = the day,
  patients = those named on the page. It is written when the browser is
  about to print — from the Print button or the browser's own Print
  command alike; so opening the print window and cancelling it still
  writes a row (the safe direction). It fails open: the paper is printed
  whether or not the row could be written.
- Migration `0025` adds the action to the table's check. It goes in as
  its own pull request, merged and applied (`rac-migrate`) BEFORE #97.
- Nothing is stored for a print, and no file is made: the browser prints
  the open page.

### Approaches

**A. A print layout inside the page (chosen).** A print-only component
in the brief's tab, shown by a print stylesheet while the brief is the
tab on show; the button calls the browser's print. Nothing leaves the
page.

**B. A PDF made on the server.** Exact pages everywhere, but it puts
names, notes and balances into a file, needs a PDF engine in the
container, and asks Practice Better again. Rejected.

**C. A separate print page.** A second address, a second load of the
brief (and a second audit view) for the same information. Rejected.

### Calls made (the builder's)

- The paper says when its figures are from ("As of 7:42 am"), not when
  the button was pressed: the first is what a reader needs.
- Printing any OTHER dashboard tab is unchanged: the print layout, the
  page size and the audit row apply only while the Daily Brief is the
  tab on show.
- The page footer with the shred line and "Page 1 of 2" is printed by
  browsers that print page-margin text (Chrome); the masthead's "For
  staff only" line carries the shred reminder for the others.
- Section emoji are printed, as on the screen.
- Not seen on a real printer or from Safari / an iPad: Chrome's print
  output is what was checked.
