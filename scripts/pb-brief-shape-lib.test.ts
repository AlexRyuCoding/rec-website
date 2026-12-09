import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const lib = require("./pb-brief-shape-lib.js") as {
  summarizeBriefShape: (input: {
    taskLists: unknown[];
    sessions: unknown[];
    sessionsCheck?: unknown;
    formChecks: unknown[];
    receiptChecks: unknown[];
    day?: unknown;
  }) => string[];
  herbalPatientIds: (taskLists: unknown[]) => string[];
  initialVisitPatientIds: (sessions: unknown[]) => string[];
  HERBAL_TITLE_PATTERN: RegExp;
  INITIAL_VISIT_PATTERN: RegExp;
  RECEIPT_FORM_PATTERN: RegExp;
  VISIT_COUNT_PATTERN: RegExp;
  MONTH_VISIT_PATTERN: RegExp;
  ANNUAL_COUNT_PATTERN: RegExp;
  DUE_LINE_PATTERN: RegExp;
  ORDERED_LINE_PATTERN: RegExp;
  BALANCE_LINE_PATTERN: RegExp;
};
const { summarizeBriefShape } = lib;

const S = "SENTINEL";

const tasks = [
  {
    id: `${S}-1`,
    title: `Herbal Med order ${S}`,
    notes: `<p>Due: 12/20/2026</p><p>Date ordered: 12/01/2026</p><p>Balance: $45.00 ${S}</p>`,
    clientNotes: S,
    dueDate: `${S}-DATE`,
    completed: false,
    reminderType: "consultant",
    isTeamShared: true,
    clientRecord: { id: `${S}-A`, profile: { firstName: S, lastName: S } },
  },
  {
    id: `${S}-2`,
    title: `🌿 Herbal Meds ${S}`,
    dueDate: `${S}-DATE`,
    completed: false,
    reminderType: `${S}-free-text`,
    isTeamShared: false,
    clientRecord: { id: `${S}-B` },
  },
  {
    id: `${S}-3`,
    title: `Call ${S}`,
    notes: `Due: 1/2/2027 ${S}`,
    completed: false,
    reminderType: "client",
    isTeamShared: false,
    clientRecord: null,
  },
];

const sessions = [
  {
    id: `${S}-s1`,
    service: { name: `Insurance Initial Visit ${S}` },
    clientRecord: { id: `${S}-A` },
    internalNotesHistory: [{ notes: `<p>COPAY $10, Visit 4/5 ${S}</p>` }],
  },
  {
    id: `${S}-s2`,
    service: { name: `Follow Up ${S}` },
    clientRecord: { id: `${S}-C` },
    internalNotesHistory: [{ notes: `<p>Visit 12/10/2026 ${S}</p>` }],
  },
  {
    id: `${S}-s3`,
    service: { name: `Follow Up ${S}` },
    clientRecord: { id: `${S}-D` },
    internalNotesHistory: [{ notes: `Visit 12/12 ${S}` }],
  },
  { id: `${S}-s4`, service: { name: S }, clientRecord: { id: `${S}-E` } },
  {
    id: `${S}-s5`,
    service: { name: `Follow Up ${S}` },
    clientRecord: { id: `${S}-F` },
    internalNotesHistory: [{ notes: `Annual 23/24 | Dec Visit 2/2 ${S}` }],
  },
  {
    id: `${S}-s6`,
    service: { name: `Follow Up ${S}` },
    clientRecord: { id: `${S}-G` },
    internalNotesHistory: [{ notes: `Annual Visit 9/20 ${S}` }],
  },
];

type Check = {
  kind?: string;
  ok: boolean;
  failure: string | null;
  items: unknown[] | null;
  hasMore?: boolean;
  askedId?: string;
};
type Input = {
  taskLists: Check[];
  sessions: unknown[];
  sessionsCheck?: { ok: boolean; failure?: string | null };
  formChecks: Check[];
  receiptChecks: Check[];
};

const okList = (items: unknown[], hasMore = false): Check => ({
  ok: true,
  failure: null,
  items,
  hasMore,
});
const formsA = okList([
  {
    id: S,
    form: { name: `Herbal Medicine Receipt ${S}` },
    completed: true,
    dateCompleted: `${S}-D`,
    dateCreated: `${S}-D`,
    completedForm: { answers: S },
  },
  {
    id: S,
    form: { name: `Intake ${S}` },
    completed: false,
    dateCompleted: null,
    dateCreated: `${S}-D`,
  },
]);
const formsB = okList([
  { form: { name: `Intake ${S}` }, completed: "yes", dateCreated: S },
]);

const input = (): Input => ({
  taskLists: [
    { kind: "any", ...okList(tasks) },
    { kind: "consultant", ...okList(tasks.slice(0, 1), true) },
    { kind: "client", ok: false, failure: `HTTP 403 ${S}`, items: null },
  ],
  sessions,
  formChecks: [formsA],
  receiptChecks: [formsA, formsB],
});
const out = (i: Input = input()) => summarizeBriefShape(i).join("\n");

describe("summarizeBriefShape", () => {
  it("never prints a value from the data", () => {
    const text = out();
    expect(text).not.toMatch(/SENTINEL/);
    expect(text).not.toMatch(/free-text/);
    expect(text).not.toMatch(/45\.00/);
    expect(text).not.toMatch(/2026/);
  });

  it("G1: counts per task list, and a failed list prints its failure while the others print", () => {
    const text = out();
    expect(text).toContain('task list "no type": HTTP ok');
    expect(text).toContain("  items 3 | hasMore false");
    expect(text).toContain("  reminderType: consultant 1 | client 1 | other 1");
    expect(text).toContain("  isTeamShared: true 1 | false 2 | other 0");
    expect(text).toContain("  completed types: boolean 3");
    expect(text).toContain('task list "type=consultant": HTTP ok');
    expect(text).toContain("  items 1 | hasMore true");
    expect(text).toContain('task list "type=client": failed (HTTP 403)');
  });

  it("G2: of the list with most Herbal Med titles", () => {
    const text = out();
    expect(text).toContain(
      'Herbal Med tasks, in the list "no type": 2 of 3 titles match'
    );
    expect(text).toContain("  with clientRecord.id as text: 2/2");
    expect(text).toContain("  notes types: absent 1, string 1");
    expect(text).toContain(
      "  notes with a readable Due line 1/2 | Ordered line 1/2 | Balance line 0/2"
    );
    expect(text).toContain("  with a dueDate as text: 2/2");
  });

  it("G2: a Balance line is read when it stands alone on its line", () => {
    const i = input();
    (i.taskLists[0] as { items: unknown[] }).items = [
      {
        title: "Herbal Med",
        notes: "<p>Balance: $45.00</p><p>Due 12/20/26</p>",
      },
    ];
    expect(out(i)).toContain(
      "  notes with a readable Due line 1/1 | Ordered line 0/1 | Balance line 1/1"
    );
  });

  it("G2: says so when no title matches", () => {
    const i = input();
    i.taskLists = [{ kind: "any", ...okList([{ title: "Call" }]) }];
    expect(out(i)).toContain("Herbal Med tasks: no title matched in any list");
  });

  it("G3: per patient and over the herbal patients", () => {
    const text = out();
    expect(text).toContain(
      "Initial Visit patient 1: HTTP ok | requests 2 | hasMore false"
    );
    expect(text).toContain("  completed: true 1 | false 1 | other 0");
    expect(text).toContain("  form.name types: string 2");
    expect(text).toContain("  dateCompleted types: null 1, string 1");
    expect(text).toContain("  dateCreated types: string 2");
    expect(text).toContain(
      "Herbal patient 2: HTTP ok | requests 1 | hasMore false"
    );
    expect(text).toContain("  completed: true 0 | false 0 | other 1");
    expect(text).toContain(
      "herbal patients with a completed receipt request: 1/2"
    );
  });

  it("G3: a failed form check prints its status only", () => {
    const i = input();
    i.formChecks = [{ ok: false, failure: `HTTP 500 ${S}`, items: null }];
    const text = out(i);
    expect(text).toContain("Initial Visit patient 1: failed (HTTP 500)");
    expect(text).not.toMatch(/SENTINEL/);
  });

  it("G4: visit counts in today's notes", () => {
    const text = out();
    expect(text).toContain("sessions that day: 6");
    expect(text).toContain("  with internal notes: 5/6");
    expect(text).toContain('  notes containing the word "visit": 5/6');
    expect(text).toContain("  notes where the rule reads a visit count: 4/6");
    expect(text).toContain(
      "    approval: last 1 | one left 1 | more left 0 | over 0"
    );
    expect(text).toContain(
      "    year: last 0 | one left 1 | more left 1 | over 0"
    );
    expect(text).toContain(
      "    month: last 1 | one left 0 | more left 0 | over 0"
    );
  });

  it("says on stdout that the sessions could not be read", () => {
    const i = {
      ...input(),
      sessions: [],
      sessionsCheck: { ok: false, failure: `HTTP 502 ${S}` },
    };
    const text = out(i);
    expect(text).toContain("sessions that day: failed (HTTP 502)");
    expect(text).toContain(
      "G4 and the Initial Visit form checks could not be made"
    );
    expect(text).not.toContain("sessions that day: 0");
    expect(text).not.toMatch(/SENTINEL/);
    expect(out({ ...input(), sessionsCheck: { ok: true } })).toContain(
      "sessions that day: 6"
    );
  });

  it("never echoes a failure that is not an HTTP status", () => {
    const f = (failure: string) =>
      out({ ...input(), sessionsCheck: { ok: false, failure } });
    expect(f("no response")).toContain(
      "sessions that day: failed (no response)"
    );
    const odd = f(`${S} secret body`);
    expect(odd).toContain("sessions that day: failed (no response)");
    expect(odd).not.toMatch(/SENTINEL|secret/);
    const forms = {
      ...input(),
      formChecks: [{ ok: false, failure: S, items: null }],
    };
    expect(out(forms)).toContain(
      "Initial Visit patient 1: failed (no response)"
    );
  });

  it("counts the requests that belong to the patient asked for", () => {
    const ofPatient = (id: string): Check => ({
      ...okList([{ clientRecord: { id } }, { clientRecord: { id: `${S}-X` } }]),
      askedId: `${S}-A`,
    });
    const text = out({ ...input(), formChecks: [ofPatient(`${S}-A`)] });
    expect(text).toContain("  for the patient asked: 1 of 2");
    expect(text).not.toMatch(/SENTINEL/);
    expect(out({ ...input(), formChecks: [ofPatient(`${S}-B`)] })).toContain(
      "  for the patient asked: 0 of 2"
    );
  });

  it("says which day was checked, and only when it is a real YYYY-MM-DD", () => {
    const text = out({ ...input(), day: "2026-12-07" } as Input);
    expect(text).toContain("Day checked: 2026-12-07");
    expect(text).toContain("G4  that day's sessions");
    expect(text).not.toMatch(/SENTINEL/);
    for (const bad of [`${S}`, "2026-12-07 SENTINEL", 5, null]) {
      expect(out({ ...input(), day: bad } as Input)).not.toContain(
        "Day checked"
      );
    }
  });

  it("survives junk", () => {
    expect(() =>
      summarizeBriefShape({
        taskLists: [null, { kind: "any", ok: true, items: [null, 3, {}] }],
        sessions: [null, 7, {}],
        formChecks: [null, { ok: true, items: "x" }],
        receiptChecks: [],
      } as never)
    ).not.toThrow();
  });
});

describe("ids for the form checks", () => {
  it("takes up to 5 distinct Initial Visit patients and herbal-task patients", () => {
    expect(lib.initialVisitPatientIds(sessions)).toEqual([`${S}-A`]);
    expect(lib.herbalPatientIds(input().taskLists)).toEqual([
      `${S}-A`,
      `${S}-B`,
    ]);
    const many = Array.from({ length: 9 }, (_, n) => ({
      service: { name: "Initial Visit" },
      clientRecord: { id: `p${n % 7}` },
    }));
    expect(lib.initialVisitPatientIds(many)).toHaveLength(5);
  });
});

describe("the script's copies of the rules", () => {
  it("reads a visit count only when both numbers are real and nothing follows", () => {
    const first = (s: string) => s.match(lib.VISIT_COUNT_PATTERN)?.slice(1, 3);
    expect(first("COPAY $10, Visit 4/5")).toEqual(["4", "5"]);
    expect(first("visit #3 of 8")).toEqual(["3", "8"]);
    expect(first("Visit 12/10/2026")).toBeUndefined();
  });
  it("matches titles, services, forms and lines", () => {
    expect(lib.HERBAL_TITLE_PATTERN.test("🌿 Herbal Med order")).toBe(true);
    expect(lib.HERBAL_TITLE_PATTERN.test("Call about herbal")).toBe(false);
    expect(lib.INITIAL_VISIT_PATTERN.test("Insurance Initial Visit")).toBe(
      true
    );
    expect(lib.RECEIPT_FORM_PATTERN.test("Herbal Medicine Receipt (2)")).toBe(
      true
    );
    expect(lib.DUE_LINE_PATTERN.test("Due date: Fri, 12/20/2026")).toBe(true);
    expect(
      lib.ORDERED_LINE_PATTERN.test("Date ordered - 1/2/26 by phone")
    ).toBe(true);
    expect(lib.BALANCE_LINE_PATTERN.test("Balance due: $45.50")).toBe(true);
  });
});
