// The dashboard's Daily Brief: what the front desk should know at the start
// of a clinic day — who is a new patient and whether their forms are filled
// in, whose insurance-approved visits are running out, which herbal medicine
// orders are open. Pure: what a Practice Better reply means to us and what a
// line of the brief says. Fetching it is the server's job.
//
// Two rules this file keeps, on purpose:
// - The parsers copy only the fields named below. A field Practice Better
//   adds tomorrow — or one that is never read (`clientNotes`, `attachments`,
//   `completedForm`, `review`, `sessionNotes`) — cannot reach a page.
// - Unknown is never a warning. When a rule cannot read something with
//   certainty it answers null or "unknown", never a guess that would send
//   the front desk after a patient.

import {
  asObject,
  clinicDay,
  fullName,
  noteText,
  shownName,
  stepDay,
  text,
  utcDay,
  type DayAppointment,
  type KnownPatient,
} from "./appointments";

// The nine patterns below are copies of the ones in
// scripts/pb-brief-shape-lib.js (a script cannot import from src);
// brief.test.ts holds each pair together. Change both.
const HERBAL_TITLE_PATTERN = /^[^\p{L}]*herbal\s+med/iu;
const INITIAL_VISIT_PATTERN = /\binitial\s+visit\b/i;
const RECEIPT_FORM_PATTERN = /^\s*herbal\s+medicine\s+receipt\b/i;
// The first match anywhere in a note: the approval ("Visit 4/5"). The month
// ("Dec Visit 1/2") and the year ("Annual 2/24") have their own patterns and
// are taken out of the text before this one reads it.
const VISIT_COUNT_PATTERN =
  /\bvisits?\s*[#:]?\s*(\d{1,3})\s*(?:\/|of)\s*(\d{1,3})(?!\d|\s*\/\s*\d)/i;
const MONTH_VISIT_PATTERN =
  /\b(?:month(?:ly)?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?(?:\s*[.:–—-]\s*|\s+)visits?\s*[#:]?\s*(\d{1,3})\s*(?:\/|of)\s*(\d{1,3})(?!\d|\s*\/\s*\d)/i;
const ANNUAL_COUNT_PATTERN =
  /\b(?:semi-?|bi-?)?(?:annual(?:ly)?|yearly)(?:(?:\s*[.:–—-]\s*|\s+)visits?)?\s*[#:]?\s*(\d{1,3})\s*(?:\/|of)\s*(\d{1,3})(?!\d|\s*\/\s*\d)/i;
const DUE_LINE_PATTERN =
  /^\s*due(?:\s+date)?\s*[:-]?\s*(?:[a-z]{3,9}\.?,?\s+)?(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\s*$/i;
const ORDERED_LINE_PATTERN =
  /^\s*date\s+ordered\s*[:-]?\s*(?:[a-z]{3,9}\.?,?\s+)?(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/i;
const BALANCE_LINE_PATTERN =
  /^\s*balance(?:\s+due)?\s*[:-]?\s*\$?\s*(\d{1,5}(?:\.\d{1,2})?)\s*$/i;

// ---- New patients ---------------------------------------------------------

// A service that is an initial visit: a patient's first time.
export function isInitialVisit(service: string | null): boolean {
  return typeof service === "string" && INITIAL_VISIT_PATTERN.test(service);
}

// ---- Insurance visits running out -----------------------------------------

export interface VisitCount {
  used: number;
  approved: number;
}

export type VisitScope = "approval" | "year" | "month";
export type VisitsKind = "last" | "one_left" | "over";
export interface VisitFlag extends VisitCount {
  scope: VisitScope;
  kind: VisitsKind;
}

// What one pattern reads from a text: its first match, or null. A zero on
// either side is not a count.
function firstCount(pattern: RegExp, textIn: string): VisitCount | null {
  const m = pattern.exec(textIn);
  if (!m) return null;
  const used = Number(m[1]);
  const approved = Number(m[2]);
  if (!(used > 0 && approved > 0)) return null;
  return { used, approved };
}

// Every match of a pattern, as spans, so each can be blanked out.
function spansOf(pattern: RegExp, textIn: string): [number, number][] {
  const global = new RegExp(pattern.source, pattern.flags + "g");
  return [...textIn.matchAll(global)].map((m) => [
    m.index,
    m.index + m[0].length,
  ]);
}

// The counts one note carries, at most one per scope, in the order approval,
// year, month: the first match of each. A note only carries its own
// appointment's counts (the owner confirmed). The month's and the year's
// matches are found first and taken out of the text (blanked, same length),
// and the approval pattern reads what is left — so "Dec Visit 1/2" and
// "Annual Visit 9/20" are never also an approval count, and neither is a
// second month. Either number 0 means that count is not read.
export function visitCountsFromNote(
  note: string
): (VisitCount & { scope: VisitScope })[] {
  const year = firstCount(ANNUAL_COUNT_PATTERN, note);
  const month = firstCount(MONTH_VISIT_PATTERN, note);
  let rest = note;
  for (const [from, to] of [
    ...spansOf(ANNUAL_COUNT_PATTERN, note),
    ...spansOf(MONTH_VISIT_PATTERN, note),
  ]) {
    rest = rest.slice(0, from) + "|".repeat(to - from) + rest.slice(to);
  }
  const approval = firstCount(VISIT_COUNT_PATTERN, rest);
  const found: (VisitCount & { scope: VisitScope })[] = [];
  if (approval) found.push({ scope: "approval", ...approval });
  if (year) found.push({ scope: "year", ...year });
  if (month) found.push({ scope: "month", ...month });
  return found;
}

// Notes come newest first; the first note that holds ANY count decides for
// every scope — even if it flags nothing, older notes are not consulted — so a
// newer "Visit 2/5" is not overruled by an older "Visit 5/5". Approval and
// year: last / one_left / over. A month is flagged only at last / over: one
// left in a month of two is ordinary.
export function visitsRunningOut(internalNotes: string[]): VisitFlag[] {
  for (const note of internalNotes) {
    const counts = visitCountsFromNote(note);
    if (counts.length === 0) continue;
    const flags: VisitFlag[] = [];
    for (const { scope, used, approved } of counts) {
      let kind: VisitsKind | null = null;
      if (used === approved) kind = "last";
      else if (used > approved) kind = "over";
      else if (used === approved - 1 && scope !== "month") kind = "one_left";
      if (kind) flags.push({ scope, kind, used, approved });
    }
    return flags;
  }
  return [];
}

// ---- Herbal orders --------------------------------------------------------

// One Practice Better task, reduced to what the brief reads.
export interface OpenTask {
  id: string;
  title: string;
  // Plain lines (noteText); null when there is none.
  note: string | null;
  dueDate: string | null;
  createdAt: string | null;
  pbClientId: string | null;
  pbName: string | null;
}

// Practice Better's list of tasks, read defensively. Copies only: id, title,
// notes (through noteText), dueDate, dateCreated, clientRecord.id and the
// record's first and last name. A task with no id or no title, or a
// completed one, is dropped.
export function parsePbTasks(items: unknown): OpenTask[] {
  if (!Array.isArray(items)) return [];
  const tasks: OpenTask[] = [];
  for (const raw of items) {
    const item = asObject(raw);
    if (!item) continue;
    const id = text(item.id);
    const title = text(item.title);
    if (!id || !title || item.completed === true) continue;
    const client = asObject(item.clientRecord);
    tasks.push({
      id,
      title,
      note: noteText(item.notes),
      dueDate: text(item.dueDate),
      createdAt: text(item.dateCreated),
      pbClientId: text(client?.id),
      pbName: fullName(asObject(client?.profile)),
    });
  }
  return tasks;
}

export function isHerbalTitle(title: string): boolean {
  return HERBAL_TITLE_PATTERN.test(title);
}

// What follows "Herbal Med" / "Herbal Meds" / "Herbal Medicine" in a title,
// without the spaces, colons and dashes around it; null when nothing
// follows.
export function nameFromHerbalTitle(title: string): string | null {
  const rest = title
    .replace(HERBAL_TITLE_PATTERN, "")
    .replace(/^(?:icine|s)\b/i, "")
    .replace(/^[\s:\-–—]+|[\s:\-–—]+$/g, "");
  return rest || null;
}

// A m/d/y found by one of the line patterns, as YYYY-MM-DD; null when it is
// not a real day. A two-digit year is 20yy.
function ymdFromMatch(m: RegExpExecArray): string | null {
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  // The month comes first (US order), as the clinic writes it.
  const ymd = `${year}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return utcDay(ymd) === null ? null : ymd;
}

// The first line of the note the WHOLE pattern matches. A line that only
// begins with the word ("Balance: $1,200", "Due: soon") does not match and
// is passed over, so a later line that does ("Balance $50") is read. Once a
// line matches, no later one is tried — even when its date is not a real
// day.
function firstLine(note: string, pattern: RegExp): RegExpExecArray | null {
  for (const line of note.split("\n")) {
    const m = pattern.exec(line);
    if (m) return m;
  }
  return null;
}

// "YYYY-MM-DD" of the first Due line; must be a real date.
export function dueFromNote(note: string): string | null {
  const m = firstLine(note, DUE_LINE_PATTERN);
  return m ? ymdFromMatch(m) : null;
}

export function orderedFromNote(note: string): string | null {
  const m = firstLine(note, ORDERED_LINE_PATTERN);
  return m ? ymdFromMatch(m) : null;
}

// Cents, from the first Balance line.
export function balanceFromNote(note: string): number | null {
  const m = firstLine(note, BALANCE_LINE_PATTERN);
  return m ? Math.round(Number(m[1]) * 100) : null;
}

// The clinic day of an ISO timestamp — never the UTC day, the server runs
// in UTC. A plain day ("2026-12-07") is already a day and is kept.
function clinicDayOf(value: string | null): string | null {
  if (value === null) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return utcDay(value) ? value : null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : clinicDay(ms);
}

export interface HerbalOrder {
  id: string;
  // Ours; null when the patient is not in our table.
  patientId: string | null;
  pbClientId: string | null;
  name: string;
  note: string | null;
  due: string | null;
  // Negative = overdue.
  dueInDays: number | null;
  // Only when more than nothing.
  owesCents: number | null;
  receiptSigned: boolean;
}

const DAY_MS = 86_400_000;

// The open herbal orders: only tasks whose title says so. Due is the note's
// Due line, else the clinic day of the task's own due date. Sorted by due
// day (none last), then creation, then id. `signed` holds the ids of tasks
// whose receipt is signed.
export function herbalOrders(
  tasks: OpenTask[],
  patients: KnownPatient[],
  signed: ReadonlySet<string>,
  todayYmd: string
): HerbalOrder[] {
  const byPbId = new Map(
    patients.filter((p) => p.pb_client_id).map((p) => [p.pb_client_id!, p])
  );
  const today = utcDay(todayYmd);
  const orders = tasks
    .filter((t) => isHerbalTitle(t.title))
    .map((t) => {
      const patient = t.pbClientId ? byPbId.get(t.pbClientId) : undefined;
      const due =
        (t.note !== null ? dueFromNote(t.note) : null) ??
        clinicDayOf(t.dueDate);
      const dueMs = due === null ? null : utcDay(due);
      const balance = t.note !== null ? balanceFromNote(t.note) : null;
      return {
        createdAt: t.createdAt ?? "",
        order: {
          id: t.id,
          patientId: patient?.id ?? null,
          pbClientId: t.pbClientId,
          name: shownName(patient, t.pbName, nameFromHerbalTitle(t.title)),
          note: t.note,
          due,
          dueInDays:
            dueMs !== null && today !== null
              ? Math.round((dueMs - today) / DAY_MS)
              : null,
          owesCents: balance !== null && balance > 0 ? balance : null,
          receiptSigned: signed.has(t.id),
        } satisfies HerbalOrder,
      };
    });
  orders.sort((a, b) => {
    if (a.order.due !== b.order.due) {
      if (a.order.due === null) return 1;
      if (b.order.due === null) return -1;
      return a.order.due < b.order.due ? -1 : 1;
    }
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.order.id < b.order.id ? -1 : a.order.id > b.order.id ? 1 : 0;
  });
  return orders.map((o) => o.order);
}

// The day a receipt must be signed AFTER to count for this order: the day it
// was ordered, else the clinic day it was created; null = never signed.
export function orderDay(task: OpenTask): string | null {
  return (
    (task.note !== null ? orderedFromNote(task.note) : null) ??
    clinicDayOf(task.createdAt)
  );
}

// ---- Forms ----------------------------------------------------------------

export interface FormRequestSeen {
  formName: string | null;
  completed: boolean;
  completedDay: string | null;
}

// Practice Better's form requests for one patient. Copies only form.name,
// completed and the clinic day of dateCompleted — never an answer. null =
// unreadable: not an array, or any item whose `completed` is not a boolean.
export function parsePbFormRequests(items: unknown): FormRequestSeen[] | null {
  if (!Array.isArray(items)) return null;
  const seen: FormRequestSeen[] = [];
  for (const raw of items) {
    const item = asObject(raw);
    if (!item || typeof item.completed !== "boolean") return null;
    seen.push({
      formName: text(asObject(item.form)?.name),
      completed: item.completed,
      completedDay:
        typeof item.dateCompleted === "string"
          ? clinicDayOf(item.dateCompleted.trim())
          : null,
    });
  }
  return seen;
}

export function isHerbalReceipt(formName: string | null): boolean {
  return typeof formName === "string" && RECEIPT_FORM_PATTERN.test(formName);
}

export type FormsAnswer =
  | { status: "complete" }
  | { status: "missing"; forms: string[] }
  | { status: "none_sent" }
  | { status: "unknown" }
  // Only in the first stage of a reply, while the look-up runs.
  | { status: "checking" };

// Whether a patient's forms are filled in. Receipt requests are left out
// first: they belong to herbal orders, not to a new patient's paperwork.
export function formsAnswer(requests: FormRequestSeen[] | null): FormsAnswer {
  if (requests === null) return { status: "unknown" };
  const forms = requests.filter((r) => !isHerbalReceipt(r.formName));
  if (forms.length === 0) return { status: "none_sent" };
  const missing = forms.filter((r) => !r.completed);
  if (missing.length === 0) return { status: "complete" };
  return {
    status: "missing",
    forms: [...new Set(missing.map((r) => r.formName ?? "Untitled form"))],
  };
}

// A completed receipt signed on a day strictly AFTER `orderYmd`. The same
// day is not enough: a patient who collects one order and orders a refill
// that day signs the first order's receipt that day, and "on or after"
// would mark the refill signed before its herbs exist. A wrong tag is worse
// than a missing one. Not readable, or no day to compare with, is "not
// signed" — the order then shows as waiting.
export function receiptSignedAfter(
  requests: FormRequestSeen[] | null,
  orderYmd: string | null
): boolean {
  if (requests === null || orderYmd === null) return false;
  return requests.some(
    (r) =>
      isHerbalReceipt(r.formName) &&
      r.completed &&
      r.completedDay !== null &&
      r.completedDay > orderYmd
  );
}

// ---- The day at a glance --------------------------------------------------

export interface Glance {
  count: number;
  firstAt: string | null;
  lastAt: string | null;
  byPractitioner: { name: string; count: number }[];
}

// Group sessions count. A session with no practitioner is in the total but
// not in the list by doctor.
export function glanceOf(appointments: DayAppointment[]): Glance {
  const times = appointments.map((a) => a.at).sort();
  const counts = new Map<string, number>();
  for (const a of appointments) {
    if (a.practitioner) {
      counts.set(a.practitioner, (counts.get(a.practitioner) ?? 0) + 1);
    }
  }
  return {
    count: appointments.length,
    firstAt: times[0] ?? null,
    lastAt: times[times.length - 1] ?? null,
    byPractitioner: [...counts]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

// ---- Goals ----------------------------------------------------------------

export const GOAL_PERIODS = ["month", "week", "day"] as const;
export type GoalPeriod = (typeof GOAL_PERIODS)[number];
export const GOAL_MAX = 500;

// A goal as typed: text only, \r\n → \n, control characters other than \n
// removed, lines trimmed at the end, the whole trimmed. More than GOAL_MAX
// characters (after cleaning) is refused, not cut.
export function cleanGoalText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/\r\n/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, "")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
  return Array.from(cleaned).length > GOAL_MAX ? null : cleaned;
}

// A goal is stale once its period has turned over since it was last
// changed, in clinic time: month = an earlier month; week = before this
// week's Monday (weeks run Monday to Sunday); day = before today. Never
// changed (or unreadable) is not stale.
export function goalIsStale(
  period: GoalPeriod,
  updatedAt: string | null,
  nowMs: number
): boolean {
  const changed = clinicDayOf(updatedAt);
  if (changed === null) return false;
  const today = clinicDay(nowMs);
  if (period === "day") return changed < today;
  if (period === "month") return changed.slice(0, 7) < today.slice(0, 7);
  const sinceMonday = (new Date(utcDay(today)!).getUTCDay() + 6) % 7;
  return changed < stepDay(today, -sinceMonday);
}
