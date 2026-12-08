// A one-time look at what Practice Better sends for tasks, form requests
// and the day's appointment notes, before the dashboard's Daily Brief tab
// is built on them.
//   node scripts/pb-brief-shape.js [YYYY-MM-DD]
// Without a day it looks at the clinic's today (America/Los_Angeles); with
// one, at that day's sessions (tasks and forms do not depend on the day).
// Read-only.
//
// It prints the SHAPE of the replies — counts and type names — and never a
// value: the replies hold patients' names, task notes, form names, amounts
// and dates, and the output is meant to be pasted into a chat. Every line
// comes from scripts/pb-brief-shape-lib.js. When a request fails it prints
// the step and the HTTP status, never the reply, an address with an id in
// it, a token or an error message.
// quiet: dotenv would print a tip line, and this output gets pasted.
require("dotenv").config({ path: ".env.local", quiet: true });
const {
  summarizeBriefShape,
  herbalPatientIds,
  initialVisitPatientIds,
} = require("./pb-brief-shape-lib.js");
const {
  PB_BASE,
  CLINIC_TZ,
  PAUSE_MS,
  dayBounds,
  request,
  sleep,
  requireCredentials,
  signIn,
} = require("./pb-request.js");

// The three ways the open tasks are asked for: with no `type`, and with
// each of the two the API documents.
const TASK_LISTS = [
  { kind: "any", type: null },
  { kind: "consultant", type: "consultant" },
  { kind: "client", type: "client" },
];

let asked = 0;
// One request, 300 ms after the one before. A failure is counted, never fatal.
async function ask(step, path, params, auth) {
  if (asked++) await sleep(PAUSE_MS);
  const r = await request(
    step,
    `${PB_BASE}${path}?${new URLSearchParams(params)}`,
    auth,
    { fatal: false }
  );
  return {
    ok: r.ok,
    failure: r.failure,
    items: Array.isArray(r.body?.items) ? r.body.items : null,
    hasMore: r.body?.hasMore,
  };
}

async function main() {
  requireCredentials();
  const arg = process.argv[2];
  if (arg !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(arg)) {
    console.error("The day must be written YYYY-MM-DD.");
    process.exit(1);
  }
  const day =
    arg ?? new Date().toLocaleDateString("en-CA", { timeZone: CLINIC_TZ });
  const { gte, lte } = dayBounds(day);
  const auth = await signIn();

  const taskLists = [];
  for (const { kind, type } of TASK_LISTS) {
    const params = { completed: "false", limit: "100" };
    if (type) params.type = type;
    taskLists.push({
      kind,
      ...(await ask("open tasks", "/consultant/reminders", params, auth)),
    });
  }

  const sessionsReply = await ask(
    "list of the day's sessions",
    "/consultant/sessions",
    { date_gte: gte, date_lte: lte, limit: "100" },
    auth
  );
  const sessions = sessionsReply.items ?? [];

  const formsFor = async (ids) => {
    const checks = [];
    for (const id of ids) {
      const reply = await ask(
        "form requests of one patient",
        "/consultant/formrequests",
        { records: id, limit: "100" },
        auth
      );
      // The id is only compared with the reply's, never printed.
      checks.push({ ...reply, askedId: id });
    }
    return checks;
  };
  const formChecks = await formsFor(initialVisitPatientIds(sessions));
  const receiptChecks = await formsFor(herbalPatientIds(taskLists));

  for (const line of summarizeBriefShape({
    taskLists,
    sessions,
    sessionsCheck: { ok: sessionsReply.ok, failure: sessionsReply.failure },
    formChecks,
    receiptChecks,
    day,
  })) {
    console.log(line);
  }
}

main().catch(() => {
  // No message: an error object can carry an address or a reply.
  console.error("The shape check stopped unexpectedly.");
  process.exit(1);
});
