// The printed sheet, rendered to markup (react-dom/server): what the paper
// says when a part is down, kept, empty or long. The layout itself is seen
// in a browser's print (CLAUDE.md, "On paper"); this holds the words.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { HerbalOrder } from "@/lib/brief";
import type { Goal } from "@/lib/brief-goals-server";
import type { BriefReply } from "@/lib/brief-server";
import BriefPrint from "./BriefPrint";
import { EMPTY_LINE, type ShownBrief } from "./brief-look";

const DAY = "2026-12-07";
const AT = (h: number, m: number) =>
  new Date(Date.UTC(2026, 11, 7, h + 8, m)).toISOString();

const order = (i: number, over: Partial<HerbalOrder> = {}): HerbalOrder => ({
  id: `t${i}`,
  patientId: null,
  pbClientId: null,
  name: `Grace Liu${i}`,
  note: "Date Ordered: MON 11/30/26\nFull Med - Powder\nPaid: $120\nBalance: $120\nDue: FRI 12/04/26",
  due: "2026-12-12",
  dueInDays: 5,
  owesCents: null,
  receiptSigned: false,
  ...over,
});

function reply(over: Partial<BriefReply> = {}): BriefReply {
  return {
    day: DAY,
    fetchedAt: AT(8, 15),
    today: {
      glance: {
        count: 3,
        firstAt: AT(9, 0),
        lastAt: AT(14, 0),
        byPractitioner: [{ name: "Dr. Ryu", count: 3 }],
      },
      cancelled: 0,
      complete: true,
      newPatients: [
        {
          id: "s1",
          at: AT(9, 0),
          patientId: null,
          name: "Omar Fields",
          service: "Initial Visit",
          practitioner: "Dr. Park",
          forms: { status: "unknown" },
        },
      ],
      visits: [],
      insurance: { total: 0, none: 0, unknown: 0 },
    },
    herbal: { orders: [order(1)], complete: true },
    ...over,
  };
}

const goals: Goal[] = [
  { period: "month", text: "Book two visits.", updatedAt: null, stale: false },
  { period: "week", text: "", updatedAt: null, stale: false },
  { period: "day", text: "Start on time.", updatedAt: null, stale: false },
];

const paper = (
  shown: Partial<ShownBrief> & { reply: BriefReply },
  g: Goal[] | null = goals
) =>
  renderToStaticMarkup(
    <BriefPrint
      shown={{ todayFrom: null, herbalFrom: null, ...shown }}
      goals={g}
    />
  );

// The words a reader sees, tags taken out.
const words = (html: string) =>
  html
    .replace(/<style>[\s\S]*?<\/style>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

describe("the printed brief", () => {
  it("today not loaded: its sections say so, its tiles are dashes", () => {
    const html = paper({ reply: reply({ today: null }) });
    const text = words(html);
    expect(
      text.match(/Could not be loaded\. See the dashboard\./g)
    ).toHaveLength(2);
    // Four tiles of today's part: "—" and "Could not be loaded".
    expect(html.match(/<b>—<\/b>/g)).toHaveLength(4);
    expect(text).toContain("Grace Liu1");
  });

  it("a kept part prints its sentence", () => {
    const text = words(
      paper({ reply: reply(), herbalFrom: AT(7, 42), todayFrom: null })
    );
    expect(text).toContain(
      "This list is from 7:42 am; it could not be updated."
    );
    expect(text).toContain("As of 8:15 am");
    expect(text.match(/This list is from/g)).toHaveLength(1);
  });

  it("an empty day prints each section's empty line", () => {
    const empty = reply({
      herbal: { orders: [], complete: true },
    });
    empty.today!.newPatients = [];
    const text = words(paper({ reply: empty }));
    for (const line of Object.values(EMPTY_LINE)) expect(text).toContain(line);
  });

  it("goals that failed print the goals line; loaded goals print as saved", () => {
    expect(words(paper({ reply: reply() }, null))).toContain(
      "The goals could not be loaded. See the dashboard."
    );
    const text = words(paper({ reply: reply() }));
    expect(text).toContain("Book two visits.");
    expect(text).toContain("No goal written.");
    expect(text).not.toContain("could not be loaded. See");
  });

  it("forms that could not be checked are plain words, never a warning", () => {
    const html = paper({ reply: reply() });
    expect(words(html)).toContain("Forms: could not check");
    const omar = html.slice(html.indexOf("Omar Fields"));
    const item = omar.slice(0, omar.indexOf("</div></div>"));
    expect(item).not.toContain("⚠");
    expect(item).not.toContain("bp-warn");
  });

  it("an incomplete day is a caution with the warning mark", () => {
    const r = reply();
    r.today!.complete = false;
    expect(words(paper({ reply: r }))).toContain(
      "⚠ Today has more appointments than could be read."
    );
  });

  it("7 herbal orders print as one block, with no 'continued' heading", () => {
    const orders = Array.from({ length: 7 }, (_, i) => order(i));
    const html = paper({
      reply: reply({ herbal: { orders, complete: true } }),
    });
    expect(words(html)).not.toMatch(/continued/i);
    for (let i = 0; i < 7; i++) expect(html).toContain(`Grace Liu${i}`);
  });

  it("a long list's later blocks say whose list they continue, and the day", () => {
    const orders = Array.from({ length: 12 }, (_, i) => order(i));
    const text = words(
      paper({ reply: reply({ herbal: { orders, complete: true } }) })
    );
    expect(text.match(/Herbal orders, continued · Mon, Dec 7/g)).toHaveLength(
      1
    );
  });

  it("the due date in words: never 'Due No due date'", () => {
    const text = words(
      paper({
        reply: reply({
          herbal: {
            orders: [order(1, { due: null, dueInDays: null, note: null })],
            complete: true,
          },
        }),
      })
    );
    expect(text).toContain("No due date (none found in the note)");
    expect(text).not.toContain("Due No due date");
    expect(text).toContain("No note on this task.");
  });

  it("the page's foot names the day, in fonts every computer has", () => {
    const html = paper({ reply: reply() });
    expect(html).toContain(
      'content: "Daily Brief · Mon, Dec 7 · Page " counter(page) " of " counter(pages);'
    );
    expect(html).not.toContain("Inter Tight");
  });

  it("has no <header> (the site's print rules hide every header)", () => {
    expect(paper({ reply: reply() })).not.toMatch(/<header[\s>]/);
  });
});
