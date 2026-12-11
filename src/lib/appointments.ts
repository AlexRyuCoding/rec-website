// The dashboard's Appointments list: one clinic day of Practice Better
// sessions, with what the front desk wants beside each — fee, paid,
// insurance on file, internal notes. Pure: what a Practice Better reply
// means to us and what a row shows. Fetching it is the server's job.
//
// Two rules this file keeps, on purpose:
// - A fee Practice Better did not send is null (shown as "—"), never 0.
//   Zero is a fee: a visit that costs nothing is not a visit we know
//   nothing about.
// - Practice Better's `sessionNotes` — the clinical chart note — is never
//   read or copied. The parser copies only the fields named below, so a
//   field added to Practice Better's reply tomorrow cannot reach a page.

import { CLINIC_TZ } from "./clinic-time";

export type PaymentStatus = "unpaid" | "partial" | "paid";

// One Practice Better session, reduced to what the list shows.
export interface DayAppointment {
  // The session's id.
  id: string;
  // ISO start.
  at: string;
  // null = a group session.
  pbClientId: string | null;
  // The name inside Practice Better's reply.
  pbName: string | null;
  service: string | null;
  practitioner: string | null;
  // null = Practice Better sent none.
  feeCents: number | null;
  paymentStatus: PaymentStatus | null;
  noShow: boolean;
  // This appointment's own, newest first.
  internalNotes: string[];
  bookingNote: string | null;
}

export interface InsuranceFound {
  onFile: boolean;
  payer: string | null;
}

export const clinicDay = (ms: number) =>
  new Date(ms).toLocaleDateString("en-CA", { timeZone: CLINIC_TZ });

export const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

export const asObject = (
  value: unknown
): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export const fullName = (profile: Record<string, unknown> | undefined) =>
  `${text(profile?.firstName) ?? ""} ${text(profile?.lastName) ?? ""}`.trim() ||
  null;

// Practice Better sends the fee as { amount, currency } with the amount in
// whole cents. Anything else — a word, a negative, a number in a string —
// is "no fee known", not a guess.
function feeCentsOf(fee: unknown): number | null {
  const amount = asObject(fee)?.amount;
  return typeof amount === "number" && Number.isInteger(amount) && amount >= 0
    ? amount
    : null;
}

const PAYMENT_STATUSES: readonly string[] = ["unpaid", "partial", "paid"];

// The payment status, trimmed and in any capitals ("Paid", " paid "); any
// other word is null, not a guess.
function paymentStatusOf(value: unknown): PaymentStatus | null {
  if (typeof value !== "string") return null;
  const word = value.trim().toLowerCase();
  return PAYMENT_STATUSES.includes(word) ? (word as PaymentStatus) : null;
}

// The confirmation status trimmed and lower-cased ("" when it is not a
// word). A no-show is "noshow" once spaces, hyphens and underscores are
// also gone ("No Show", "no-show", "no_show").
const confirmationOf = (value: unknown): string =>
  typeof value === "string" ? value.trim().toLowerCase() : "";

// Practice Better's list of sessions, read defensively: it is someone
// else's data, and a field that is missing or of another type loses that
// one field, never the row. Dropped (and not counted): no id, no start
// time, an unreadable one, or a start on another clinic day than `dayYmd`
// in the clinic's timezone. Cancelled sessions of the day (`cancelled`, or
// a confirmation status "cancelled" / "canceled") are left out and counted,
// so the page can say how many there were.
export function parsePbAppointments(
  items: unknown,
  dayYmd: string
): { appointments: DayAppointment[]; cancelled: number } {
  const appointments: DayAppointment[] = [];
  let cancelled = 0;
  if (!Array.isArray(items)) return { appointments, cancelled };
  for (const raw of items) {
    const item = asObject(raw);
    if (!item) continue;
    const id = text(item.id);
    const at = text(item.sessionDate);
    if (!id || !at) continue;
    const startMs = Date.parse(at);
    if (Number.isNaN(startMs) || clinicDay(startMs) !== dayYmd) continue;
    const confirmation = confirmationOf(item.confirmationStatus);
    if (
      item.cancelled === true ||
      confirmation === "cancelled" ||
      confirmation === "canceled"
    ) {
      cancelled++;
      continue;
    }

    const client = asObject(item.clientRecord);
    const history = Array.isArray(item.internalNotesHistory)
      ? item.internalNotesHistory
      : [];
    // Practice Better sends the history oldest first; the list shows the
    // newest first.
    const internalNotes = history
      .map((entry) => noteText(asObject(entry)?.notes))
      .filter((note): note is string => note !== null)
      .reverse();

    appointments.push({
      id,
      at: new Date(startMs).toISOString(),
      pbClientId: text(client?.id),
      pbName: fullName(asObject(client?.profile)),
      service: text(asObject(item.service)?.name),
      practitioner: fullName(asObject(asObject(item.consultant)?.profile)),
      feeCents: feeCentsOf(item.fee),
      paymentStatus: paymentStatusOf(item.paymentStatus),
      noShow: confirmation.replace(/[\s_-]/g, "") === "noshow",
      internalNotes,
      bookingNote: noteText(item.notes),
    });
  }
  appointments.sort(
    (a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id)
  );
  return { appointments, cancelled };
}

// A note as plain lines. Practice Better's notes are small HTML pieces
// ("<p>COPAY $10</p>"): block ends become line breaks, other tags go, and
// the entities are decoded AFTER the tags are removed so "&lt;3" stays
// text. Only a real tag goes — "<", an optional "/", a LETTER, then no
// "<" or ">" up to ">" — so a typed "BP <120 ... >150" or "a -> b" stays
// as written. Never shortened — a note is read whole.
export function noteText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const plain = raw
    .replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, "\n")
    .replace(/<\/?[a-z][^<>]*>/gi, "")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&amp;/g, "&")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return plain || null;
}

// The first amount after "copay" / "co-pay" / "co pay", any capitals. A
// comma or a period may follow it ("COPAY $10, Visit 4/5"), but not a
// digit, "%", or a comma, period or slash with more digits: a percentage,
// a fraction, a date, a thousands separator or an amount it cannot read
// whole ("copay 12.5%", "COPAY 12/10/2026", "$1,000", "$10.505") is not a
// co-pay, and then none is found. A copy of
// COPAY_PATTERN in scripts/pb-shape-lib.js (a script cannot import from
// src); appointments.test.ts holds the two together.
const COPAY_PATTERN =
  /\bco[\s-]?pay(?:ment)?s?\b\s*[:=-]?\s*\$?\s*(\d{1,5}(?:\.\d{1,2})?)(?![\d%]|[,./]\d)/i;

// The co-pay a note names, in cents; null when it names none ("copay
// waived", "COPAY: N/A").
export function copayFromNote(note: string): number | null {
  const match = COPAY_PATTERN.exec(note);
  return match ? Math.round(Number(match[1]) * 100) : null;
}

// What the fee column shows. The fee Practice Better sent comes first; when
// it sent none or 0 (insurance visits are booked at 0 and the co-pay is
// written in a note), the newest internal note that names a co-pay stands
// in, and says so. With nothing to go on, 0 stays 0 and unknown stays null.
export function feeShown(
  feeCents: number | null,
  internalNotes: string[]
): { cents: number | null; fromNote: boolean } {
  if (feeCents !== null && feeCents > 0) {
    return { cents: feeCents, fromNote: false };
  }
  for (const note of internalNotes) {
    const copay = copayFromNote(note);
    if (copay !== null) return { cents: copay, fromNote: true };
  }
  return { cents: feeCents, fromNote: false };
}

// "$10", "$10.50", "$1,000": cents only when they are not zero.
export function formatMoney(cents: number): string {
  const whole = Math.round(cents);
  const dollars = Math.trunc(whole / 100);
  const rest = Math.abs(whole % 100);
  const shown = dollars.toLocaleString("en-US");
  return rest === 0
    ? `$${shown}`
    : `$${shown}.${String(rest).padStart(2, "0")}`;
}

// An insurance service: the name begins with the word "Insurance". A copy
// of isInsuranceServiceName in scripts/pb-shape-lib.js, held together by
// the test.
export function isInsuranceService(name: string | null): boolean {
  return typeof name === "string" && /^\s*insurance\b/i.test(name);
}

// Insurance as one client record (fetched by itself) says it. "None on
// file" only when the record has a profile and its healthInsuranceProfile
// is absent or null, or holds no policies (absent, null or []). "On file"
// only when the policies are a list with at least one object in it. Any
// other shape — a profile or a list of another type, a list of no objects,
// no profile at all — says nothing, and that is null: never "none".
export function insuranceFromRecord(record: unknown): InsuranceFound | null {
  const none = { onFile: false, payer: null };
  const profile = asObject(asObject(record)?.profile);
  if (!profile) return null;
  const insurance = profile.healthInsuranceProfile;
  if (insurance === undefined || insurance === null) return none;
  const profileOfInsurance = asObject(insurance);
  if (!profileOfInsurance) return null;
  const policies = profileOfInsurance.policies;
  if (policies === undefined || policies === null) return none;
  if (!Array.isArray(policies)) return null;
  if (policies.length === 0) return none;
  const found = policies
    .map((p) => asObject(p))
    .filter((p): p is Record<string, unknown> => p !== undefined);
  if (found.length === 0) return null;
  const payers = [
    ...new Set(
      found
        .map((p) => text(asObject(p.payer)?.name))
        .filter((name): name is string => name !== null)
    ),
  ];
  return { onFile: true, payer: payers.length ? payers.join(", ") : null };
}

// Prepaid visits: Practice Better's session says nothing about a package.
// Only a package, fetched by itself, lists the sessions booked against it
// (`sessionHistory`, "only populated when retrieving a single package
// instance" — the spec). So the list of active packages is read once, and
// a package is fetched by itself only when its holder is on the day's list.
export type PrepaidStatus = "paid" | "unpaid";

export interface ActivePackage {
  id: string;
  pbClientId: string;
  // Paid in full, or a package that costs nothing.
  paid: boolean;
}

// Practice Better's list of package instances (asked for confirmed and not
// expired), read defensively: no id or no client record = dropped; a
// cancelled or expired one that slips through = dropped. Copies only id,
// client id and whether it is paid.
export function parsePbPackages(items: unknown): ActivePackage[] {
  if (!Array.isArray(items)) return [];
  const out: ActivePackage[] = [];
  for (const raw of items) {
    const item = asObject(raw);
    const id = text(item?.id);
    const pbClientId = text(asObject(item?.clientRecord)?.id);
    if (!item || !id || !pbClientId) continue;
    if (item.expired === true) continue;
    if (confirmationOf(item.confirmationStatus) === "cancelled") continue;
    out.push({
      id,
      pbClientId,
      paid:
        paymentStatusOf(item.paymentStatus) === "paid" ||
        feeCentsOf(item.fee) === 0,
    });
  }
  return out;
}

// The ids of the sessions one package instance (fetched by itself) lists
// as booked against it. Anything unreadable = none.
export function packageSessionIds(instance: unknown): string[] {
  const history = asObject(instance)?.sessionHistory;
  if (!Array.isArray(history)) return [];
  return history
    .map((s) => text(asObject(s)?.id))
    .filter((id): id is string => id !== null);
}

// "checking": only in the first stage of a reply, while the look-up runs.
export type InsuranceStatus = "on_file" | "none" | "unknown" | "checking";

export interface AppointmentRow {
  id: string;
  at: string;
  // Ours; null when not in our table.
  patientId: string | null;
  // Full name | "Group session" | "Name not available".
  name: string;
  group: boolean;
  service: string | null;
  practitioner: string | null;
  fee: { cents: number | null; fromNote: boolean };
  paymentStatus: PaymentStatus | null;
  // The visit is booked against one of the patient's active Practice Better
  // packages: "paid" = the package is paid for, so nothing is owed for this
  // visit. null = not known to be in a package (no package, or the look-up
  // did not answer) — which says nothing either way.
  prepaid: PrepaidStatus | null;
  noShow: boolean;
  // null = not an insurance service.
  insurance: { status: InsuranceStatus; payer: string | null } | null;
  internalNotes: string[];
  bookingNote: string | null;
}

export interface KnownPatient {
  id: string;
  first_name: string | null;
  last_name: string | null;
  pb_client_id: string | null;
}

// The name a row shows — the Appointments tab's, the brief's people and its
// herbal orders: our patient's first and last name, else the first of
// `others` that is there (Practice Better's name, …), else "Name not
// available".
export function shownName(
  patient: KnownPatient | undefined,
  ...others: (string | null)[]
): string {
  const ours = patient
    ? `${patient.first_name ?? ""} ${patient.last_name ?? ""}`.trim()
    : "";
  return ours || others.find((name) => !!name) || "Name not available";
}

// The list's rows, one per appointment (a patient seen twice has two). A
// group session has no fee of its own to show ("—"), whatever Practice
// Better sent.
// `insurance` is keyed by Practice Better client id; a patient booked into
// an insurance service with no entry there is "unknown" — we did not find
// out, which is not the same as "none on file". One in `checking` is still
// being looked up (the first stage of a reply).
export function appointmentRows(
  appointments: DayAppointment[],
  patients: KnownPatient[],
  insurance: Map<string, InsuranceFound>,
  checking: ReadonlySet<string> = new Set(),
  // By session id.
  prepaid: ReadonlyMap<string, PrepaidStatus> = new Map()
): AppointmentRow[] {
  const byPbId = new Map(
    patients.filter((p) => p.pb_client_id).map((p) => [p.pb_client_id!, p])
  );
  return appointments.map((a) => {
    const group = a.pbClientId === null;
    const patient = group ? undefined : byPbId.get(a.pbClientId!);
    let found: InsuranceFound | undefined;
    if (a.pbClientId !== null) found = insurance.get(a.pbClientId);
    return {
      id: a.id,
      at: a.at,
      patientId: patient?.id ?? null,
      name: group ? "Group session" : shownName(patient, a.pbName),
      group,
      service: a.service,
      practitioner: a.practitioner,
      fee: group
        ? { cents: null, fromNote: false }
        : feeShown(a.feeCents, a.internalNotes),
      paymentStatus: a.paymentStatus,
      prepaid: group ? null : (prepaid.get(a.id) ?? null),
      noShow: a.noShow,
      insurance: !isInsuranceService(a.service)
        ? null
        : !found
          ? {
              status: checking.has(a.pbClientId!) ? "checking" : "unknown",
              payer: null,
            }
          : found.onFile
            ? { status: "on_file", payer: found.payer }
            : { status: "none", payer: null },
      internalNotes: a.internalNotes,
      bookingNote: a.bookingNote,
    };
  });
}

// How many days either side of today a day may be asked for.
export const DAY_RANGE = 366;

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

// A calendar day as a UTC date, so arithmetic on it is arithmetic on days
// (never "add 24 hours", which is wrong on a clock-change day).
export function utcDay(ymd: string): number | null {
  const m = YMD.exec(ymd);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ms).toISOString().slice(0, 10) === ymd ? ms : null;
}

const DAY_MS = 86_400_000;

// The day a request asks for: YYYY-MM-DD, a real day, within DAY_RANGE of
// the clinic's today. No value = the clinic's today. null = not usable.
export function parseDay(value: string | null, nowMs: number): string | null {
  const today = clinicDay(nowMs);
  if (value === null) return today;
  const ms = utcDay(value);
  if (ms === null) return null;
  const apart = Math.round((ms - utcDay(today)!) / DAY_MS);
  return Math.abs(apart) <= DAY_RANGE ? value : null;
}

// The day `delta` days from `day`, counted as calendar days.
export function stepDay(day: string, delta: number): string {
  const ms = utcDay(day);
  if (ms === null) throw new Error(`Not a day: ${day}`);
  return new Date(ms + delta * DAY_MS).toISOString().slice(0, 10);
}

// An instant that is inside that clinic day, whatever the clock changes:
// 20:00 UTC is noon or 1 pm in the clinic.
export function clinicNoon(day: string): Date {
  return new Date(`${day}T20:00:00.000Z`);
}
