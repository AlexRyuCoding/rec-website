import { describe, expect, it } from "vitest";
import type { BriefReply } from "@/lib/brief-server";
import type { FormsAnswer, HerbalOrder, VisitFlag } from "@/lib/brief";
import type { Goal } from "@/lib/brief-goals-server";
import type { PillLook } from "../ui/StatusPill";
import {
  REFRESH_MS,
  REFRESH_REST_MS,
  SECTION_LOOK,
  asOfLine,
  dueLook,
  formsLook,
  glanceTiles,
  goalChangedLine,
  goalLengthLine,
  herbalSummary,
  mergeBrief,
  newPatientsSummary,
  orderTags,
  pageGroups,
  PRINT_GROUP_BUDGET,
  printedPatientIds,
  twoHalves,
  visitLook,
  visitsSummary,
  type SectionKey,
  type ShownBrief,
} from "./brief-look";

const flag = (
  scope: VisitFlag["scope"],
  kind: VisitFlag["kind"],
  used: number,
  approved: number
): VisitFlag => ({ scope, kind, used, approved });

const order = (over: Partial<HerbalOrder> = {}): HerbalOrder => ({
  id: "t1",
  patientId: null,
  pbClientId: null,
  name: "Ann L.",
  note: null,
  due: "2026-12-07",
  dueInDays: 0,
  owesCents: null,
  receiptSigned: false,
  ...over,
});

const forms = (status: FormsAnswer["status"]): { forms: FormsAnswer } => ({
  forms:
    status === "missing"
      ? { status, forms: ["Intake"] }
      : ({ status } as FormsAnswer),
});

describe("SECTION_LOOK", () => {
  it("pins the table", () => {
    expect(SECTION_LOOK.goals).toEqual({
      emoji: "🎯",
      title: "Goals",
      tint: "bg-ui-st-complete-bg",
      edge: "ui-edge-complete",
    });
    expect(SECTION_LOOK.glance).toMatchObject({
      emoji: "📅",
      title: "Today at a glance",
      tint: "bg-ui-st-doctor-bg",
      edge: "ui-edge-doctor",
    });
    expect(SECTION_LOOK.newPatients).toMatchObject({
      emoji: "👋",
      title: "New patients",
      tint: "bg-ui-st-called-bg",
      edge: "ui-edge-called",
    });
    expect(SECTION_LOOK.visits).toMatchObject({
      emoji: "⏳",
      title: "Approved visits running out",
      tint: "bg-ui-st-waiting-bg",
      edge: "ui-edge-waiting",
    });
    expect(SECTION_LOOK.herbal).toMatchObject({
      emoji: "🌿",
      title: "Herbal orders",
      tint: "bg-ui-st-in-use-bg",
      edge: "ui-edge-in-use",
    });
    expect(SECTION_LOOK.insurance).toMatchObject({
      emoji: "🏥",
      title: "Without insurance on file",
      tint: "bg-ui-st-next-bg",
      edge: "ui-edge-next",
    });
  });
  it("has six different tints, edges and emoji", () => {
    const all = Object.values(SECTION_LOOK);
    expect(all).toHaveLength(6);
    for (const k of ["tint", "edge", "emoji"] as const) {
      expect(new Set(all.map((s) => s[k])).size).toBe(6);
    }
  });
});

describe("formsLook", () => {
  it("complete", () => {
    expect(formsLook({ status: "complete" })).toEqual({
      look: { tone: "finished", mark: "check" },
      label: "Forms complete",
    });
  });
  it("missing", () => {
    expect(formsLook({ status: "missing", forms: ["x"] })).toEqual({
      look: { tone: "open", mark: "alert" },
      label: "Forms missing",
    });
  });
  it("none sent", () => {
    expect(formsLook({ status: "none_sent" })).toEqual({
      look: { tone: "open", mark: "alert" },
      label: "No forms sent",
    });
  });
  it("unknown is plain text, never a pill", () => {
    expect(formsLook({ status: "unknown" })).toEqual({
      look: null,
      label: "Forms: could not check",
    });
  });
});

describe("visitLook", () => {
  const cases: [VisitFlag, string, string, string][] = [
    [
      flag("approval", "last", 12, 12),
      "open",
      "alert",
      "Last approved visit · 12 of 12",
    ],
    [
      flag("approval", "one_left", 4, 5),
      "waiting",
      "dot",
      "One visit left · 4 of 5",
    ],
    [
      flag("approval", "over", 6, 5),
      "open",
      "alert",
      "Over the approved count · 6 of 5",
    ],
    [
      flag("year", "last", 24, 24),
      "open",
      "alert",
      "Last visit of the year · 24 of 24",
    ],
    [
      flag("year", "one_left", 23, 24),
      "waiting",
      "dot",
      "One visit left in the year · 23 of 24",
    ],
    [
      flag("year", "over", 25, 24),
      "open",
      "alert",
      "Over the year's count · 25 of 24",
    ],
    [
      flag("month", "last", 2, 2),
      "open",
      "alert",
      "Last visit of the month · 2 of 2",
    ],
    [
      flag("month", "over", 3, 2),
      "open",
      "alert",
      "Over the month's count · 3 of 2",
    ],
  ];
  it.each(cases)("%j", (f, tone, mark, label) => {
    expect(visitLook(f)).toEqual({ look: { tone, mark }, label });
  });
  it("only the warnings are open + alert — every look the brief can show, listed", () => {
    const WARN: PillLook = { tone: "open", mark: "alert" };
    const SOON: PillLook = { tone: "waiting", mark: "dot" };
    const DONE: PillLook = { tone: "finished", mark: "check" };
    // Every scope × kind that can occur, every forms answer, both order tags.
    const all: [string, PillLook | null, PillLook | null][] = [
      ["approval last", visitLook(flag("approval", "last", 5, 5)).look, WARN],
      [
        "approval one_left",
        visitLook(flag("approval", "one_left", 4, 5)).look,
        SOON,
      ],
      ["approval over", visitLook(flag("approval", "over", 6, 5)).look, WARN],
      ["year last", visitLook(flag("year", "last", 24, 24)).look, WARN],
      ["year one_left", visitLook(flag("year", "one_left", 23, 24)).look, SOON],
      ["year over", visitLook(flag("year", "over", 25, 24)).look, WARN],
      ["month last", visitLook(flag("month", "last", 2, 2)).look, WARN],
      ["month over", visitLook(flag("month", "over", 3, 2)).look, WARN],
      ["forms complete", formsLook({ status: "complete" }).look, DONE],
      [
        "forms missing",
        formsLook({ status: "missing", forms: ["x"] }).look,
        WARN,
      ],
      ["none sent", formsLook({ status: "none_sent" }).look, WARN],
      ["forms unknown", formsLook({ status: "unknown" }).look, null],
      [
        "owes",
        orderTags(order({ owesCents: 100 })).find((t) =>
          t.label.startsWith("Owes")
        )!.look,
        SOON,
      ],
      [
        "receipt signed",
        orderTags(order({ receiptSigned: true })).find(
          (t) => t.label === "Receipt signed"
        )!.look,
        DONE,
      ],
    ];
    for (const [name, look, expected] of all) {
      expect(look, name).toEqual(expected);
    }
    const warnings = all
      .filter(([, look]) => look?.tone === "open" && look.mark === "alert")
      .map(([name]) => name)
      .sort();
    expect(warnings).toEqual(
      [
        "forms missing",
        "none sent",
        "approval last",
        "approval over",
        "year last",
        "year over",
        "month last",
        "month over",
      ].sort()
    );
  });
});

describe("dueLook", () => {
  it("overdue", () => {
    expect(dueLook({ due: "2026-12-04", dueInDays: -3 })).toEqual({
      main: "Overdue",
      sub: "was due Fri, Dec 4",
      tone: "late",
    });
  });
  it("today", () => {
    expect(dueLook({ due: "2026-12-07", dueInDays: 0 })).toEqual({
      main: "Due today",
      sub: "Mon, Dec 7",
      tone: "today",
    });
  });
  it("tomorrow", () => {
    expect(dueLook({ due: "2026-12-08", dueInDays: 1 })).toEqual({
      main: "Tue, Dec 8",
      sub: "tomorrow",
      tone: "plain",
    });
  });
  it("later", () => {
    expect(dueLook({ due: "2026-12-09", dueInDays: 2 })).toEqual({
      main: "Wed, Dec 9",
      sub: "in 2 days",
      tone: "plain",
    });
  });
  it("none", () => {
    expect(dueLook({ due: null, dueInDays: null })).toEqual({
      main: "No due date",
      sub: "none found in the note",
      tone: "plain",
    });
  });
});

describe("orderTags", () => {
  it("owes and receipt", () => {
    expect(orderTags(order({ owesCents: 12000, receiptSigned: true }))).toEqual(
      [
        { look: { tone: "waiting", mark: "dot" }, label: "Owes $120" },
        { look: { tone: "finished", mark: "check" }, label: "Receipt signed" },
      ]
    );
  });
  it("neither", () => {
    expect(orderTags(order())).toEqual([]);
  });
  it("only a receipt", () => {
    expect(orderTags(order({ receiptSigned: true }))).toHaveLength(1);
  });
});

describe("goalChangedLine", () => {
  // 2026-12-08 07:45 in Los Angeles (UTC-8)
  const now = Date.parse("2026-12-08T15:45:00Z");
  const goal = (over: Partial<Goal>): Goal => ({
    period: "week",
    text: "x",
    updatedAt: null,
    stale: false,
    ...over,
  });
  it("never changed", () => {
    expect(goalChangedLine(goal({}), now)).toBe("");
  });
  it("changed today", () => {
    expect(
      goalChangedLine(goal({ updatedAt: "2026-12-08T15:31:00Z" }), now)
    ).toBe("Changed today, 7:31 am");
  });
  it("changed earlier", () => {
    expect(
      goalChangedLine(goal({ updatedAt: "2026-12-01T20:00:00Z" }), now)
    ).toBe("Changed Tue, Dec 1");
  });
  it("stale, by period", () => {
    const u = "2026-12-01T20:00:00Z";
    expect(
      goalChangedLine(goal({ updatedAt: u, stale: true, period: "month" }), now)
    ).toBe("Changed Tue, Dec 1 · not changed this month");
    expect(
      goalChangedLine(goal({ updatedAt: u, stale: true, period: "week" }), now)
    ).toBe("Changed Tue, Dec 1 · not changed this week");
    expect(
      goalChangedLine(goal({ updatedAt: u, stale: true, period: "day" }), now)
    ).toBe("Changed Tue, Dec 1 · not changed today");
  });
  it("uses the clinic's day when the server is in UTC late in the evening", () => {
    // 2026-12-09 03:30 UTC = Dec 8, 7:30 pm in Los Angeles
    const late = Date.parse("2026-12-09T03:30:00Z");
    expect(
      goalChangedLine(goal({ updatedAt: "2026-12-09T03:00:00Z" }), late)
    ).toBe("Changed today, 7:00 pm");
    expect(
      goalChangedLine(
        goal({ updatedAt: "2026-12-09T03:00:00Z" }),
        late + 6 * 3600_000
      )
    ).toBe("Changed Tue, Dec 8");
  });
});

describe("goalLengthLine", () => {
  it("says nothing until 450 characters, then how many are left", () => {
    expect(goalLengthLine(0)).toBe("");
    expect(goalLengthLine(449)).toBe("");
    expect(goalLengthLine(450)).toBe("50 characters left");
    expect(goalLengthLine(488)).toBe("12 characters left");
    expect(goalLengthLine(499)).toBe("1 character left");
    expect(goalLengthLine(500)).toBe("0 characters left");
  });
});

describe("summaries", () => {
  it("new patients", () => {
    expect(newPatientsSummary([])).toBe("");
    expect(
      newPatientsSummary([
        forms("missing"),
        forms("none_sent"),
        forms("complete"),
      ])
    ).toBe("3 today · 2 still need forms");
    expect(
      newPatientsSummary([
        forms("missing"),
        forms("complete"),
        forms("complete"),
      ])
    ).toBe("3 today · 1 still needs forms");
    expect(
      newPatientsSummary([
        forms("complete"),
        forms("complete"),
        forms("complete"),
      ])
    ).toBe("3 today · all forms complete");
    expect(newPatientsSummary([forms("missing"), forms("unknown")])).toBe(
      "2 today · 1 still needs forms · 1 could not be checked"
    );
    expect(
      newPatientsSummary([
        forms("unknown"),
        forms("complete"),
        forms("unknown"),
      ])
    ).toBe("3 today · 2 could not be checked");
  });
  it("visits count each row once", () => {
    expect(visitsSummary([])).toBe("");
    const rows = [
      { flags: [flag("approval", "last", 5, 5), flag("year", "over", 25, 24)] },
      { flags: [flag("month", "over", 3, 2)] },
      { flags: [flag("approval", "one_left", 4, 5)] },
    ];
    expect(visitsSummary(rows)).toBe(
      "2 on a last visit · 1 with one visit left"
    );
    expect(visitsSummary([rows[0]])).toBe("1 on a last visit");
    expect(visitsSummary([rows[2], rows[2]])).toBe("2 with one visit left");
  });
  it("herbal", () => {
    expect(herbalSummary([])).toBe("");
    const orders = [
      order({ dueInDays: -2, owesCents: 100 }),
      order({ dueInDays: 0, owesCents: 500 }),
      order({ dueInDays: 3 }),
      order({ dueInDays: null }),
      order({ dueInDays: 1 }),
    ];
    expect(herbalSummary(orders)).toBe(
      "5 open · 1 overdue · 1 due today · 2 owe"
    );
    expect(herbalSummary([order({ dueInDays: 4 })])).toBe("1 open");
  });
});

const person = {
  id: "a",
  at: "2026-12-08T17:30:00Z",
  patientId: null,
  name: "A B.",
  service: null,
  practitioner: null,
};

function reply(
  over: Partial<NonNullable<BriefReply["today"]>> = {},
  herbal: BriefReply["herbal"] = { orders: [], complete: true }
): BriefReply {
  return {
    day: "2026-12-08",
    fetchedAt: "2026-12-08T15:00:00Z",
    today: {
      glance: { count: 0, firstAt: null, lastAt: null, byPractitioner: [] },
      cancelled: 0,
      complete: true,
      newPatients: [],
      visits: [],
      insurance: { total: 0, none: 0, unknown: 0 },
      ...over,
    },
    herbal,
  };
}

describe("glanceTiles", () => {
  it("is five tiles in order with names", () => {
    const t = glanceTiles(reply());
    expect(t.map((x) => x.key)).toEqual([
      "glance",
      "newPatients",
      "visits",
      "herbal",
      "insurance",
    ]);
    expect(t.map((x) => x.name)).toEqual([
      "Appointments",
      "New patients",
      "Approved visits running out",
      "Herbal orders open",
      "Without insurance on file",
    ]);
  });
  it("an empty day is all zero", () => {
    const t = glanceTiles(reply());
    expect(t.every((x) => x.zero && x.value === "0")).toBe(true);
    expect(t.map((x) => x.lines)).toEqual([
      ["No appointments today"],
      ["None today"],
      ["None today"],
      ["None open"],
      ["None today"],
    ]);
    expect(t.every((x) => x.linkLine === undefined)).toBe(true);
  });
  it("insurance: none today, all on file, or the link to Appointments", () => {
    expect(glanceTiles(reply())[4]).toMatchObject({
      value: "0",
      zero: true,
      lines: ["None today"],
    });
    const all = glanceTiles(
      reply({ insurance: { total: 4, none: 0, unknown: 0 } })
    )[4];
    expect(all).toMatchObject({
      value: "0",
      zero: true,
      lines: ["All on file"],
    });
    expect(all.linkLine).toBeUndefined();
    const some = glanceTiles(
      reply({ insurance: { total: 4, none: 2, unknown: 0 } })
    )[4];
    expect(some).toMatchObject({
      value: "2",
      lines: ["See it in Appointments"],
      linkLine: "See it in Appointments",
    });
    expect(some.lines).toContain(some.linkLine);
  });
  it("a full reply", () => {
    const t = glanceTiles(
      reply(
        {
          glance: {
            count: 18,
            firstAt: "2026-12-08T16:30:00Z",
            lastAt: "2026-12-09T01:15:00Z",
            byPractitioner: [
              { name: "Dr. Ryu", count: 11 },
              { name: "Dr. Park", count: 7 },
            ],
          },
          cancelled: 2,
          newPatients: [
            { ...person, forms: { status: "missing", forms: [] } },
            { ...person, forms: { status: "none_sent" } },
            { ...person, forms: { status: "unknown" } },
          ],
          visits: [
            {
              ...person,
              flags: [flag("approval", "last", 5, 5)],
              internalNotes: [],
            },
            {
              ...person,
              flags: [flag("approval", "one_left", 4, 5)],
              internalNotes: [],
            },
          ],
          insurance: { total: 5, none: 1, unknown: 2 },
        },
        {
          complete: true,
          orders: [
            order({ dueInDays: -1, owesCents: 100 }),
            order({ dueInDays: 0, owesCents: 100 }),
            order({ dueInDays: 5 }),
          ],
        }
      )
    );
    expect(t[0]).toMatchObject({
      value: "18",
      zero: false,
      lines: [
        "8:30 am to 5:15 pm",
        "Dr. Ryu 11 · Dr. Park 7",
        "2 cancelled, not counted",
      ],
    });
    expect(t[1]).toMatchObject({
      value: "3",
      lines: ["2 still need forms", "1 could not be checked"],
    });
    expect(t[2]).toMatchObject({
      value: "2",
      lines: ["1 on a last visit", "1 with one visit left"],
    });
    expect(t[3]).toMatchObject({
      value: "3",
      lines: ["1 overdue · 1 due today", "2 owe a balance"],
    });
    expect(t[4]).toMatchObject({
      value: "1",
      linkLine: "See it in Appointments",
      lines: ["See it in Appointments", "2 could not be checked"],
    });
    for (const i of [0, 1, 2, 3]) expect(t[i].linkLine).toBeUndefined();
  });
  it("singular forms and the small variants", () => {
    const t = glanceTiles(
      reply({
        glance: {
          count: 1,
          firstAt: "2026-12-08T16:30:00Z",
          lastAt: "2026-12-08T16:30:00Z",
          byPractitioner: [],
        },
        cancelled: 0,
        newPatients: [{ ...person, forms: { status: "missing", forms: [] } }],
        insurance: { total: 1, none: 0, unknown: 1 },
      })
    );
    expect(t[0].lines).toEqual(["8:30 am", "None cancelled"]);
    expect(t[1].lines).toEqual(["1 still needs forms"]);
    expect(t[4].lines).toEqual(["1 could not be checked"]);
    expect(t[4].linkLine).toBeUndefined();
    const u = glanceTiles(
      reply({ newPatients: [{ ...person, forms: { status: "unknown" } }] })
    );
    expect(u[1].lines).toEqual(["1 could not be checked"]);
    const c = glanceTiles(
      reply({ newPatients: [{ ...person, forms: { status: "complete" } }] })
    );
    expect(c[1].lines).toEqual(["All forms complete"]);
    const h = glanceTiles(
      reply({}, { complete: true, orders: [order({ dueInDays: 3 })] })
    );
    expect(h[3]).toMatchObject({ value: "1", zero: false, lines: [] });
  });
  it("today null", () => {
    const t = glanceTiles({
      ...reply(),
      today: null,
      herbal: { orders: [order()], complete: true },
    });
    for (const i of [0, 1, 2, 4]) {
      expect(t[i]).toMatchObject({
        value: "—",
        zero: true,
        lines: ["Could not be loaded"],
      });
    }
    expect(t[3].value).toBe("1");
  });
  it("herbal null", () => {
    const t = glanceTiles({ ...reply(), herbal: null });
    expect(t[3]).toMatchObject({
      value: "—",
      zero: true,
      lines: ["Could not be loaded"],
    });
    expect(t[0].value).toBe("0");
  });
  it("keys are section keys", () => {
    const keys: SectionKey[] = glanceTiles(reply()).map((x) => x.key);
    expect(keys).toHaveLength(5);
  });
});

describe("mergeBrief", () => {
  const at = (time: string, day = "2026-12-08") => `${day}T${time}:00Z`;
  const fresh = (
    fetchedAt: string,
    parts: { today?: boolean; herbal?: boolean } = {},
    day = "2026-12-08"
  ): BriefReply => {
    const r = reply(
      { cancelled: Date.parse(fetchedAt) % 97 },
      {
        orders: [order({ id: fetchedAt })],
        complete: true,
      }
    );
    return {
      ...r,
      day,
      fetchedAt,
      today: parts.today === false ? null : r.today,
      herbal: parts.herbal === false ? null : r.herbal,
    };
  };
  const both = { today: false, herbal: false };

  it("a first load with neither part is a failed load", () => {
    expect(mergeBrief(null, fresh(at("15:00"), both))).toBe("failed");
  });

  it("a refresh with neither part is a failed load", () => {
    const shown = mergeBrief(null, fresh(at("15:00")));
    expect(shown).not.toBe("failed");
    expect(mergeBrief(shown as ShownBrief, fresh(at("15:15"), both))).toBe(
      "failed"
    );
  });

  it("a first load with one part shows that part only", () => {
    const shown = mergeBrief(null, fresh(at("15:00"), { today: false }));
    expect(shown).toMatchObject({ todayFrom: null, herbalFrom: null });
    expect((shown as ShownBrief).reply.today).toBeNull();
  });

  it("both parts fresh: nothing is kept", () => {
    const first = mergeBrief(null, fresh(at("15:00"))) as ShownBrief;
    const next = fresh(at("15:15"));
    expect(mergeBrief(first, next)).toEqual({
      reply: next,
      todayFrom: null,
      herbalFrom: null,
    });
  });

  it("today down on a refresh of the same day: the earlier today is kept, with its time", () => {
    const first = fresh(at("15:00"));
    const shown = mergeBrief(null, first) as ShownBrief;
    const next = fresh(at("15:15"), { today: false });
    const merged = mergeBrief(shown, next) as ShownBrief;
    expect(merged.reply.today).toEqual(first.today);
    expect(merged.reply.herbal).toEqual(next.herbal);
    expect(merged.reply.fetchedAt).toBe(at("15:15"));
    expect(merged.todayFrom).toBe(at("15:00"));
    expect(merged.herbalFrom).toBeNull();
  });

  it("kept twice in a row keeps the ORIGINAL time", () => {
    const first = fresh(at("15:00"));
    let shown = mergeBrief(null, first) as ShownBrief;
    shown = mergeBrief(
      shown,
      fresh(at("15:15"), { today: false })
    ) as ShownBrief;
    shown = mergeBrief(
      shown,
      fresh(at("15:30"), { today: false })
    ) as ShownBrief;
    expect(shown.reply.today).toEqual(first.today);
    expect(shown.todayFrom).toBe(at("15:00"));
  });

  it("the part coming back is fresh again", () => {
    let shown = mergeBrief(null, fresh(at("15:00"))) as ShownBrief;
    shown = mergeBrief(
      shown,
      fresh(at("15:15"), { today: false })
    ) as ShownBrief;
    const back = fresh(at("15:30"));
    shown = mergeBrief(shown, back) as ShownBrief;
    expect(shown.reply.today).toEqual(back.today);
    expect(shown.todayFrom).toBeNull();
  });

  it("a new day keeps nothing", () => {
    const shown = mergeBrief(null, fresh(at("15:00"))) as ShownBrief;
    const merged = mergeBrief(
      shown,
      fresh(at("15:00", "2026-12-09"), { today: false }, "2026-12-09")
    ) as ShownBrief;
    expect(merged.reply.today).toBeNull();
    expect(merged.todayFrom).toBeNull();
    const merged2 = mergeBrief(
      shown,
      fresh(at("15:00", "2026-12-09"), { herbal: false }, "2026-12-09")
    ) as ShownBrief;
    expect(merged2.reply.herbal).toBeNull();
    expect(merged2.herbalFrom).toBeNull();
  });

  it("herbal down on a refresh of the same day: kept, with its time, twice, and back", () => {
    const first = fresh(at("15:00"));
    let shown = mergeBrief(null, first) as ShownBrief;
    const next = fresh(at("15:15"), { herbal: false });
    shown = mergeBrief(shown, next) as ShownBrief;
    expect(shown.reply.herbal).toEqual(first.herbal);
    expect(shown.reply.today).toEqual(next.today);
    expect(shown.herbalFrom).toBe(at("15:00"));
    expect(shown.todayFrom).toBeNull();
    shown = mergeBrief(
      shown,
      fresh(at("15:30"), { herbal: false })
    ) as ShownBrief;
    expect(shown.herbalFrom).toBe(at("15:00"));
    shown = mergeBrief(shown, fresh(at("15:45"))) as ShownBrief;
    expect(shown.herbalFrom).toBeNull();
    expect(shown.reply.herbal!.orders[0].id).toBe(at("15:45"));
  });

  it("a part that is down with nothing to keep stays down", () => {
    let shown = mergeBrief(
      null,
      fresh(at("15:00"), { today: false })
    ) as ShownBrief;
    shown = mergeBrief(
      shown,
      fresh(at("15:15"), { today: false })
    ) as ShownBrief;
    expect(shown.reply.today).toBeNull();
    expect(shown.todayFrom).toBeNull();
  });
});

describe("refresh", () => {
  it("is every 15 minutes, resting 30 seconds", () => {
    expect(REFRESH_MS).toBe(900_000);
    expect(REFRESH_REST_MS).toBe(30_000);
  });
});

describe("twoHalves", () => {
  const byValue = (n: number) => n;

  it("an empty list is two empty halves", () => {
    expect(twoHalves([], byValue)).toEqual([[], []]);
  });

  it("one item is the first half alone", () => {
    expect(twoHalves([3], byValue)).toEqual([[3], []]);
  });

  it("equal weights split evenly, the odd one in the first half", () => {
    expect(twoHalves(["a", "b", "c", "d"], () => 4)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(twoHalves(["a", "b", "c", "d", "e"], () => 4)).toEqual([
      ["a", "b", "c"],
      ["d", "e"],
    ]);
  });

  it("the split makes the taller half as short as it can be", () => {
    expect(twoHalves([10, 1, 1], byValue)).toEqual([[10], [1, 1]]);
    expect(twoHalves([1, 1, 10], byValue)).toEqual([[1, 1], [10]]);
    expect(twoHalves([3, 3, 2, 4], byValue)).toEqual([
      [3, 3],
      [2, 4],
    ]);
    // k=2: 16 | 23 (taller 23) beats k=3: 24 | 15 (taller 24).
    expect(twoHalves([8, 8, 8, 8, 7], byValue)).toEqual([
      [8, 8],
      [8, 8, 7],
    ]);
  });

  it("a tie goes to the left: the left half takes the extra", () => {
    // k=2: 8 | 12 and k=3: 12 | 8 tie at 12.
    expect(twoHalves([4, 4, 4, 4, 4], byValue)).toEqual([
      [4, 4, 4],
      [4, 4],
    ]);
    expect(twoHalves([5, 5], byValue)).toEqual([[5], [5]]);
  });

  it("keeps the order: the halves read together are the list", () => {
    const items = [5, 1, 7, 2, 2, 9, 1, 3];
    const [a, b] = twoHalves(items, byValue);
    expect([...a, ...b]).toEqual(items);
  });
});

describe("asOfLine", () => {
  it("says when the figures are from, in clinic time", () => {
    expect(asOfLine("2026-12-07T15:42:00Z")).toBe("As of 7:42 am");
    expect(asOfLine("2026-07-07T20:05:00Z")).toBe("As of 1:05 pm");
  });
});

describe("printedPatientIds", () => {
  const person = (id: string, patientId: string | null) => ({
    id,
    at: "2026-12-07T17:00:00Z",
    patientId,
    name: "Ann L.",
    service: null,
    practitioner: null,
  });
  it("everyone on the page who is in our table, once, in page order", () => {
    const reply = {
      day: "2026-12-07",
      fetchedAt: "2026-12-07T15:42:00Z",
      today: {
        glance: { count: 0, firstAt: null, lastAt: null, byPractitioner: [] },
        cancelled: 0,
        complete: true,
        newPatients: [
          { ...person("s1", "p1"), forms: { status: "complete" } },
          { ...person("s2", null), forms: { status: "complete" } },
        ],
        visits: [
          { ...person("s3", "p2"), flags: [], internalNotes: [] },
          { ...person("s4", "p1"), flags: [], internalNotes: [] },
        ],
        insurance: { total: 0, none: 0, unknown: 0 },
      },
      herbal: {
        orders: [order({ id: "t1", patientId: "p3" }), order({ id: "t2" })],
        complete: true,
      },
    } as BriefReply;
    expect(printedPatientIds(reply)).toEqual(["p1", "p2", "p3"]);
  });
  it("a part that could not be loaded names nobody", () => {
    const reply = {
      day: "2026-12-07",
      fetchedAt: "2026-12-07T15:42:00Z",
      today: null,
      herbal: null,
    } as BriefReply;
    expect(printedPatientIds(reply)).toEqual([]);
  });
});

describe("pageGroups", () => {
  const byValue = (n: number) => n;

  it("a list within the budget is one group", () => {
    expect(pageGroups([8, 8, 8], byValue, 48)).toEqual([[8, 8, 8]]);
    expect(pageGroups([8, 8, 8, 8, 8, 8], byValue, 48)).toEqual([
      [8, 8, 8, 8, 8, 8],
    ]);
  });

  it("closes a group before the item that would take it over the budget", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => ({ i, w: 8 }));
    const groups = pageGroups(twelve, (item) => item.w, 48);
    expect(groups.map((g) => g.map((item) => item.i))).toEqual([
      [0, 1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10, 11],
    ]);
  });

  it("an item heavier than the budget is a group by itself", () => {
    expect(pageGroups([8, 8, 60, 8], byValue, 48)).toEqual([[8, 8], [60], [8]]);
    expect(pageGroups([60], byValue, 48)).toEqual([[60]]);
  });

  it("an empty list is no groups", () => {
    expect(pageGroups([], byValue)).toEqual([]);
  });

  it("keeps the order, and uses PRINT_GROUP_BUDGET by default", () => {
    const items = [5, 30, 7, 20, 2, 40, 1, 3, 25];
    const groups = pageGroups(items, byValue);
    expect(groups.flat()).toEqual(items);
    for (const group of groups) {
      const sum = group.reduce((a, b) => a + b, 0);
      expect(group.length === 1 || sum <= PRINT_GROUP_BUDGET).toBe(true);
    }
  });
});
