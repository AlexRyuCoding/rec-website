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
  continuedLine,
  dayTitle,
  dueLineOnPaper,
  EMPTY_LINE,
  formsLook,
  glanceTiles,
  GOAL_PERIOD_WORDS,
  GOALS_NOT_LOADED,
  HERBAL_INCOMPLETE,
  herbalEmptyLine,
  herbalSummary,
  keptLine,
  NO_TASK_NOTE,
  newPatientsSummary,
  orderPrintWeight,
  orderTags,
  pageFootContent,
  pageGroups,
  personPrintWeight,
  printBudget,
  SECTION_LOOK,
  serviceLine,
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

// The page itself: US Letter, and on every sheet the shred line and, to
// the right, "Daily Brief · Mon, Dec 7 · Page 2 of 3", so a loose page 2
// is still dated (page-margin text, which Chrome prints; Safari and
// Firefox print none — there a later page is dated by its "continued"
// headings). Rendered here, not in the CSS file, so the page size exists
// only while the sheet does: printing any other tab is exactly as it was.
// It is an inline <style>: the content-security policy's `style-src
// 'unsafe-inline'` (next.config.js) is what lets it apply. The page-margin
// boxes cannot use the page's fonts (next/font names them by a hash), so
// they name fonts every computer has.
function pageRule(day: string): string {
  return `@page {
  size: letter portrait;
  margin: 0.5in 0.55in 0.7in;
  @bottom-left {
    content: "This page names patients. Keep it at the front desk and shred it at the end of the day.";
    font: 600 9pt Arial, Helvetica, sans-serif;
    color: #000;
  }
  @bottom-right {
    content: ${pageFootContent(day)};
    font: 600 9pt Arial, Helvetica, sans-serif;
    color: #000;
  }
}`;
}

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
  const sub = serviceLine(person);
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

// The due date: a warning "⚠ OVERDUE — was due Fri, Dec 4", "● DUE TODAY"
// in blue, or plain words — "Due Wed, Dec 9 (in 2 days)", "No due date
// (none found in the note)". The words and the tone are dueLineOnPaper's.
function Due({ order }: { order: HerbalOrder }) {
  const due = dueLineOnPaper(order);
  if (due.tone === "late") {
    return (
      <span className="bp-pill bp-warn">
        <span className="bp-mark">⚠</span>
        <span className="bp-upper">{due.main}</span> {due.rest}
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
  return (
    <span>
      {due.main} {due.rest}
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

// A list in the paper's two columns: two real halves, so the browser knows
// the block's true height (see brief-print.css).
function Halves<T>({
  items,
  weight,
  render,
}: {
  items: T[];
  weight: (item: T) => number;
  render: (item: T) => ReactNode;
}) {
  const [first, second] = twoHalves(items, weight);
  return (
    <div className="bp-items">
      <div className="bp-half">{first.map(render)}</div>
      <div className="bp-half">{second.map(render)}</div>
    </div>
  );
}

// A list longer than a page comes as several groups (pageGroups), each
// printed as a block of its own with its own two halves, so the list reads
// straight on from page to page. `budget`: what a column holds under the
// section's heading (printBudget).
function listBlocks<T>(
  items: T[],
  weight: (item: T) => number,
  render: (item: T) => ReactNode,
  budget: number
): ReactNode[] {
  return pageGroups(items, weight, budget).map((group, i) => (
    <Halves key={i} items={group} weight={weight} render={render} />
  ));
}

// The warning mark and colour, as a caution banner on the screen.
function Caution({ children }: { children: ReactNode }) {
  return (
    <p className="bp-caution">
      <span className="bp-mark">⚠</span>
      {children}
    </p>
  );
}

// One section: its emoji and title, its summary, then the list — or the
// screen's empty line, or "Could not be loaded" when its part is null.
// Every block is kept whole on a page (break-inside: avoid), and the title
// and summary are INSIDE the first block, so they are never left at the
// foot of a page without it in any browser (Safari and Firefox do not keep
// a heading with what follows it). Every block after the first is headed
// "Herbal orders, continued · Mon, Dec 7".
function Story({
  section,
  title,
  day,
  summary,
  keptFrom,
  loaded,
  empty,
  caution,
  blocks,
}: {
  section: SectionKey;
  title: string;
  day: string;
  summary: string;
  keptFrom: string | null;
  loaded: boolean;
  empty: string | null;
  caution?: string;
  // The list's page-sized blocks (none for an empty list).
  blocks: ReactNode[];
}) {
  const look = SECTION_LOOK[section];
  const [first, ...rest] = loaded && empty === null ? blocks : [];
  return (
    <section className={`bp-story ${COLOUR[section]}`}>
      <div className="bp-block">
        <h2 className="bp-serif">
          <span className="bp-emoji" aria-hidden="true">
            {look.emoji}
          </span>
          {title}
        </h2>
        {loaded && summary && <p className="bp-deck">{summary}</p>}
        {loaded && keptFrom !== null && (
          <p className="bp-kept">{keptLine(keptFrom)}</p>
        )}
        {loaded && caution && <Caution>{caution}</Caution>}
        {!loaded ? (
          <p className="bp-empty">{PART_NOT_LOADED}</p>
        ) : empty !== null ? (
          <p className="bp-empty">{empty}</p>
        ) : (
          first
        )}
      </div>
      {rest.map((block, i) => (
        <div key={i} className="bp-block">
          <p className="bp-continued">{continuedLine(title, day)}</p>
          {block}
        </div>
      ))}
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
  const herbalCaution =
    herbal && !herbal.complete ? HERBAL_INCOMPLETE : undefined;
  const titles = {
    newPatients: `${SECTION_LOOK.newPatients.title} today`,
    visits: SECTION_LOOK.visits.title,
    herbal: SECTION_LOOK.herbal.title,
  };

  return (
    <div className="bp-sheet">
      <style>{pageRule(reply.day)}</style>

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
          <div className="bp-date">{dayTitle(reply.day, true)}</div>
        </div>

        {/* The goals as saved — never a half-typed edit; a read that
            failed says so, as the screen does. */}
        {goals === null ? (
          <p className="bp-goals-failed">
            {GOALS_NOT_LOADED} See the dashboard.
          </p>
        ) : (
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
        {today && !today.complete && <Caution>{TODAY_INCOMPLETE}</Caution>}
      </div>

      <div className="bp-stories">
        <Story
          section="newPatients"
          title={titles.newPatients}
          day={reply.day}
          summary={newPatientsSummary(newPatients)}
          keptFrom={todayFrom}
          loaded={today !== null}
          empty={newPatients.length === 0 ? EMPTY_LINE.newPatients : null}
          blocks={listBlocks(
            newPatients,
            personPrintWeight,
            (row) => (
              <NewPatientItem key={row.id} row={row} />
            ),
            printBudget({ kept: todayFrom !== null, caution: false })
          )}
        />

        <Story
          section="visits"
          title={titles.visits}
          day={reply.day}
          summary={visitsSummary(visits)}
          keptFrom={todayFrom}
          loaded={today !== null}
          empty={visits.length === 0 ? EMPTY_LINE.visits : null}
          blocks={listBlocks(
            visits,
            personPrintWeight,
            (row) => (
              <VisitItem key={row.id} row={row} />
            ),
            printBudget({ kept: todayFrom !== null, caution: false })
          )}
        />

        <Story
          section="herbal"
          title={titles.herbal}
          day={reply.day}
          summary={herbalSummary(orders)}
          keptFrom={herbalFrom}
          loaded={herbal !== null}
          // An incomplete list with no order read says that, never "none
          // open" — as on the screen.
          empty={herbalEmptyLine(herbal)}
          caution={herbalCaution}
          blocks={listBlocks(
            orders,
            orderPrintWeight,
            (order) => (
              <OrderItem key={order.id} order={order} />
            ),
            printBudget({ kept: herbalFrom !== null, caution: !!herbalCaution })
          )}
        />
      </div>
    </div>
  );
}
