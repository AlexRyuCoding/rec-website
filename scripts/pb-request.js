// What the Practice Better shape checks (scripts/pb-appointments-shape.js,
// scripts/pb-brief-shape.js) share: the address, the timeout, one request
// that can only fail with a step and a status, the sign-in and a clinic
// day's bounds. A script cannot import from src, hence a file of its own.
//
// Nothing here prints a reply, an address with an id in it, a token or an
// error message: `failure` is only ever "HTTP <status>" or "no response".

const PB_BASE = "https://api.practicebetter.io";
const CLINIC_TZ = "America/Los_Angeles";
const PAUSE_MS = 300;
const TIMEOUT_MS = 20000;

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

// `failure` is only ever "HTTP <status>" or "no response" — never reply text.
async function request(step, url, init, { fatal = true } = {}) {
  const fail = (failure) => {
    if (fatal) failStep(step, failure);
    console.error(`Step "${step}" failed: ${failure} (counted, continuing)`);
    return { ok: false, body: null, failure };
  };
  let res;
  try {
    res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // The error object can carry the address; say only that nothing came back.
    return fail("no response");
  }
  if (!res.ok) return fail(`HTTP ${res.status}`);
  try {
    return { ok: true, body: await res.json(), failure: null };
  } catch {
    return fail("no response");
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Stops the run, with a fixed sentence, unless the two settings are there.
function requireCredentials() {
  if (!process.env.PB_CLIENT_ID || !process.env.PB_CLIENT_SECRET) {
    console.error("PB_CLIENT_ID / PB_CLIENT_SECRET are not set.");
    process.exit(1);
  }
}

// Signs in (read-only) and returns the headers every later request carries.
async function signIn() {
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
  return { headers: { Authorization: `Bearer ${token}` } };
}

module.exports = {
  PB_BASE,
  CLINIC_TZ,
  PAUSE_MS,
  TIMEOUT_MS,
  dayBounds,
  failStep,
  request,
  sleep,
  requireCredentials,
  signIn,
};
