import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type { DayAppointment, KnownPatient } from "./appointments";
import {
  GOAL_MAX,
  balanceFromNote,
  cleanGoalText,
  dueFromNote,
  formsAnswer,
  glanceOf,
  goalIsStale,
  herbalOrders,
  isHerbalReceipt,
  isHerbalTitle,
  isInitialVisit,
  nameFromHerbalTitle,
  orderDay,
  orderedFromNote,
  parsePbFormRequests,
  parsePbTasks,
  receiptSignedAfter,
  visitCountsFromNote,
  visitsRunningOut,
  type OpenTask,
} from "./brief";

const SPEC_NOTE =
  "Date Ordered: TUE 12/01/26\nBalance: $100\nDue: MON 12/07/26";

describe("isInitialVisit", () => {
  it("reads the words, in any spacing and capitals", () => {
    expect(isInitialVisit("Insurance 🟢🏥 Initial Visit")).toBe(true);
    expect(isInitialVisit("initial  visit")).toBe(true);
    expect(isInitialVisit("Worker's Compensation 👷⚠️ Initial Visit")).toBe(
      true
    );
    expect(isInitialVisit("Insurance 🏥 Follow Up Visit")).toBe(false);
    expect(isInitialVisit("Initial Consult")).toBe(false);
    expect(isInitialVisit(null)).toBe(false);
  });
});

describe("visitCountsFromNote", () => {
  const approval = (used: number, approved: number) => ({
    scope: "approval",
    used,
    approved,
  });

  it("reads one approval count anywhere in the note", () => {
    const cases: [string, number, number][] = [
      ["COPAY $10, Visit 4/5", 4, 5],
      ["Dr. X | WC One Call $0 | Visit 6/12", 6, 12],
      ["visit 12 / 12", 12, 12],
      ["Visit #3 of 6", 3, 6],
      ["Visits: 2/8", 2, 8],
      ["Follow up visit 3/6 today", 3, 6],
      ["Dr. Bob | COPAY $10 | Visit 4/5 | Expires 12/10/2026", 4, 5],
      ["Dr. X | COPAY $0 | Exp 12/21/26 | Visit 1/5", 1, 5],
      ["Copay: $30 | Exp 11/07/26 ~ ext to 12/05/26 | Visit 8/8 *MNR", 8, 8],
    ];
    for (const [note, used, approved] of cases) {
      expect(visitCountsFromNote(note), note).toEqual([
        approval(used, approved),
      ]);
    }
  });

  it("reads the year and the month, and never also as an approval", () => {
    expect(
      visitCountsFromNote("NO CPS | Copay: $0 | Annual 2/24 | Dec Visit 1/2")
    ).toEqual([
      { scope: "year", used: 2, approved: 24 },
      { scope: "month", used: 1, approved: 2 },
    ]);
    expect(
      visitCountsFromNote("CPS July 1 - June 20 | Annual Visit 9/20")
    ).toEqual([{ scope: "year", used: 9, approved: 20 }]);
    expect(
      visitCountsFromNote("Visit 4/5 | Annual 23/24 | December visit 2 of 2")
    ).toEqual([
      approval(4, 5),
      { scope: "year", used: 23, approved: 24 },
      { scope: "month", used: 2, approved: 2 },
    ]);
    expect(visitCountsFromNote("Sept. Visit 2/2")).toEqual([
      { scope: "month", used: 2, approved: 2 },
    ]);
    expect(visitCountsFromNote("may visit 1/2")).toEqual([
      { scope: "month", used: 1, approved: 2 },
    ]);
  });

  it("takes the first of each scope, and a second month is not an approval", () => {
    expect(visitCountsFromNote("Visit 1/5 | Visit 2/5")).toEqual([
      approval(1, 5),
    ]);
    expect(visitCountsFromNote("Dec Visit 1/2 | Jan Visit 1/2")).toEqual([
      { scope: "month", used: 1, approved: 2 },
    ]);
    expect(visitCountsFromNote("Annual 1/24 | Annual Visit 2/24")).toEqual([
      { scope: "year", used: 1, approved: 24 },
    ]);
  });

  it("reads the month and year in their other wordings, never as an approval", () => {
    const month: [string, number, number][] = [
      ["Dec: Visit 1/2", 1, 2],
      ["December - Visit 2/2", 2, 2],
      ["Mar 2026 Visit 2/2", 2, 2],
      ["Monthly Visit 2/2", 2, 2],
      ["Month Visit 1/2", 1, 2],
    ];
    for (const [note, used, approved] of month) {
      expect(visitCountsFromNote(note), note).toEqual([
        { scope: "month", used, approved },
      ]);
    }
    const year: [string, number, number][] = [
      ["Annual - Visit 23/24", 23, 24],
      ["Annual: 3/24", 3, 24],
      ["Annual Visits 3 of 24", 3, 24],
      ["Yearly Visit 23/24", 23, 24],
      ["semiannual visit 1/2", 1, 2],
      ["biannual 2/4", 2, 4],
    ];
    for (const [note, used, approved] of year) {
      expect(visitCountsFromNote(note), note).toEqual([
        { scope: "year", used, approved },
      ]);
    }
    expect(visitCountsFromNote("Mayo visit 1/2")).toEqual([
      { scope: "approval", used: 1, approved: 2 },
    ]);
    expect(visitCountsFromNote("Visit Dec Visit 1/2 5/5")).toEqual([
      { scope: "month", used: 1, approved: 2 },
    ]);
  });

  it("refuses what is not a count", () => {
    for (const note of [
      "Dec 12/21/26",
      "Exp 12/21/26",
      "Annual 2/24/26",
      "Unlimited Visits | Copay $15",
      "Annual 12/10/2026",
      "Dec Visit 12/10/2026",
      "Annual 0/24",
      "Dec Visit 1/0",
      "Visit 12/10/2026",
      "Visit 4/5/26",
      "Visit 0/5",
      "Visit 3/0",
      "Visit 1234/5",
      "revisit 4/5",
      "Visit soon",
    ]) {
      expect(visitCountsFromNote(note), note).toEqual([]);
    }
  });
});

describe("visitsRunningOut", () => {
  it("names the kind for the approval", () => {
    expect(visitsRunningOut(["Visit 5/5"])).toEqual([
      { scope: "approval", kind: "last", used: 5, approved: 5 },
    ]);
    expect(visitsRunningOut(["Visit 4/5"])[0]).toMatchObject({
      scope: "approval",
      kind: "one_left",
    });
    expect(visitsRunningOut(["Visit 6/5"])[0]).toMatchObject({
      scope: "approval",
      kind: "over",
    });
    expect(visitsRunningOut(["Visit 1/1"])[0].kind).toBe("last");
  });

  it("names the kind for the year and the month", () => {
    expect(visitsRunningOut(["Annual 24/24"])).toEqual([
      { scope: "year", kind: "last", used: 24, approved: 24 },
    ]);
    expect(visitsRunningOut(["Annual 23/24"])[0]).toMatchObject({
      scope: "year",
      kind: "one_left",
    });
    expect(visitsRunningOut(["Annual 25/24"])[0]).toMatchObject({
      scope: "year",
      kind: "over",
    });
    expect(visitsRunningOut(["Dec Visit 2/2"])[0]).toMatchObject({
      scope: "month",
      kind: "last",
    });
    expect(visitsRunningOut(["Dec Visit 3/2"])[0]).toMatchObject({
      scope: "month",
      kind: "over",
    });
  });

  it("says nothing when there is nothing to say", () => {
    for (const notes of [
      ["Visit 3/5"],
      [],
      ["no count"],
      ["Unlimited Visits"],
      ["Dec Visit 1/2"],
      ["Annual 2/24 | Dec Visit 1/2"],
      ["Annual 2/24", "Visit 5/5"],
    ]) {
      expect(visitsRunningOut(notes), notes.join(" / ")).toEqual([]);
    }
  });

  it("gives every flag, in the order approval, year, month", () => {
    expect(
      visitsRunningOut(["Annual 23/24 | Dec Visit 2/2"]).map((f) => [
        f.scope,
        f.kind,
      ])
    ).toEqual([
      ["year", "one_left"],
      ["month", "last"],
    ]);
    expect(
      visitsRunningOut(["Visit 5/5 | Annual 24/24 | Dec Visit 2/2"]).map(
        (f) => f.scope
      )
    ).toEqual(["approval", "year", "month"]);
  });

  it("reads the other wordings", () => {
    expect(visitsRunningOut(["Dec: Visit 1/2"])).toEqual([]);
    expect(visitsRunningOut(["Monthly Visit 2/2"])[0]).toMatchObject({
      scope: "month",
      kind: "last",
    });
    expect(visitsRunningOut(["Yearly Visit 23/24"])[0]).toMatchObject({
      scope: "year",
      kind: "one_left",
    });
  });

  it("lets the newest note with any count decide", () => {
    expect(visitsRunningOut(["Visit 2/5", "Visit 5/5"])).toEqual([]);
    expect(visitsRunningOut(["call patient", "Visit 5/5"])[0].kind).toBe(
      "last"
    );
  });
});

describe("parsePbTasks", () => {
  it("copies only the fields it names", () => {
    const result = parsePbTasks([
      {
        id: "t1",
        title: "🌿🍵Herbal Med Ann Lee",
        notes: "<p>Due: MON 12/07/26</p><p>Balance: $100</p>",
        dueDate: "2026-12-08T02:00:00Z",
        dateCreated: "2026-12-01T17:00:00Z",
        completed: false,
        clientRecord: {
          id: "pb1",
          profile: { firstName: "Ann", lastName: "Lee", dob: "SENTINEL" },
          clientNotes: "SENTINEL",
        },
        clientNotes: "SENTINEL",
        attachments: ["SENTINEL"],
        somethingNew: "SENTINEL",
      },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/SENTINEL/);
    expect(result).toEqual([
      {
        id: "t1",
        title: "🌿🍵Herbal Med Ann Lee",
        note: "Due: MON 12/07/26\nBalance: $100",
        dueDate: "2026-12-08T02:00:00Z",
        createdAt: "2026-12-01T17:00:00Z",
        pbClientId: "pb1",
        pbName: "Ann Lee",
      },
    ]);
  });

  it("is defensive", () => {
    expect(parsePbTasks("nope")).toEqual([]);
    expect(parsePbTasks(null)).toEqual([]);
    const [one] = parsePbTasks([{ id: "t", title: "x", notes: null }]);
    expect(one.note).toBeNull();
    expect(one.pbClientId).toBeNull();
    expect(
      parsePbTasks([
        { id: "a", title: "x", completed: true },
        { title: "no id" },
        { id: "b" },
        "string",
        { id: "c", title: "kept" },
      ]).map((t) => t.id)
    ).toEqual(["c"]);
  });
});

describe("herbal titles", () => {
  it("knows a herbal title", () => {
    expect(isHerbalTitle("🌿🍵Herbal Med Ann Lee")).toBe(true);
    expect(isHerbalTitle("herbal  med - Ann")).toBe(true);
    expect(isHerbalTitle("  Herbal Medicine Ann")).toBe(true);
    expect(isHerbalTitle("Sign Intake Note")).toBe(false);
    expect(isHerbalTitle("Order herbal med")).toBe(false);
  });

  it("takes the name from it", () => {
    expect(nameFromHerbalTitle("🌿🍵Herbal Med Ann Lee")).toBe("Ann Lee");
    expect(nameFromHerbalTitle("Herbal Medicine: Ann Lee")).toBe("Ann Lee");
    expect(nameFromHerbalTitle("herbal med - Ann")).toBe("Ann");
    expect(nameFromHerbalTitle("Herbal Med")).toBeNull();
    expect(nameFromHerbalTitle("Herbal Meds Ann")).toBe("Ann");
    expect(nameFromHerbalTitle("Herbal Meds: Ann")).toBe("Ann");
    expect(nameFromHerbalTitle("Herbal Meds")).toBeNull();
    expect(nameFromHerbalTitle("Herbal Med Sam")).toBe("Sam");
    expect(nameFromHerbalTitle("Herbal Medicine Sam")).toBe("Sam");
  });
});

describe("lines of a herbal note", () => {
  it("reads the due day", () => {
    expect(dueFromNote(SPEC_NOTE)).toBe("2026-12-07");
    expect(dueFromNote("Due 12/12/2026")).toBe("2026-12-12");
    expect(dueFromNote("due: 1/5/27")).toBe("2027-01-05");
    for (const note of [
      "Due: 02/30/26",
      "Due: 13/01/26",
      "Due: soon",
      "Balance due: $50",
      "Balance: $100",
    ]) {
      expect(dueFromNote(note), note).toBeNull();
    }
  });

  it("reads the day ordered", () => {
    expect(orderedFromNote(SPEC_NOTE)).toBe("2026-12-01");
    expect(orderedFromNote("Date Ordered 12/12/2026")).toBe("2026-12-12");
    expect(orderedFromNote("date ordered: 1/5/27")).toBe("2027-01-05");
    expect(orderedFromNote("Date Ordered: 02/30/26")).toBeNull();
    expect(orderedFromNote("Date Ordered: 13/01/26")).toBeNull();
    expect(orderedFromNote("Date Ordered: soon")).toBeNull();
    expect(orderedFromNote("Due: MON 12/07/26")).toBeNull();
  });

  it("reads the balance in cents", () => {
    expect(balanceFromNote("Balance: $120")).toBe(12000);
    expect(balanceFromNote("Balance: $0")).toBe(0);
    expect(balanceFromNote("Balance: 45.50")).toBe(4550);
    expect(balanceFromNote(SPEC_NOTE)).toBe(10000);
    expect(balanceFromNote("Balance: $1,000")).toBeNull();
    expect(balanceFromNote("Balance: $50-100")).toBeNull();
    expect(balanceFromNote("Balance: paid")).toBeNull();
  });
});

describe("herbalOrders", () => {
  const TODAY = "2026-12-07";
  const task = (over: Partial<OpenTask>): OpenTask => ({
    id: "t",
    title: "🌿🍵Herbal Med Ann Lee",
    note: null,
    dueDate: null,
    createdAt: null,
    pbClientId: null,
    pbName: null,
    ...over,
  });
  const patients: KnownPatient[] = [
    { id: "p1", first_name: "Annie", last_name: "Lee", pb_client_id: "pb1" },
  ];

  it("leaves out other tasks, sorts by due day and counts days", () => {
    const orders = herbalOrders(
      [
        task({ id: "none" }),
        task({ id: "future", note: "Due: 12/09/26" }),
        task({ id: "other", title: "Sign Intake Note", note: "Due: 12/01/26" }),
        task({ id: "today", note: "Due: 12/07/26" }),
        task({ id: "over", note: "Due: 12/04/26" }),
      ],
      patients,
      new Set(),
      TODAY
    );
    expect(orders.map((o) => o.id)).toEqual([
      "over",
      "today",
      "future",
      "none",
    ]);
    expect(orders.map((o) => o.dueInDays)).toEqual([-3, 0, 2, null]);
    expect(orders.map((o) => o.due)).toEqual([
      "2026-12-04",
      "2026-12-07",
      "2026-12-09",
      null,
    ]);
  });

  it("counts days across a month and a clock change", () => {
    // Feb 27 → Mar 15, 2027: past the month's end and the 2027-03-14 change
    // to summer time.
    const [o] = herbalOrders(
      [task({ note: "Due: 03/15/27" })],
      [],
      new Set(),
      "2027-02-27"
    );
    expect(o.dueInDays).toBe(16);
  });

  it("shows what is owed only when it is more than nothing", () => {
    const [a, b, c] = herbalOrders(
      [
        task({ id: "a", note: "Balance: $120\nDue: 12/01/26" }),
        task({ id: "b", note: "Balance: $0\nDue: 12/02/26" }),
        task({ id: "c", note: "Due: 12/03/26" }),
      ],
      [],
      new Set(),
      TODAY
    );
    expect(a.owesCents).toBe(12000);
    expect(b.owesCents).toBeNull();
    expect(c.owesCents).toBeNull();
  });

  it("falls back to the task's own due date, read as a clinic day", () => {
    const [o] = herbalOrders(
      [task({ dueDate: "2026-12-08T02:00:00Z" })],
      [],
      new Set(),
      TODAY
    );
    expect(o.due).toBe("2026-12-07");
    expect(o.dueInDays).toBe(0);
    const [n] = herbalOrders(
      [task({ dueDate: "2026-12-08T02:00:00Z", note: "Due: 12/20/26" })],
      [],
      new Set(),
      TODAY
    );
    expect(n.due).toBe("2026-12-20");
  });

  it("names the patient in the pinned order", () => {
    const names = herbalOrders(
      [
        task({ id: "1", pbClientId: "pb1", pbName: "Ann Lee" }),
        task({ id: "2", pbClientId: "pb9", pbName: "Ann Lee PB" }),
        task({ id: "3", pbClientId: "pb9" }),
        task({ id: "4", title: "Herbal Med" }),
      ],
      patients,
      new Set(),
      TODAY
    );
    const byId = Object.fromEntries(names.map((o) => [o.id, o]));
    expect(byId["1"].name).toBe("Annie Lee");
    expect(byId["1"].patientId).toBe("p1");
    expect(byId["2"].name).toBe("Ann Lee PB");
    expect(byId["2"].patientId).toBeNull();
    expect(byId["3"].name).toBe("Ann Lee");
    expect(byId["4"].name).toBe("Name not available");
  });

  it("breaks ties by creation then id, and marks signed receipts", () => {
    const orders = herbalOrders(
      [
        task({ id: "b", createdAt: "2026-12-02T00:00:00Z" }),
        task({ id: "z", createdAt: "2026-12-01T00:00:00Z" }),
        task({ id: "a", createdAt: "2026-12-02T00:00:00Z" }),
      ],
      [],
      new Set(["z"]),
      TODAY
    );
    expect(orders.map((o) => o.id)).toEqual(["z", "a", "b"]);
    expect(orders.map((o) => o.receiptSigned)).toEqual([true, false, false]);
  });

  it("keeps the note as it is", () => {
    const [o] = herbalOrders([task({ note: SPEC_NOTE })], [], new Set(), TODAY);
    expect(o.note).toBe(SPEC_NOTE);
  });
});

describe("orderDay", () => {
  const base: OpenTask = {
    id: "t",
    title: "Herbal Med",
    note: null,
    dueDate: null,
    createdAt: null,
    pbClientId: null,
    pbName: null,
  };
  it("is the ordered day, else the clinic day of creation, else null", () => {
    expect(orderDay({ ...base, note: SPEC_NOTE })).toBe("2026-12-01");
    expect(
      orderDay({ ...base, note: "x", createdAt: "2026-12-02T03:00:00Z" })
    ).toBe("2026-12-01");
    expect(orderDay(base)).toBeNull();
  });
});

describe("form requests", () => {
  it("copies only what it names", () => {
    const seen = parsePbFormRequests([
      {
        form: { name: "Intake", secret: "SENTINEL" },
        completed: true,
        dateCompleted: "2026-12-08T02:00:00Z",
        completedForm: { answers: "SENTINEL" },
        review: "SENTINEL",
      },
      { completed: false },
    ]);
    expect(JSON.stringify(seen)).not.toMatch(/SENTINEL/);
    expect(seen).toEqual([
      { formName: "Intake", completed: true, completedDay: "2026-12-07" },
      { formName: null, completed: false, completedDay: null },
    ]);
  });

  it("is unreadable when anything is odd", () => {
    expect(parsePbFormRequests("x")).toBeNull();
    expect(parsePbFormRequests([{ completed: "yes" }])).toBeNull();
    expect(
      parsePbFormRequests([{ completed: true }, { completed: "yes" }])
    ).toBeNull();
    expect(parsePbFormRequests(["x"])).toBeNull();
    expect(parsePbFormRequests([])).toEqual([]);
  });

  it("knows a receipt", () => {
    expect(isHerbalReceipt("Herbal Medicine Receipt")).toBe(true);
    expect(isHerbalReceipt("Intake")).toBe(false);
    expect(isHerbalReceipt(null)).toBe(false);
  });

  it("answers about the forms", () => {
    const f = (formName: string | null, completed: boolean) => ({
      formName,
      completed,
      completedDay: null,
    });
    expect(formsAnswer([f("Intake", true), f("Consent", true)])).toEqual({
      status: "complete",
    });
    expect(formsAnswer([f("Intake", true), f("Consent", false)])).toEqual({
      status: "missing",
      forms: ["Consent"],
    });
    expect(
      formsAnswer([f("Consent", false), f(null, false), f("Consent", false)])
    ).toEqual({ status: "missing", forms: ["Consent", "Untitled form"] });
    expect(formsAnswer([f("Herbal Medicine Receipt", false)])).toEqual({
      status: "none_sent",
    });
    expect(formsAnswer([])).toEqual({ status: "none_sent" });
    expect(formsAnswer(null)).toEqual({ status: "unknown" });
  });

  it("knows whether a receipt was signed on a day AFTER the order's", () => {
    const receipt = (completed: boolean, completedDay: string | null) => ({
      formName: "Herbal Medicine Receipt",
      completed,
      completedDay,
    });
    // The same day is not enough: a patient who collects one order and
    // orders a refill that day signs the first order's receipt that day.
    expect(
      receiptSignedAfter([receipt(true, "2026-12-07")], "2026-12-07")
    ).toBe(false);
    expect(
      receiptSignedAfter([receipt(true, "2026-12-08")], "2026-12-07")
    ).toBe(true);
    expect(
      receiptSignedAfter([receipt(true, "2026-12-06")], "2026-12-07")
    ).toBe(false);
    expect(receiptSignedAfter([receipt(false, null)], "2026-12-07")).toBe(
      false
    );
    expect(receiptSignedAfter([receipt(true, "2026-12-08")], null)).toBe(false);
    expect(receiptSignedAfter(null, "2026-12-07")).toBe(false);
    expect(
      receiptSignedAfter(
        [{ formName: "Intake", completed: true, completedDay: "2026-12-08" }],
        "2026-12-07"
      )
    ).toBe(false);
  });
});

describe("glanceOf", () => {
  const appt = (id: string, at: string, practitioner: string | null) =>
    ({
      id,
      at,
      pbClientId: null,
      pbName: null,
      service: null,
      practitioner,
      feeCents: null,
      paymentStatus: null,
      noShow: false,
      internalNotes: [],
      bookingNote: null,
    }) satisfies DayAppointment;

  it("counts the day", () => {
    expect(
      glanceOf([
        appt("1", "2026-12-07T17:00:00.000Z", "Dr. Park"),
        appt("2", "2026-12-07T16:00:00.000Z", "Dr. Ryu"),
        appt("3", "2026-12-07T22:00:00.000Z", "Dr. Ryu"),
        appt("4", "2026-12-07T19:00:00.000Z", null),
      ])
    ).toEqual({
      count: 4,
      firstAt: "2026-12-07T16:00:00.000Z",
      lastAt: "2026-12-07T22:00:00.000Z",
      byPractitioner: [
        { name: "Dr. Ryu", count: 2 },
        { name: "Dr. Park", count: 1 },
      ],
    });
  });

  it("is empty on an empty day", () => {
    expect(glanceOf([])).toEqual({
      count: 0,
      firstAt: null,
      lastAt: null,
      byPractitioner: [],
    });
  });
});

describe("cleanGoalText", () => {
  it("cleans text", () => {
    expect(cleanGoalText("  hello  ")).toBe("hello");
    expect(cleanGoalText("a  \r\nb\t\n c")).toBe("a\nb\n c");
    expect(cleanGoalText("a\u0007b\u0000")).toBe("ab");
    expect(cleanGoalText("  ")).toBe("");
  });
  it("refuses what is too long or not text", () => {
    expect(cleanGoalText("x".repeat(GOAL_MAX))).toBe("x".repeat(GOAL_MAX));
    expect(cleanGoalText("x".repeat(GOAL_MAX + 1))).toBeNull();
    expect(cleanGoalText(42)).toBeNull();
    expect(cleanGoalText(null)).toBeNull();
  });
});

describe("goalIsStale", () => {
  // Monday 2026-12-07, 18:30 in the clinic.
  const NOW = Date.parse("2026-12-08T02:30:00Z");
  it("day", () => {
    expect(goalIsStale("day", "2026-12-07T16:00:00Z", NOW)).toBe(false);
    expect(goalIsStale("day", "2026-12-07T06:00:00Z", NOW)).toBe(true);
  });
  it("week runs Monday to Sunday", () => {
    // Sunday 2026-12-06 clinic time.
    expect(goalIsStale("week", "2026-12-07T06:00:00Z", NOW)).toBe(true);
    // Monday 2026-12-07 clinic time.
    expect(goalIsStale("week", "2026-12-07T16:00:00Z", NOW)).toBe(false);
    expect(goalIsStale("week", "2026-12-07T09:00:00Z", NOW)).toBe(false);
  });
  it("month", () => {
    // Nov 30 clinic time.
    expect(goalIsStale("month", "2026-12-01T05:00:00Z", NOW)).toBe(true);
    expect(goalIsStale("month", "2026-12-01T09:00:00Z", NOW)).toBe(false);
  });
  it("never changed or unreadable is not stale", () => {
    for (const p of ["day", "week", "month"] as const) {
      expect(goalIsStale(p, null, NOW)).toBe(false);
      expect(goalIsStale(p, "garbage", NOW)).toBe(false);
    }
  });
});

describe("the copies agree", () => {
  const require = createRequire(import.meta.url);
  const lib = require("../../scripts/pb-brief-shape-lib.js") as Record<
    string,
    RegExp
  >;
  const NAMES = [
    "HERBAL_TITLE_PATTERN",
    "INITIAL_VISIT_PATTERN",
    "RECEIPT_FORM_PATTERN",
    "VISIT_COUNT_PATTERN",
    "MONTH_VISIT_PATTERN",
    "ANNUAL_COUNT_PATTERN",
    "DUE_LINE_PATTERN",
    "ORDERED_LINE_PATTERN",
    "BALANCE_LINE_PATTERN",
  ];
  const literal = (file: string, name: string) => {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    return new RegExp(`const ${name} =\\s*(\\/.+\\/[a-z]*);`).exec(source)?.[1];
  };
  for (const name of NAMES) {
    it(`holds ${name} character for character`, () => {
      const ours = literal("./brief.ts", name);
      expect(ours).toBeDefined();
      expect(literal("../../scripts/pb-brief-shape-lib.js", name)).toBe(ours);
      expect(String(lib[name])).toBe(ours);
    });
  }
});
