// What the Daily Brief says and how it looks, apart from the page. Pure: no
// React, no clock of its own (the time comes in as `nowMs`).
//
// Only a warning is `open` + `alert`. Unknown is never a warning: a forms
// answer that could not be read is plain grey text, not a pill.

import {
  GOAL_MAX,
  type FormsAnswer,
  type HerbalOrder,
  type VisitFlag,
} from "@/lib/brief";
import type { BriefPerson, BriefReply } from "@/lib/brief-server";
import type { Goal } from "@/lib/brief-goals-server";
import { clinicDay, formatMoney } from "@/lib/appointments";
import { CLINIC_TZ } from "@/lib/clinic-time";
import type { PillLook } from "../ui/StatusPill";

// The brief refreshes itself this often while it is showing, and Refresh
// rests this long after any load.
export const REFRESH_MS = 15 * 60_000;
export const REFRESH_REST_MS = 30_000;

export type SectionKey =
  | "goals"
  | "glance"
  | "newPatients"
  | "visits"
  | "herbal"
  | "insurance";

// One emoji and one colour per section: identity, never status. The class
// names are written out whole, because Tailwind keeps only what it can see.
export const SECTION_LOOK: Record<
  SectionKey,
  { emoji: string; title: string; tint: string; edge: string }
> = {
  goals: {
    emoji: "🎯",
    title: "Goals",
    tint: "bg-ui-st-complete-bg",
    edge: "ui-edge-complete",
  },
  glance: {
    emoji: "📅",
    title: "Today at a glance",
    tint: "bg-ui-st-doctor-bg",
    edge: "ui-edge-doctor",
  },
  newPatients: {
    emoji: "👋",
    title: "New patients",
    tint: "bg-ui-st-called-bg",
    edge: "ui-edge-called",
  },
  visits: {
    emoji: "⏳",
    title: "Approved visits running out",
    tint: "bg-ui-st-waiting-bg",
    edge: "ui-edge-waiting",
  },
  herbal: {
    emoji: "🌿",
    title: "Herbal orders",
    tint: "bg-ui-st-in-use-bg",
    edge: "ui-edge-in-use",
  },
  insurance: {
    emoji: "🏥",
    title: "Without insurance on file",
    tint: "bg-ui-st-next-bg",
    edge: "ui-edge-next",
  },
};

const WARN: PillLook = { tone: "open", mark: "alert" };
const SOON: PillLook = { tone: "waiting", mark: "dot" };
const DONE: PillLook = { tone: "finished", mark: "check" };

export function formsLook(a: FormsAnswer): {
  look: PillLook | null;
  label: string;
} {
  switch (a.status) {
    case "complete":
      return { look: DONE, label: "Forms complete" };
    case "missing":
      return { look: WARN, label: "Forms missing" };
    case "none_sent":
      return { look: WARN, label: "No forms sent" };
    case "checking":
      return { look: null, label: "Forms: checking…" };
    default:
      return { look: null, label: "Forms: could not check" };
  }
}

const VISIT_WORDS: Record<
  VisitFlag["scope"],
  Partial<Record<VisitFlag["kind"], string>>
> = {
  approval: {
    last: "Last approved visit",
    one_left: "One visit left",
    over: "Over the approved count",
  },
  year: {
    last: "Last visit of the year",
    one_left: "One visit left in the year",
    over: "Over the year's count",
  },
  month: {
    last: "Last visit of the month",
    over: "Over the month's count",
  },
};

export function visitLook(flag: VisitFlag): { look: PillLook; label: string } {
  const words = VISIT_WORDS[flag.scope][flag.kind] ?? "Visits";
  return {
    look: flag.kind === "one_left" ? SOON : WARN,
    label: `${words} · ${flag.used} of ${flag.approved}`,
  };
}

// A YYYY-MM-DD calendar day as "Fri, Dec 4", whatever the machine's zone.
export function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

// A YYYY-MM-DD clinic day in full: "Monday, December 7" over the screen's
// brief, "Monday, December 7, 2026" on the paper's date band — read as
// that calendar day, so it cannot slip a day in another timezone.
export function dayTitle(day: string, withYear = false): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

// `none`: the order has no due date (said in words, never coloured).
export function dueLook(order: Pick<HerbalOrder, "due" | "dueInDays">): {
  main: string;
  sub: string;
  tone: "late" | "today" | "plain" | "none";
} {
  const { due, dueInDays: n } = order;
  if (due === null || n === null) {
    return {
      main: "No due date",
      sub: "none found in the note",
      tone: "none",
    };
  }
  if (n < 0)
    return { main: "Overdue", sub: `was due ${dayWords(due)}`, tone: "late" };
  if (n === 0) return { main: "Due today", sub: dayWords(due), tone: "today" };
  return {
    main: dayWords(due),
    sub: n === 1 ? "tomorrow" : `in ${n} days`,
    tone: "plain",
  };
}

export function orderTags(
  order: HerbalOrder
): { look: PillLook; label: string }[] {
  const tags: { look: PillLook; label: string }[] = [];
  if (order.owesCents !== null) {
    tags.push({ look: SOON, label: `Owes ${formatMoney(order.owesCents)}` });
  }
  if (order.receiptSigned) tags.push({ look: DONE, label: "Receipt signed" });
  return tags;
}

// "8:30 am" in clinic time (a plain space, whatever the ICU version uses).
export function clinicTime(ms: number): string {
  return new Date(ms)
    .toLocaleTimeString("en-US", {
      timeZone: CLINIC_TZ,
      hour: "numeric",
      minute: "2-digit",
    })
    .replace(/\s/g, " ")
    .toLowerCase();
}

// A goal's period in words: "not changed this month" and "No goal written
// for this month." on the screen, "Goal · this month" on paper;
// goalPeriodLabel is the screen's "This month" over a goal.
export const GOAL_PERIOD_WORDS: Record<Goal["period"], string> = {
  month: "this month",
  week: "this week",
  day: "today",
};
export function goalPeriodLabel(period: Goal["period"]): string {
  const words = GOAL_PERIOD_WORDS[period];
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// The goals' own words when they cannot be read — on the screen alone, and
// on paper followed by " See the dashboard."
export const GOALS_NOT_LOADED = "The goals could not be loaded.";

// "Insurance 🏥 Follow Up Visit · Dr. Park": what a person's visit is and
// with whom, on the screen and on paper; "" when neither is known.
export function serviceLine(person: {
  service: string | null;
  practitioner: string | null;
}): string {
  return [person.service, person.practitioner]
    .filter((part): part is string => !!part)
    .join(" · ");
}

export function goalChangedLine(goal: Goal, nowMs: number): string {
  if (goal.updatedAt === null) return "";
  const at = Date.parse(goal.updatedAt);
  if (!Number.isFinite(at)) return "";
  const line =
    clinicDay(at) === clinicDay(nowMs)
      ? `Changed today, ${clinicTime(at)}`
      : `Changed ${new Date(at).toLocaleDateString("en-US", {
          timeZone: CLINIC_TZ,
          weekday: "short",
          month: "short",
          day: "numeric",
        })}`;
  return goal.stale
    ? `${line} · not changed ${GOAL_PERIOD_WORDS[goal.period]}`
    : line;
}

// Beside "Everyone on the dashboard sees this." once a goal nears GOAL_MAX:
// "12 characters left"; "" before 450.
export function goalLengthLine(length: number): string {
  if (length < GOAL_MAX - 50) return "";
  const left = Math.max(0, GOAL_MAX - length);
  return `${left} ${left === 1 ? "character" : "characters"} left`;
}

function formsCounts(rows: { forms: FormsAnswer }[]) {
  const need = rows.filter(
    (r) => r.forms.status === "missing" || r.forms.status === "none_sent"
  ).length;
  const unknown = rows.filter((r) => r.forms.status === "unknown").length;
  const checking = rows.filter((r) => r.forms.status === "checking").length;
  return { need, unknown, checking };
}

export function newPatientsSummary(rows: { forms: FormsAnswer }[]): string {
  if (rows.length === 0) return "";
  const { need, unknown, checking } = formsCounts(rows);
  const parts = [`${rows.length} today`];
  if (checking > 0) parts.push("checking forms…");
  else if (need > 0)
    parts.push(`${need} still ${need === 1 ? "needs" : "need"} forms`);
  else if (unknown === 0) parts.push("all forms complete");
  if (unknown > 0) parts.push(`${unknown} could not be checked`);
  return parts.join(" · ");
}

function visitCounts(rows: { flags: VisitFlag[] }[]) {
  const last = rows.filter((r) =>
    r.flags.some((f) => f.kind === "last" || f.kind === "over")
  ).length;
  return { last, oneLeft: rows.length - last };
}

// A row counts once: "on a last visit" when any of its flags is last or
// over, otherwise "with one visit left".
export function visitsSummary(rows: { flags: VisitFlag[] }[]): string {
  const { last, oneLeft } = visitCounts(rows);
  const parts: string[] = [];
  if (last > 0) parts.push(`${last} on a last visit`);
  if (oneLeft > 0) parts.push(`${oneLeft} with one visit left`);
  return parts.join(" · ");
}

function herbalCounts(orders: HerbalOrder[]) {
  return {
    overdue: orders.filter((o) => o.dueInDays !== null && o.dueInDays < 0)
      .length,
    today: orders.filter((o) => o.dueInDays === 0).length,
    owe: orders.filter((o) => o.owesCents !== null).length,
  };
}

export function herbalSummary(orders: HerbalOrder[]): string {
  if (orders.length === 0) return "";
  const { overdue, today, owe } = herbalCounts(orders);
  const parts = [`${orders.length} open`];
  if (overdue > 0) parts.push(`${overdue} overdue`);
  if (today > 0) parts.push(`${today} due today`);
  if (owe > 0) parts.push(`${owe} owe`);
  return parts.join(" · ");
}

// Words the screen and the paper share: a list with nothing in it, a list
// that is not whole, a task with no note.
export const EMPTY_LINE = {
  newPatients: "No new patients today.",
  visits: "Nobody today is on a last approved visit or the one before it.",
  herbal: "No herbal orders are open.",
} as const;
export const TODAY_INCOMPLETE =
  "Today has more appointments than could be read. Some may be missing from this brief.";
export const HERBAL_INCOMPLETE =
  "There are more open tasks than could be read. This list is incomplete.";
export const NO_TASK_NOTE = "No note on this task.";

// Herbal orders' empty line, or null when the list is not empty — or is
// empty only because it is incomplete: an incomplete list with no order
// read says that, never "none open". (A list that could not be read at
// all is the caller's "could not be loaded".)
export function herbalEmptyLine(
  herbal: { orders: unknown[]; complete: boolean } | null
): string | null {
  return (herbal?.orders.length ?? 0) === 0 && herbal?.complete !== false
    ? EMPTY_LINE.herbal
    : null;
}

// What is on screen: the latest reply, with any part kept from an earlier
// load of the SAME clinic day. `todayFrom` / `herbalFrom`: the ISO time a
// kept part was really fetched; null = that part is from `reply.fetchedAt`.
export interface ShownBrief {
  reply: BriefReply;
  todayFrom: string | null;
  herbalFrom: string | null;
}

// A refresh with one part down must not wipe that part off the screen: it
// is kept from what was shown, if that was the same clinic day, and says
// how old it is. A part present in `fresh` always wins. Nothing is carried
// across a change of day. "failed" = the fresh reply has neither part: the
// page treats it as a failed load.
export function mergeBrief(
  shown: ShownBrief | null,
  fresh: BriefReply
): ShownBrief | "failed" {
  if (fresh.today === null && fresh.herbal === null) return "failed";
  const earlier =
    shown !== null && shown.reply.day === fresh.day ? shown : null;
  let { today, herbal } = fresh;
  let todayFrom: string | null = null;
  let herbalFrom: string | null = null;
  if (today === null && earlier?.reply.today) {
    today = earlier.reply.today;
    todayFrom = earlier.todayFrom ?? earlier.reply.fetchedAt;
  }
  if (herbal === null && earlier?.reply.herbal) {
    herbal = earlier.reply.herbal;
    herbalFrom = earlier.herbalFrom ?? earlier.reply.fetchedAt;
  }
  return { reply: { ...fresh, today, herbal }, todayFrom, herbalFrom };
}

// A first stage (`checking`) whose whole answer never came: what was still
// being checked becomes "could not check", so no "checking" stays on the
// page. Anything else is returned as it is.
export function settledBrief(reply: BriefReply): BriefReply {
  if (!reply.checking) return reply;
  const t = reply.today;
  return {
    ...reply,
    checking: undefined,
    today: t && {
      ...t,
      newPatients: t.newPatients.map((p) =>
        p.forms.status === "checking"
          ? { ...p, forms: { status: "unknown" } }
          : p
      ),
      insurance: {
        total: t.insurance.total,
        none: t.insurance.none,
        unknown: t.insurance.unknown + (t.insurance.checking ?? 0),
      },
    },
  };
}

// `linkLine`: the one line of `lines` the page shows as a link to the
// Appointments tab (the insurance tile, when some appointments have no
// insurance on file).
export interface GlanceTile {
  key: SectionKey;
  value: string;
  zero: boolean;
  name: string;
  lines: string[];
  linkLine?: string;
}

const NOT_LOADED = ["Could not be loaded"];

function tile(
  key: SectionKey,
  name: string,
  value: number | null,
  lines: string[]
): GlanceTile {
  if (value === null) {
    return { key, name, value: "—", zero: true, lines: NOT_LOADED };
  }
  return { key, name, value: String(value), zero: value === 0, lines };
}

export function glanceTiles(reply: BriefReply): GlanceTile[] {
  const t = reply.today;

  let appointments: GlanceTile;
  if (t === null) {
    appointments = tile("glance", "Appointments", null, []);
  } else if (t.glance.count === 0) {
    appointments = tile("glance", "Appointments", 0, ["No appointments today"]);
  } else {
    const lines: string[] = [];
    const first = t.glance.firstAt ? Date.parse(t.glance.firstAt) : NaN;
    const last = t.glance.lastAt ? Date.parse(t.glance.lastAt) : NaN;
    if (Number.isFinite(first) && Number.isFinite(last)) {
      const a = clinicTime(first);
      const b = clinicTime(last);
      lines.push(a === b ? a : `${a} to ${b}`);
    }
    if (t.glance.byPractitioner.length > 0) {
      lines.push(
        t.glance.byPractitioner.map((p) => `${p.name} ${p.count}`).join(" · ")
      );
    }
    lines.push(
      t.cancelled > 0
        ? `${t.cancelled} cancelled, not counted`
        : "None cancelled"
    );
    appointments = tile("glance", "Appointments", t.glance.count, lines);
  }

  let newPatients: GlanceTile;
  if (t === null) {
    newPatients = tile("newPatients", "New patients", null, []);
  } else if (t.newPatients.length === 0) {
    newPatients = tile("newPatients", "New patients", 0, ["None today"]);
  } else {
    const { need, unknown, checking } = formsCounts(t.newPatients);
    const lines: string[] = [];
    if (checking > 0) lines.push("Checking forms…");
    else if (need > 0)
      lines.push(`${need} still ${need === 1 ? "needs" : "need"} forms`);
    else if (unknown === 0) lines.push("All forms complete");
    if (unknown > 0) lines.push(`${unknown} could not be checked`);
    newPatients = tile(
      "newPatients",
      "New patients",
      t.newPatients.length,
      lines
    );
  }

  let visits: GlanceTile;
  if (t === null) {
    visits = tile("visits", "Approved visits running out", null, []);
  } else if (t.visits.length === 0) {
    visits = tile("visits", "Approved visits running out", 0, ["None today"]);
  } else {
    const { last, oneLeft } = visitCounts(t.visits);
    const lines: string[] = [];
    if (last > 0) lines.push(`${last} on a last visit`);
    if (oneLeft > 0) lines.push(`${oneLeft} with one visit left`);
    visits = tile(
      "visits",
      "Approved visits running out",
      t.visits.length,
      lines
    );
  }

  let herbal: GlanceTile;
  if (reply.herbal === null) {
    herbal = tile("herbal", "Herbal orders open", null, []);
  } else if (reply.herbal.orders.length === 0) {
    herbal = tile("herbal", "Herbal orders open", 0, ["None open"]);
  } else {
    const orders = reply.herbal.orders;
    const { overdue, today, owe } = herbalCounts(orders);
    const lines: string[] = [];
    const due: string[] = [];
    if (overdue > 0) due.push(`${overdue} overdue`);
    if (today > 0) due.push(`${today} due today`);
    if (due.length > 0) lines.push(due.join(" · "));
    if (owe > 0) lines.push(`${owe} owe a balance`);
    herbal = tile("herbal", "Herbal orders open", orders.length, lines);
  }

  let insurance: GlanceTile;
  if (t === null) {
    insurance = tile("insurance", "Without insurance on file", null, []);
  } else if (t.insurance.checking) {
    // No number until the look-ups answer: a 0 here would be an all-clear.
    insurance = {
      key: "insurance",
      name: "Without insurance on file",
      value: "—",
      zero: true,
      lines: ["Checking…"],
    };
  } else {
    const { total, none, unknown } = t.insurance;
    const lines: string[] = [];
    const link = "See it in Appointments";
    // "All on file" only about appointments that were there to check.
    if (total === 0) lines.push("None today");
    else if (none === 0 && unknown === 0) lines.push("All on file");
    if (none > 0) lines.push(link);
    if (unknown > 0) lines.push(`${unknown} could not be checked`);
    insurance = tile("insurance", "Without insurance on file", none, lines);
    if (none > 0) insurance.linkLine = link;
  }

  return [appointments, newPatients, visits, herbal, insurance];
}

// ---- The printed brief (BriefPrint.tsx) ----

// A section's list in two halves for the paper's two columns, in order: the
// split that makes the TALLER half as short as it can be; on a tie the left
// half takes the extra. At least one item goes left when there is any.
// `weight`: an item's printed height (personPrintWeight, orderPrintWeight).
// The page splits the list itself, rather than CSS columns, so the browser
// knows the section's true height when it keeps it on one page.
function bestSplit(weights: number[]): { split: number; taller: number } {
  const total = weights.reduce((sum, w) => sum + w, 0);
  let split = weights.length > 0 ? 1 : 0;
  let taller = weights.length > 0 ? Infinity : 0;
  let left = 0;
  for (let k = 1; k <= weights.length; k++) {
    left += weights[k - 1];
    const tallerHere = Math.max(left, total - left);
    // `<=`: a tie moves the split right, so the left half takes the extra.
    if (tallerHere <= taller) {
      taller = tallerHere;
      split = k;
    }
  }
  return { split, taller };
}

export function twoHalves<T>(
  items: T[],
  weight: (item: T) => number
): [T[], T[]] {
  const { split } = bestSplit(items.map(weight));
  return [items.slice(0, split), items.slice(split)];
}

// ---- How tall a person or an order is on paper ----
//
// Weighed in POINTS of paper (1/72 in), for both kinds alike, against one
// budget that is a real height: what one of the page's two columns holds
// under its section's heading. Points rather than "lines", because the
// paper's lines are not alike — a name is 14.5 pt type, a note 11.5 pt, a
// pill a box with an edge — and a "line" that came to 18 pt in an order
// and 25 pt in a person let a page take six orders when it holds eight.
//
// Each figure is the paper's own type (brief-print.css), checked against
// Chromium's print on 2026-12-09: people and orders printed at half the
// page's width and measured (an order with a five-line note and one row of
// pills 143–146 pt, estimated 151; with two rows 166–170, estimated 175; a
// new patient with a wrapped service line and a pill 86.5, estimated 89).
// What takes a line at half width is counted: a name that wraps, the
// "service · practitioner" line (more than about 38 characters wraps), each
// missing form's name, each visit flag's pill (a long label wraps inside
// its pill), the rows of pills under an order, each line of a note — and a
// note line too long for its box once more for each line it wraps to. The
// figures lean a little high: a block that is really taller than a page is
// cut by the browser through its two columns, while one that is a little
// shorter only leaves white space under it.
const PT = {
  // An item's padding (7 pt above and below) and the rule under it.
  item: 15,
  // One line of a name (14.5 pt type) beside its time (measured 18).
  name: 18,
  // One line of the service line (11 pt; measured 15.2).
  sub: 15.5,
  // One line of 11.5 pt text: a missing form, a line of a note (15.9).
  text: 16,
  // The space above a row of pills, and between two rows.
  pillGap: 4,
  // A pill of one line (11.5 pt bold, its padding and edge; measured
  // 19.4); each more line of a pill (15).
  pill: 20,
  pillLine: 15,
  // A note box's margin above and its padding; between two notes in it.
  noteBox: 14,
  noteGap: 9,
} as const;

// About how many characters fit on one line of each at half the page's
// width (a little under what was seen, so a line near the edge counts as
// two). An emoji counts as one.
const CHARS = {
  personName: 20,
  sub: 38,
  form: 36,
  personNote: 27,
  // Inside a pill, its mark included.
  pill: 24,
  orderName: 25,
  orderNote: 35,
  // A row of the pills under an order's name: the due date and its tags.
  // A pill takes 5 more for its mark, padding and the gap after it.
  orderPills: 36,
} as const;

const length = (text: string) => Array.from(text).length;

// How many printed lines `text` takes at `perLine` characters a line: each
// line of it at least one, a long one more.
function printedLines(text: string, perLine: number): number {
  return text
    .split("\n")
    .reduce(
      (sum, line) => sum + Math.max(1, Math.ceil(length(line) / perLine)),
      0
    );
}

// A pill (or plain words in its place): its mark and words.
const pillHeight = (label: string) =>
  PT.pill + (printedLines(`⚠ ${label}`, CHARS.pill) - 1) * PT.pillLine;

const notesHeight = (notes: string[], perLine: number) =>
  notes.length === 0
    ? 0
    : PT.noteBox +
      notes.reduce((sum, note) => sum + printedLines(note, perLine), 0) *
        PT.text +
      (notes.length - 1) * PT.noteGap;

type PrintedPerson = BriefPerson &
  ({ forms: FormsAnswer } | { flags: VisitFlag[]; internalNotes: string[] });

// A person of New patients or Approved visits: the time and name, the
// service line, the pills (one row each: a visit's flags do not fit side
// by side at half width), then the missing forms or the internal notes.
export function personPrintWeight(row: PrintedPerson): number {
  let h = PT.item + printedLines(row.name, CHARS.personName) * PT.name;
  const sub = serviceLine(row);
  if (sub) h += printedLines(sub, CHARS.sub) * PT.sub;
  if ("forms" in row) {
    h += PT.pillGap + pillHeight(formsLook(row.forms).label);
    if (row.forms.status === "missing") {
      for (const form of row.forms.forms) {
        h += printedLines(form, CHARS.form) * PT.text;
      }
    }
  } else {
    for (const flag of row.flags) {
      h += PT.pillGap + pillHeight(visitLook(flag).label);
    }
    h += notesHeight(row.internalNotes, CHARS.personNote);
  }
  return h;
}

// An order: its name, the rows of pills (the due date — a pill, or plain
// words — and its tags, packed into rows as they wrap), and the task note:
// always printed, or "No note on this task."
export function orderPrintWeight(order: HerbalOrder): number {
  const due = dueLineOnPaper(order);
  const dueIsPill = due.tone === "late" || due.tone === "today";
  const pieces = [
    length(`${due.main} ${due.rest}`.trim()) + (dueIsPill ? 5 : 0),
    ...orderTags(order).map((tag) => length(tag.label) + 5),
  ];
  let rows = 0;
  let room = 0;
  for (const piece of pieces) {
    if (piece <= room) {
      room -= piece;
    } else {
      const lines = Math.ceil(piece / CHARS.orderPills);
      rows += lines;
      room = lines === 1 ? CHARS.orderPills - piece : 0;
    }
  }
  return (
    PT.item +
    printedLines(order.name, CHARS.orderName) * PT.name +
    rows * (PT.pillGap + PT.pill) +
    notesHeight([order.note || NO_TASK_NOTE], CHARS.orderNote)
  );
}

// What one of the page's two columns holds, in the points above: a US
// Letter page (11 in) less the sheet's margins (0.5 in above, 0.7 in
// below — BriefPrint's @page rule) is 705.6 pt, less the section's heading
// over its first block — the title and its rule, the summary (measured
// 51.3) — or the "continued" line over a later block (27.9). Seen: a page
// holds eight orders with five-line notes, four a column (624 pt measured,
// 652 estimated), and fourteen new patients with a wrapped service line
// and a pill, seven a column (605 measured, 623 estimated).
const PAGE_PT = (11 - 0.5 - 0.7) * 72;
const HEADING_PT = 52;
export const PRINT_GROUP_BUDGET = PAGE_PT - HEADING_PT;

// The budget for a section whose heading says more: a kept part's
// sentence (measured 19), a caution (21) — each one line across the page.
export function printBudget(heading: {
  kept: boolean;
  caution: boolean;
}): number {
  return (
    PRINT_GROUP_BUDGET - (heading.kept ? 20 : 0) - (heading.caution ? 22 : 0)
  );
}

// A list longer than a page is printed as consecutive blocks that each fit
// a page, each block in its own two halves — so it reads straight on, page
// after page, instead of as two halves of the whole list. A group closes
// before the item that would make the taller of its two halves (twoHalves)
// taller than the budget; an item taller than the budget is a group by
// itself. A list that fits is ONE group. Order is always kept.
export function pageGroups<T>(
  items: T[],
  weight: (item: T) => number,
  budget: number = PRINT_GROUP_BUDGET
): T[][] {
  const groups: T[][] = [];
  let current: T[] = [];
  let weights: number[] = [];
  for (const item of items) {
    const w = weight(item);
    if (current.length > 0 && bestSplit([...weights, w]).taller > budget) {
      groups.push(current);
      current = [];
      weights = [];
    }
    current.push(item);
    weights.push(w);
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

// The due date on paper, from dueLook — the one place it is decided — so
// the paper and the screen cannot disagree: `main` is the words a warning
// prints in capitals, `rest` what follows them.
//   late   "Overdue" "— was due Fri, Dec 4"
//   today  "Due today" ""
//   plain  "Due Wed, Dec 9" "(in 2 days)"
//   none   "No due date" "(none found in the note)"
export function dueLineOnPaper(order: Pick<HerbalOrder, "due" | "dueInDays">): {
  tone: "late" | "today" | "plain" | "none";
  main: string;
  rest: string;
} {
  const due = dueLook(order);
  switch (due.tone) {
    case "late":
      return { tone: due.tone, main: due.main, rest: `— ${due.sub}` };
    case "today":
      return { tone: due.tone, main: due.main, rest: "" };
    case "plain":
      return { tone: due.tone, main: `Due ${due.main}`, rest: `(${due.sub})` };
    case "none":
      return { tone: due.tone, main: due.main, rest: `(${due.sub})` };
  }
}

// "As of 7:42 am": the time the figures on the paper are from (when the
// brief was read), in clinic time — not when the button was pressed.
export function asOfLine(fetchedAt: string): string {
  return `As of ${clinicTime(Date.parse(fetchedAt))}`;
}

// Under a section kept from an earlier load (mergeBrief), on paper.
export function keptLine(keptFrom: string): string {
  return `This list is from ${clinicTime(Date.parse(keptFrom))}; it could not be updated.`;
}

// A long list's later blocks: "Herbal orders, continued · Mon, Dec 7" —
// the day too, so a loose page is dated in every browser.
export function continuedLine(title: string, day: string): string {
  return `${title}, continued · ${dayWords(day)}`;
}

// Text as a CSS string, quoted: `"` and `\` escaped, line breaks made
// spaces — so nothing in it can end the string or the rule.
export function cssString(text: string): string {
  return `"${text.replace(/[\\"]/g, (c) => `\\${c}`).replace(/[\r\n\f]+/g, " ")}"`;
}

// The foot of every printed page, bottom right (page-margin text, which
// Chrome prints): "Daily Brief · Mon, Dec 7 · Page 2 of 3" — the value of
// the @page rule's `content`.
export function pageFootContent(day: string): string {
  return `${cssString(`Daily Brief · ${dayWords(day)} · Page `)} counter(page) " of " counter(pages)`;
}

// The patients a printed brief names, for its audit row: everyone in New
// patients, Approved visits and Herbal orders who is in our table, once.
export function printedPatientIds(reply: BriefReply): string[] {
  const ids = [
    ...(reply.today?.newPatients ?? []),
    ...(reply.today?.visits ?? []),
    ...(reply.herbal?.orders ?? []),
  ]
    .map((row) => row.patientId)
    .filter((id): id is string => id !== null);
  return [...new Set(ids)];
}
