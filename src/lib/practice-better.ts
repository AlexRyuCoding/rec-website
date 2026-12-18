export const PB_BASE = "https://api.practicebetter.io";
import { CLINIC_TZ } from "./clinic-time";
import { fetchWithTimeout } from "./fetch-timeout";

export { CLINIC_TZ };

// Every call here gives up after this long. A Practice Better request
// that never settles would otherwise hold a kiosk check-in (which waits
// for the appointment snapshot) until the platform kills the function;
// with a limit it fails open in a few seconds, as it does for an outage.
// A check-in makes at most two calls (token, then sessions), so the worst
// case is twice this.
export const PB_TIMEOUT_MS = 5_000;
// A page of 100 client records for the bulk sync is a bigger answer.
export const PB_LIST_TIMEOUT_MS = 20_000;

// The sign-in token is reused until shortly before it expires instead of
// asking for a new one on every call: Practice Better's 10,000 requests a
// day are shared by everything the clinic does, and a check-in then costs
// one request less. It lives only in this server's memory, is never logged
// and never sent to a browser, and is weaker than PB_CLIENT_SECRET, which
// the server holds anyway.
const TOKEN_MAX_MS = 30 * 60_000;
const TOKEN_DEFAULT_MS = 5 * 60_000;
const TOKEN_MARGIN_MS = 60_000;
// `value` is set once the sign-in has answered.
let cached: { token: Promise<string>; until: number; value?: string } | null =
  null;

export function getPbToken(): Promise<string> {
  if (cached && Date.now() < cached.until) return cached.token;
  // Callers arriving while a sign-in is on its way share it.
  const entry: NonNullable<typeof cached> = {
    token: requestPbToken().then(({ token, lifetimeMs }) => {
      entry.until =
        Date.now() + Math.min(lifetimeMs, TOKEN_MAX_MS) - TOKEN_MARGIN_MS;
      entry.value = token;
      return token;
    }),
    until: Infinity,
  };
  cached = entry;
  // A failed sign-in is not remembered: the next call asks again.
  entry.token.catch(() => {
    if (cached === entry) cached = null;
  });
  return entry.token;
}

// Practice Better refused `token` (401): forget it if it is the one held, so
// the next call signs in again. Without an argument, forgets whatever is
// held (tests).
export function forgetPbToken(token?: string): void {
  if (token === undefined || cached?.value === token) cached = null;
}

async function requestPbToken(): Promise<{
  token: string;
  lifetimeMs: number;
}> {
  if (!process.env.PB_CLIENT_ID || !process.env.PB_CLIENT_SECRET) {
    throw new Error("PB credentials not configured");
  }
  const res = await fetchWithTimeout(
    `${PB_BASE}/oauth2/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: process.env.PB_CLIENT_ID,
        client_secret: process.env.PB_CLIENT_SECRET,
        scope: "read",
      }),
    },
    PB_TIMEOUT_MS
  );
  if (!res.ok) throw new Error("Failed to get Practice Better token");
  const data = await res.json();
  if (typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("Failed to get Practice Better token");
  }
  const seconds = data.expires_in;
  return {
    token: data.access_token,
    lifetimeMs:
      typeof seconds === "number" && seconds > 0
        ? seconds * 1000
        : TOKEN_DEFAULT_MS,
  };
}

// A GET with the token. A 401 means Practice Better no longer accepts it
// (revoked, or expired early): it is forgotten, and the caller fails as
// before; the next call signs in afresh.
export async function pbGet(
  url: string,
  token: string,
  ms: number
): Promise<Response> {
  const res = await fetchWithTimeout(
    url,
    { headers: { Authorization: `Bearer ${token}` } },
    ms
  );
  if (res.status === 401) forgetPbToken(token);
  return res;
}

// Per the OpenAPI spec (api-docs.practicebetter.io/swagger.json):
// ClientSession.service is a ProfessionalService whose display name is .name
interface PbSession {
  sessionDate?: string;
  cancelled?: boolean;
  service?: { name?: string };
  consultant?: {
    profile?: { firstName?: string; lastName?: string };
  };
}

export interface PbSessionInfo {
  /** ISO timestamp of the session start */
  sessionDate: string;
  practitioner: string | null;
  serviceName: string | null;
}

// The clinic's calendar day containing `now`, as Practice Better wants
// it asked for. PB's date filters compare full timestamps (spec example:
// 1970-01-01T12:30:00-04:00), so a bare YYYY-MM-DD date_eq only matches
// sessions at exactly midnight: the whole clinic-local day is queried
// instead. The server may run in UTC, so the day and its UTC offset are
// worked out in the clinic's timezone.
export function clinicDayBounds(now: Date): {
  // YYYY-MM-DD
  day: string;
  gte: string;
  lte: string;
  // The day's first moment, as a UTC timestamp (for our own tables).
  startIso: string;
} {
  const day = now.toLocaleDateString("en-CA", { timeZone: CLINIC_TZ });
  const offset =
    new Intl.DateTimeFormat("en-US", {
      timeZone: CLINIC_TZ,
      timeZoneName: "longOffset",
    })
      .formatToParts(now)
      .find((p) => p.type === "timeZoneName")
      ?.value.replace("GMT", "") || "-08:00";
  const gte = `${day}T00:00:00${offset}`;
  return {
    day,
    gte,
    lte: `${day}T23:59:59${offset}`,
    startIso: new Date(gte).toISOString(),
  };
}

/**
 * Earliest non-cancelled Practice Better session for a client today
 * (clinic-local date), or null if none / the fetch fails.
 */
export async function fetchTodaySession(
  pbClientId: string
): Promise<PbSessionInfo | null> {
  const token = await getPbToken();
  const { day: today, gte, lte } = clinicDayBounds(new Date());

  const params = new URLSearchParams({
    records: pbClientId,
    date_gte: gte,
    date_lte: lte,
  });
  const res = await pbGet(
    `${PB_BASE}/consultant/sessions?${params}`,
    token,
    PB_TIMEOUT_MS
  );
  if (!res.ok) {
    console.error("PB sessions fetch failed:", res.status);
    return null;
  }

  const data = await res.json();
  const sessions = ((data.items ?? []) as PbSession[])
    .filter(
      (s) =>
        !s.cancelled &&
        s.sessionDate &&
        // belt and suspenders on the range query above
        new Date(s.sessionDate).toLocaleDateString("en-CA", {
          timeZone: CLINIC_TZ,
        }) === today
    )
    .sort((a, b) => a.sessionDate!.localeCompare(b.sessionDate!));
  if (sessions.length === 0) return null;

  const appt = sessions[0];
  const profile = appt.consultant?.profile;
  return {
    sessionDate: appt.sessionDate!,
    practitioner: profile
      ? `${profile.firstName ?? ""} ${profile.lastName ?? ""}`.trim() || null
      : null,
    serviceName: appt.service?.name ?? null,
  };
}

export interface PbClientRecord {
  id: string;
  profile?: {
    firstName?: string;
    lastName?: string;
    emailAddress?: string;
    mobilePhone?: string;
    homePhone?: string;
  };
}

// `token`: one already had by the caller, so many records in a row cost one
// sign-in instead of one each. Without it, getPbToken's is used.
export async function fetchClientRecord(
  recordId: string,
  token?: string
): Promise<PbClientRecord | null> {
  token ??= await getPbToken();
  const res = await pbGet(
    `${PB_BASE}/consultant/records/${encodeURIComponent(recordId)}`,
    token,
    PB_TIMEOUT_MS
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`PB record fetch failed: ${res.status}`);
  return (await res.json()) as PbClientRecord;
}

// How many items Practice Better returns at most per request.
const PAGE_LIMIT = 100;

// Walks a Practice Better list with the before_id cursor and returns the raw
// items. `complete` is false if there were more than `maxPages` pages could be read.
// Throws (with `failure` and the status) if Practice Better refuses.
async function fetchPagedItems(
  path: string,
  baseParams: Record<string, string>,
  maxPages: number,
  failure: string,
  token: string
): Promise<{ items: unknown[]; complete: boolean }> {
  const items: unknown[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;

  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({
      ...baseParams,
      limit: String(PAGE_LIMIT),
    });
    if (cursor) params.set("before_id", cursor);
    const res = await pbGet(
      `${PB_BASE}${path}?${params}`,
      token,
      PB_LIST_TIMEOUT_MS
    );
    if (!res.ok) throw new Error(`${failure}: ${res.status}`);
    const data = (await res.json()) as { items?: unknown[]; hasMore?: boolean };

    let added = 0;
    let lastId: string | null = null;
    for (const item of data.items ?? []) {
      const id = (item as { id?: unknown } | null)?.id;
      if (typeof id !== "string" || seen.has(id)) continue;
      seen.add(id);
      items.push(item);
      lastId = id;
      added++;
    }
    if (!data.hasMore) return { items, complete: true };
    // More to come, but this page brought nothing new: the cursor is not
    // moving (records taught us before_id / after_id walk opposite ways).
    // Stop rather than ask for the same page again.
    if (added === 0 || !lastId) return { items, complete: false };
    cursor = lastId;
  }
  return { items, complete: false };
}

// A clinic day is one page; the cap is only there so a surprise in the
// paging can never turn one refresh into a stream of requests.
const SESSIONS_MAX_PAGES = 4;

/**
 * Every Practice Better session of the clinic's day containing `now`, all
 * clients — the raw items, to be read with parsePbSessions (expected.ts).
 * `complete` is false if there were more than could be fetched. Throws if
 * Practice Better cannot be reached or refuses.
 *
 * Costs one token request plus one request per 100 sessions — no token
 * request when the caller hands over one it already has (`token`; the Daily
 * Brief signs in once for its whole load). The Expected list calls it only
 * through the shared cache in expected-server.ts; the dashboard's
 * Appointments list (appointments-server.ts) calls it straight, for any one
 * day, because it may keep nothing — fees and notes are never stored — and
 * it loads only while the tab is open. Both without a token.
 */
export async function fetchDaySessionItems(
  now: Date,
  token?: string
): Promise<{ items: unknown[]; complete: boolean }> {
  token ??= await getPbToken();
  const { gte, lte } = clinicDayBounds(now);
  return fetchPagedItems(
    "/consultant/sessions",
    { date_gte: gte, date_lte: lte },
    SESSIONS_MAX_PAGES,
    "PB day sessions fetch failed",
    token
  );
}

// The open tasks of the team (the Herbal Med orders are `consultant` tasks),
// raw, to be read with parsePbTasks (brief.ts). Pages walk with before_id as
// fetchDaySessionItems does; at most 3 pages of 100, then `complete` is
// false. Throws if Practice Better cannot be reached or refuses. With a
// token the caller already has, no sign-in of its own.
const TASKS_MAX_PAGES = 3;
export async function fetchOpenTaskItems(token?: string): Promise<{
  items: unknown[];
  complete: boolean;
}> {
  token ??= await getPbToken();
  return fetchPagedItems(
    "/consultant/reminders",
    { completed: "false", type: "consultant" },
    TASKS_MAX_PAGES,
    "PB tasks fetch failed",
    token
  );
}

// One patient's form requests, raw, one page of 100: `complete` is false
// when Practice Better says there are more. With a token the caller already
// has, a run of patients costs one sign-in. Throws on a non-2xx.
export async function fetchFormRequestItems(
  recordId: string,
  token?: string
): Promise<{ items: unknown[]; complete: boolean }> {
  token ??= await getPbToken();
  const params = new URLSearchParams({ records: recordId, limit: "100" });
  const res = await pbGet(
    `${PB_BASE}/consultant/formrequests?${params}`,
    token,
    PB_TIMEOUT_MS
  );
  if (!res.ok) throw new Error(`PB form requests fetch failed: ${res.status}`);
  const data = (await res.json()) as { items?: unknown[]; hasMore?: boolean };
  return { items: data.items ?? [], complete: !data.hasMore };
}

// The clinic's active client packages (confirmed, not expired), all
// clients, raw, to be read with parsePbPackages (appointments.ts). Newest
// first, walked with before_id like the other lists; at most 3 pages of
// 100, then `complete` is false. The list does not carry the sessions
// booked against a package: fetchPackageInstance does. Throws on a non-2xx.
const PACKAGES_MAX_PAGES = 3;
export async function fetchActivePackageItems(token?: string): Promise<{
  items: unknown[];
  complete: boolean;
}> {
  token ??= await getPbToken();
  return fetchPagedItems(
    "/consultant/packages/instances",
    { status: "confirmed", expired: "false" },
    PACKAGES_MAX_PAGES,
    "PB packages fetch failed",
    token
  );
}

// One package instance, fetched by itself: the only way Practice Better
// lists the sessions booked against it (`sessionHistory`). Throws on a
// non-2xx.
export async function fetchPackageInstance(
  instanceId: string,
  token?: string
): Promise<unknown> {
  token ??= await getPbToken();
  const res = await pbGet(
    `${PB_BASE}/consultant/packages/instances/${encodeURIComponent(instanceId)}`,
    token,
    PB_TIMEOUT_MS
  );
  if (!res.ok) throw new Error(`PB package fetch failed: ${res.status}`);
  return res.json();
}
