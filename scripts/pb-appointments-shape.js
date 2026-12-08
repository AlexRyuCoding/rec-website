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
require("dotenv").config({ path: ".env.local" });
const { summarizeShape, isInsuranceServiceName } = require("./pb-shape-lib.js");

const PB_BASE = "https://api.practicebetter.io";
const CLINIC_TZ = "America/Los_Angeles";
const MAX_RECORDS = 10;
const PAUSE_MS = 300;

// The same bounds clinicDayBounds (src/lib/practice-better.ts) builds, for
// any day. The offset is read at midday, away from the 2 am clock change.
function dayBounds(day) {
  const [y, m, d] = day.split("-").map(Number);
  const offset =
    new Intl.DateTimeFormat("en-US", {
      timeZone: CLINIC_TZ,
      timeZoneName: "longOffset",
    })
      .formatToParts(new Date(Date.UTC(y, m - 1, d, 20)))
      .find((p) => p.type === "timeZoneName")
      ?.value.replace("GMT", "") || "-08:00";
  return { gte: `${day}T00:00:00${offset}`, lte: `${day}T23:59:59${offset}` };
}

// Stops the run with the step and the status — nothing else.
function failStep(step, status) {
  console.error(`Step "${step}" failed: ${status}`);
  process.exit(1);
}

async function request(step, url, init, { fatal = true } = {}) {
  let res;
  try {
    res = await fetch(url, init);
  } catch {
    // The error object can carry the address; say only that nothing came back.
    if (fatal) failStep(step, "no response");
    return { ok: false, body: null };
  }
  if (!res.ok) {
    if (fatal) failStep(step, `HTTP ${res.status}`);
    console.error(
      `Step "${step}" failed: HTTP ${res.status} (counted, continuing)`
    );
    return { ok: false, body: null };
  }
  try {
    return { ok: true, body: await res.json() };
  } catch {
    if (fatal) failStep(step, "reply was not JSON");
    return { ok: false, body: null };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!process.env.PB_CLIENT_ID || !process.env.PB_CLIENT_SECRET) {
    console.error("PB_CLIENT_ID / PB_CLIENT_SECRET are not set.");
    process.exit(1);
  }
  const arg = process.argv[2];
  if (arg !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(arg)) {
    console.error("The day must be written YYYY-MM-DD.");
    process.exit(1);
  }
  const day =
    arg ?? new Date().toLocaleDateString("en-CA", { timeZone: CLINIC_TZ });
  const { gte, lte } = dayBounds(day);

  const tokenStep = await request("token", `${PB_BASE}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: process.env.PB_CLIENT_ID,
      client_secret: process.env.PB_CLIENT_SECRET,
      scope: "read",
    }),
  });
  const token = tokenStep.body?.access_token;
  if (typeof token !== "string") failStep("token", "reply had no token");
  const auth = { headers: { Authorization: `Bearer ${token}` } };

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

  let singleSession = null;
  const first = sessions.find(
    (s) => isObj(s) && s.cancelled !== true && typeof s.id === "string"
  );
  if (first) {
    const one = await request(
      "one session by itself",
      `${PB_BASE}/consultant/sessions/${encodeURIComponent(first.id)}`,
      auth
    );
    singleSession = one.body;
  }

  // One record per patient who has an insurance service that day.
  const ids = [];
  for (const s of sessions) {
    if (!isObj(s) || s.cancelled === true) continue;
    if (!isInsuranceServiceName(isObj(s.service) ? s.service.name : undefined))
      continue;
    const id = isObj(s.clientRecord) ? s.clientRecord.id : undefined;
    if (typeof id === "string" && !ids.includes(id)) ids.push(id);
  }
  const records = [];
  for (const id of ids.slice(0, MAX_RECORDS)) {
    if (records.length) await sleep(PAUSE_MS);
    // A record that cannot be fetched is counted in the summary, not fatal.
    const one = await request(
      "one client record",
      `${PB_BASE}/consultant/records/${encodeURIComponent(id)}`,
      auth,
      { fatal: false }
    );
    records.push({ ok: one.ok, record: one.body });
  }

  console.log(`Day checked: ${day}`);
  for (const line of summarizeShape({ sessions, singleSession, records })) {
    console.log(line);
  }
}

main().catch(() => {
  // No message: an error object can carry an address or a reply.
  console.error("The shape check stopped unexpectedly.");
  process.exit(1);
});
