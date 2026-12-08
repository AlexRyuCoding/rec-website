// A one-time look at what Practice Better sends for appointments, before
// the dashboard's Appointments tab is built on it.
//   node scripts/pb-appointments-shape.js [YYYY-MM-DD]
// Without a day it uses the clinic's today (America/Los_Angeles).
//
// It prints the SHAPE of the replies — which fields are there, of what
// type, and counts — and never a value: the replies hold patients' names,
// fees, notes and insurance details, and the output is meant to be pasted
// into a chat. Every line comes from scripts/pb-shape-lib.js. When a
// request fails it prints the step and the HTTP status, never the reply,
// an address with an id in it, a token or an error message.
// quiet: dotenv would print a tip line, and this output gets pasted.
require("dotenv").config({ path: ".env.local", quiet: true });
const { summarizeShape, isInsuranceServiceName } = require("./pb-shape-lib.js");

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

const MAX_RECORDS = 10;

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

  const params = new URLSearchParams({
    date_gte: gte,
    date_lte: lte,
    limit: "100",
  });
  const list = await request(
    "list of the day's sessions",
    `${PB_BASE}/consultant/sessions?${params}`,
    auth
  );
  const sessions = Array.isArray(list.body?.items) ? list.body.items : [];
  const isObj = (v) => typeof v === "object" && v !== null;

  const live = sessions.filter(
    (s) => isObj(s) && s.cancelled !== true && typeof s.id === "string"
  );
  const isInsurance = (s) =>
    isInsuranceServiceName(isObj(s.service) ? s.service.name : undefined);

  // Prefer an insurance session: that is the one the tab needs to understand.
  const first = live.find(isInsurance) ?? live[0];
  let singleSession = null;
  let singleFailure = null;
  if (first) {
    const one = await request(
      "one session by itself",
      `${PB_BASE}/consultant/sessions/${encodeURIComponent(first.id)}`,
      auth,
      { fatal: false }
    );
    singleSession = one.body;
    singleFailure = one.failure;
  }

  // One record per patient who has an insurance service that day.
  const patients = [];
  for (const s of live.filter(isInsurance)) {
    const id = isObj(s.clientRecord) ? s.clientRecord.id : undefined;
    if (typeof id === "string" && !patients.some((p) => p.id === id)) {
      patients.push({ id, embedded: s.clientRecord });
    }
  }
  const records = [];
  for (const { id, embedded } of patients.slice(0, MAX_RECORDS)) {
    if (records.length) await sleep(PAUSE_MS);
    // A record that cannot be fetched is counted in the summary, not fatal.
    const one = await request(
      "one client record",
      `${PB_BASE}/consultant/records/${encodeURIComponent(id)}`,
      auth,
      { fatal: false }
    );
    records.push({ ok: one.ok, record: one.body, embedded });
  }

  console.log(`Day checked: ${day}`);
  for (const line of summarizeShape({
    sessions,
    singleSession,
    singleFromList: first ?? null,
    singleFailure,
    records,
    insurancePatients: patients.length,
    hasMore: list.body?.hasMore,
  })) {
    console.log(line);
  }
}

main().catch(() => {
  // No message: an error object can carry an address or a reply.
  console.error("The shape check stopped unexpectedly.");
  process.exit(1);
});
