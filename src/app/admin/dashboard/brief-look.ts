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
import type { BriefReply } from "@/lib/brief-server";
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
function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function dueLook(order: Pick<HerbalOrder, "due" | "dueInDays">): {
  main: string;
  sub: string;
  tone: "late" | "today" | "plain";
} {
  const { due, dueInDays: n } = order;
  if (due === null || n === null) {
    return {
      main: "No due date",
      sub: "none found in the note",
      tone: "plain",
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

// "not changed this month" on the screen; "Goal · this month" on paper.
export const GOAL_PERIOD_WORDS: Record<Goal["period"], string> = {
  month: "this month",
  week: "this week",
  day: "today",
};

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
  return { need, unknown };
}

export function newPatientsSummary(rows: { forms: FormsAnswer }[]): string {
  if (rows.length === 0) return "";
  const { need, unknown } = formsCounts(rows);
  const parts = [`${rows.length} today`];
  if (need > 0)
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
    const { need, unknown } = formsCounts(t.newPatients);
    const lines: string[] = [];
    if (need > 0)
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
// `weight`: an estimate of an item's printed height, enough to balance the
// columns. The page splits the list itself, rather than CSS columns, so the
// browser knows the section's true height when it keeps it on one page.
export function twoHalves<T>(
  items: T[],
  weight: (item: T) => number
): [T[], T[]] {
  const weights = items.map(weight);
  const total = weights.reduce((sum, w) => sum + w, 0);
  let split = items.length > 0 ? 1 : 0;
  let tallest = Infinity;
  let left = 0;
  for (let k = 1; k <= items.length; k++) {
    left += weights[k - 1];
    const taller = Math.max(left, total - left);
    // `<=`: a tie moves the split right, so the left half takes the extra.
    if (taller <= tallest) {
      tallest = taller;
      split = k;
    }
  }
  return [items.slice(0, split), items.slice(split)];
}

// About what fits on one printed page, in the same units as the weights
// (≈ printed lines), both halves together.
export const PRINT_GROUP_BUDGET = 48;

// A list longer than a page is printed as consecutive blocks that each fit
// a page, each block in its own two halves — so it reads straight on, page
// after page, instead of as two halves of the whole list. A group closes
// before the item that would take it over the budget; an item heavier than
// the budget is a group by itself. A list within the budget is ONE group.
// Order is always kept.
export function pageGroups<T>(
  items: T[],
  weight: (item: T) => number,
  budget: number = PRINT_GROUP_BUDGET
): T[][] {
  const groups: T[][] = [];
  let current: T[] = [];
  let used = 0;
  for (const item of items) {
    const w = weight(item);
    if (current.length > 0 && used + w > budget) {
      groups.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += w;
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

// "As of 7:42 am": the time the figures on the paper are from (when the
// brief was read), in clinic time — not when the button was pressed.
export function asOfLine(fetchedAt: string): string {
  return `As of ${clinicTime(Date.parse(fetchedAt))}`;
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
