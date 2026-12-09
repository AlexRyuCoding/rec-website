"use client";
import type { ReactNode } from "react";
import type { HerbalOrder } from "@/lib/brief";
import type { Goal } from "@/lib/brief-goals-server";
import type { BriefPerson, BriefReply } from "@/lib/brief-server";
import { SITE } from "@/lib/site";
import type { PillLook } from "../ui/StatusPill";
import {
  asOfLine,
  clinicTime,
  dueLook,
  EMPTY_LINE,
  formsLook,
  glanceTiles,
  GOAL_PERIOD_WORDS,
  HERBAL_INCOMPLETE,
  herbalSummary,
  NO_TASK_NOTE,
  newPatientsSummary,
  orderTags,
  pageGroups,
  SECTION_LOOK,
  TODAY_INCOMPLETE,
  twoHalves,
  visitLook,
  visitsSummary,
  type SectionKey,
  type ShownBrief,
} from "./brief-look";
import "./brief-print.css";

// The Daily Brief on paper: what is on the screen at this moment, set like
// the front page of a small newspaper for readers who are not at home on a
// screen — large type, plain words, every status spelled out with a mark as
// well as a colour, herbal notes open and a box to tick with a pen. The
// approved look is docs/superpowers/specs/2026-12-08-daily-brief-print-
// mockup.html; its CSS is brief-print.css (classes bp-…).
//
// BriefPanel renders this only while the brief's tab is on show and a brief
// is on screen. On a screen it is display: none; only a print shows it. It
// asks for nothing: every word comes from the brief on screen and from
// brief-look.ts, as the screen's do.

// The page itself: US Letter, and on every sheet the shred line and the
// page count (in browsers that print page-margin boxes, as Chrome does; the
// masthead carries the reminder for the others). Rendered here, not in the
// CSS file, so the page size exists only while the sheet does: printing any
// other tab is exactly as it was.
const PAGE_RULE = `@page {
  size: letter portrait;
  margin: 0.5in 0.55in 0.7in;
  @bottom-left {
    content: "This page names patients. Keep it at the front desk and shred it at the end of the day.";
    font: 600 9pt "Inter Tight", Arial, sans-serif;
    color: #000;
  }
  @bottom-right {
    content: "Page " counter(page) " of " counter(pages);
    font: 600 9pt "Inter Tight", Arial, sans-serif;
    color: #000;
  }
}`;

const PART_NOT_LOADED = "Could not be loaded. See the dashboard.";

// Each section's colour class on paper (the screen's section colours).
const COLOUR: Record<SectionKey, string> = {
  goals: "",
  glance: "bp-c-day",
  newPatients: "bp-c-new",
  visits: "bp-c-visits",
  herbal: "bp-c-herbal",
  insurance: "bp-c-ins",
};

// A YYYY-MM-DD clinic day as "Monday, December 7, 2026" — read as that
// calendar day, so it cannot slip a day in another timezone.
function paperDate(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

// About how many printed lines a note takes in its box in half a sheet:
// enough to balance the two columns, no more. A person's note box is
// narrower (it sits under the name, past the time) than an order's.
const PERSON_NOTE_CHARS = 28;
const ORDER_NOTE_CHARS = 36;
function printedLines(text: string, perLine: number): number {
  return text
    .split("\n")
    .reduce(
      (sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)),
      0
    );
}

// The paper adds only a mark (and capitals for a warning) to the screen's
// own words: a warning "⚠ FORMS MISSING", something to watch "● Owes $120",
// something done "✓ Forms complete". No look: plain words, never a pill —
// unknown is not a warning.
function PaperPill({
  look,
  children,
}: {
  look: PillLook | null;
  children: ReactNode;
}) {
  if (look === null) return <span className="bp-plain">{children}</span>;
  if (look.tone === "open") {
    return (
      <span className="bp-pill bp-warn">
        <span className="bp-mark">⚠</span>
        <span className="bp-upper">{children}</span>
      </span>
    );
  }
  if (look.tone === "waiting") {
    return (
      <span className="bp-pill bp-watch">
        <span className="bp-mark">●</span>
        {children}
      </span>
    );
  }
  if (look.tone === "finished") {
    return (
      <span className="bp-pill bp-ok">
        <span className="bp-mark">✓</span>
        {children}
      </span>
    );
  }
  return <span className="bp-plain">{children}</span>;
}

type Today = NonNullable<BriefReply["today"]>;
type NewPatient = Today["newPatients"][number];
type VisitPerson = Today["visits"][number];

function Person({
  person,
  flags,
  children,
}: {
  person: BriefPerson;
  flags: ReactNode;
  children?: ReactNode;
}) {
  const sub = [person.service, person.practitioner]
    .filter((part): part is string => !!part)
    .join(" · ");
  return (
    <div className="bp-item">
      <div className="bp-who">
        <span className="bp-time">{clinicTime(Date.parse(person.at))}</span>
        <span className="bp-name">{person.name}</span>
      </div>
      {sub && <p className="bp-sub">{sub}</p>}
      <p className="bp-flag">{flags}</p>
      {children}
    </div>
  );
}

function NewPatientItem({ row }: { row: NewPatient }) {
  const forms = formsLook(row.forms);
  return (
    <Person
      person={row}
      flags={<PaperPill look={forms.look}>{forms.label}</PaperPill>}
    >
      {row.forms.status === "missing" && (
        <ul className="bp-say">
          {row.forms.forms.map((form, i) => (
            <li key={i}>{form}</li>
          ))}
        </ul>
      )}
    </Person>
  );
}

function VisitItem({ row }: { row: VisitPerson }) {
  return (
    <Person
      person={row}
      flags={row.flags.map((flag) => {
        const { look, label } = visitLook(flag);
        return (
          <PaperPill key={`${flag.scope}-${flag.kind}`} look={look}>
            {label}
          </PaperPill>
        );
      })}
    >
      {row.internalNotes.length > 0 && (
        <div className="bp-note">
          {row.internalNotes.map((note, i) => (
            <p key={i}>{note}</p>
          ))}
        </div>
      )}
    </Person>
  );
}

function Due({ order }: { order: HerbalOrder }) {
  const due = dueLook(order);
  if (due.tone === "late") {
    return (
      <span className="bp-pill bp-warn">
        <span className="bp-mark">⚠</span>
        <span className="bp-upper">{due.main}</span> — {due.sub}
      </span>
    );
  }
  if (due.tone === "today") {
    return (
      <span className="bp-pill bp-today">
        <span className="bp-mark">●</span>
        <span className="bp-upper">{due.main}</span>
      </span>
    );
  }
  // A plain day says it is the day the order is due.
  return (
    <span>
      {order.due !== null ? `Due ${due.main}` : due.main} ({due.sub})
    </span>
  );
}

function OrderItem({ order }: { order: HerbalOrder }) {
  return (
    <div className="bp-order">
      <span className="bp-box" />
      <div>
        <div className="bp-name">{order.name}</div>
        <p className="bp-due">
          <Due order={order} />
          {orderTags(order).map((tag) => (
            <PaperPill key={tag.label} look={tag.look}>
              {tag.label}
            </PaperPill>
          ))}
        </p>
        <p className="bp-note">{order.note || NO_TASK_NOTE}</p>
      </div>
    </div>
  );
}

// Estimated printed heights (≈ lines), to balance the two columns and to
// cut a long list into page-sized blocks.
const newPatientWeight = (row: NewPatient) =>
  3 + (row.forms.status === "missing" ? row.forms.forms.length : 0);
const visitWeight = (row: VisitPerson) =>
  3 +
  row.internalNotes.reduce(
    (sum, note) => sum + printedLines(note, PERSON_NOTE_CHARS),
    0
  );
const orderWeight = (order: HerbalOrder) =>
  3 + (order.note ? printedLines(order.note, ORDER_NOTE_CHARS) : 1);

// A list in the paper's two columns: two real halves, so the browser knows
// the block's true height (see brief-print.css). A list longer than a page
// comes as several groups (pageGroups): each is a block of its own, with its
// own two halves, so the list reads straight on from page to page; every
// block after the first says whose list it continues.
function Blocks<T>({
  groups,
  weight,
  render,
  title,
}: {
  groups: T[][];
  weight: (item: T) => number;
  render: (item: T) => ReactNode;
  title: string;
}) {
  const halves = (items: T[]) => {
    const [first, second] = twoHalves(items, weight);
    return (
      <div className="bp-items">
        <div className="bp-half">{first.map(render)}</div>
        <div className="bp-half">{second.map(render)}</div>
      </div>
    );
  };
  if (groups.length <= 1) return halves(groups[0] ?? []);
  return groups.map((group, i) => (
    <div key={i} className="bp-block">
      {i > 0 && <p className="bp-continued">{title}, continued</p>}
      {halves(group)}
    </div>
  ));
}

// One section: its emoji and title, its summary, then the list — or the
// screen's empty line, or "Could not be loaded" when its part is null.
function Story({
  section,
  title,
  summary,
  keptFrom,
  loaded,
  empty,
  caution,
  whole,
  children,
}: {
  section: SectionKey;
  title: string;
  summary: string;
  keptFrom: string | null;
  loaded: boolean;
  empty: string | null;
  caution?: string;
  // One page-sized block (or none): the section is kept whole on a page. A
  // longer one may break between its blocks.
  whole: boolean;
  children?: ReactNode;
}) {
  const look = SECTION_LOOK[section];
  return (
    <section
      className={`bp-story ${whole ? "bp-story-whole" : ""} ${COLOUR[section]}`}
    >
      <h2 className="bp-serif">
        <span className="bp-emoji" aria-hidden="true">
          {look.emoji}
        </span>
        {title}
      </h2>
      {loaded && summary && <p className="bp-deck">{summary}</p>}
      {loaded && keptFrom !== null && (
        <p className="bp-kept">From {clinicTime(Date.parse(keptFrom))}.</p>
      )}
      {loaded && caution && <p className="bp-deck">{caution}</p>}
      {!loaded ? (
        <p className="bp-empty">{PART_NOT_LOADED}</p>
      ) : empty !== null ? (
        <p className="bp-empty">{empty}</p>
      ) : (
        children
      )}
    </section>
  );
}

export default function BriefPrint({
  shown,
  goals,
}: {
  shown: ShownBrief;
  goals: Goal[] | null;
}) {
  const { reply, todayFrom, herbalFrom } = shown;
  const today = reply.today;
  const herbal = reply.herbal;
  const newPatients = today?.newPatients ?? [];
  const visits = today?.visits ?? [];
  const orders = herbal?.orders ?? [];
  const newPatientGroups = pageGroups(newPatients, newPatientWeight);
  const visitGroups = pageGroups(visits, visitWeight);
  const orderGroups = pageGroups(orders, orderWeight);
  const titles = {
    newPatients: `${SECTION_LOOK.newPatients.title} today`,
    visits: SECTION_LOOK.visits.title,
    herbal: SECTION_LOOK.herbal.title,
  };

  return (
    <div className="bp-sheet">
      <style>{PAGE_RULE}</style>

      <div className="bp-top">
        {/* Not a <header>: the site's print rules hide every header
            (globals.css, for the printed privacy notice). */}
        <div className="bp-masthead">
          <div className="bp-over">
            <span>{SITE.name}</span>
            <span>For staff only · shred at the end of the day</span>
            <span>{asOfLine(reply.fetchedAt)}</span>
          </div>
          <h1 className="bp-serif">The Daily Brief</h1>
          <div className="bp-date">{paperDate(reply.day)}</div>
        </div>

        {goals !== null && (
          <section className="bp-goals" aria-label="Goals">
            {goals.map((goal) => (
              <div key={goal.period} className="bp-goal">
                <span className="bp-kicker">
                  Goal · {GOAL_PERIOD_WORDS[goal.period]}
                </span>
                {goal.text ? (
                  <p className="bp-serif">{goal.text}</p>
                ) : (
                  <p className="bp-none">No goal written.</p>
                )}
              </div>
            ))}
          </section>
        )}

        <section className="bp-numbers" aria-label="Today in numbers">
          {glanceTiles(reply).map((tile) => (
            <div
              key={tile.key}
              className={`bp-num ${COLOUR[tile.key]} ${tile.zero ? "bp-zero" : ""}`}
            >
              <b>{tile.value}</b>
              <span>{tile.name}</span>
              {tile.lines.map((line) => (
                <small key={line}>{line}</small>
              ))}
            </div>
          ))}
        </section>
        {today && !today.complete && (
          <p className="bp-caution">{TODAY_INCOMPLETE}</p>
        )}
      </div>

      <div className="bp-stories">
        <Story
          section="newPatients"
          title={titles.newPatients}
          summary={newPatientsSummary(newPatients)}
          keptFrom={todayFrom}
          loaded={today !== null}
          empty={newPatients.length === 0 ? EMPTY_LINE.newPatients : null}
          whole={newPatientGroups.length <= 1}
        >
          <Blocks
            groups={newPatientGroups}
            weight={newPatientWeight}
            render={(row) => <NewPatientItem key={row.id} row={row} />}
            title={titles.newPatients}
          />
        </Story>

        <Story
          section="visits"
          title={titles.visits}
          summary={visitsSummary(visits)}
          keptFrom={todayFrom}
          loaded={today !== null}
          empty={visits.length === 0 ? EMPTY_LINE.visits : null}
          whole={visitGroups.length <= 1}
        >
          <Blocks
            groups={visitGroups}
            weight={visitWeight}
            render={(row) => <VisitItem key={row.id} row={row} />}
            title={titles.visits}
          />
        </Story>

        <Story
          section="herbal"
          title={titles.herbal}
          summary={herbalSummary(orders)}
          keptFrom={herbalFrom}
          loaded={herbal !== null}
          // An incomplete list with no order read says that, never "none
          // open" — as on the screen.
          empty={
            orders.length === 0 && herbal?.complete !== false
              ? EMPTY_LINE.herbal
              : null
          }
          caution={herbal && !herbal.complete ? HERBAL_INCOMPLETE : undefined}
          whole={orderGroups.length <= 1}
        >
          {orders.length > 0 && (
            <Blocks
              groups={orderGroups}
              weight={orderWeight}
              render={(order) => <OrderItem key={order.id} order={order} />}
              title={titles.herbal}
            />
          )}
        </Story>
      </div>
    </div>
  );
}
