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

const clinicDay = (ms: number) =>
  new Date(ms).toLocaleDateString("en-CA", { timeZone: CLINIC_TZ });

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const asObject = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const fullName = (profile: Record<string, unknown> | undefined) =>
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

// Practice Better's list of sessions, read defensively: it is someone
// else's data, and a field that is missing or of another type loses that
// one field, never the row. Dropped (and not counted): no id, no start
// time, an unreadable one, or a start on another clinic day than `dayYmd`
// in the clinic's timezone. Cancelled sessions of the day are left out and
// counted, so the page can say how many there were.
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
    if (item.cancelled === true) {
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
    const status = item.paymentStatus;

    appointments.push({
      id,
      at: new Date(startMs).toISOString(),
      pbClientId: text(client?.id),
      pbName: fullName(asObject(client?.profile)),
      service: text(asObject(item.service)?.name),
      practitioner: fullName(asObject(asObject(item.consultant)?.profile)),
      feeCents: feeCentsOf(item.fee),
      paymentStatus:
        typeof status === "string" && PAYMENT_STATUSES.includes(status)
          ? (status as PaymentStatus)
          : null,
      noShow: item.confirmationStatus === "noshow",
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
// text. Never shortened — a note is read whole.
export function noteText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const plain = raw
    .replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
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
// copy of COPAY_PATTERN in scripts/pb-shape-lib.js (a script cannot import
// from src); appointments.test.ts holds the two together.
const COPAY_PATTERN =
  /\bco[\s-]?pay(?:ment)?s?\b\s*[:=-]?\s*\$?\s*(\d{1,5}(?:\.\d{1,2})?)(?![\d,])/i;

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

// Insurance as one client record (fetched by itself) says it. A record that
// has a profile but no policies means "none on file"; a reply with no
// profile at all says nothing, and that is null — not "none".
export function insuranceFromRecord(record: unknown): InsuranceFound | null {
  const profile = asObject(asObject(record)?.profile);
  if (!profile) return null;
  const policies = asObject(profile.healthInsuranceProfile)?.policies;
  if (!Array.isArray(policies) || policies.length === 0) {
    return { onFile: false, payer: null };
  }
  const payers = policies
    .map((p) => text(asObject(asObject(p)?.payer)?.name))
    .filter((name): name is string => name !== null);
  return { onFile: true, payer: payers.length ? payers.join(", ") : null };
}

export type InsuranceStatus = "on_file" | "none" | "unknown";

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

// The list's rows, one per appointment (a patient seen twice has two).
// `insurance` is keyed by Practice Better client id; a patient booked into
// an insurance service with no entry there is "unknown" — we did not find
// out, which is not the same as "none on file".
export function appointmentRows(
  appointments: DayAppointment[],
  patients: KnownPatient[],
  insurance: Map<string, InsuranceFound>
): AppointmentRow[] {
  const byPbId = new Map(
    patients.filter((p) => p.pb_client_id).map((p) => [p.pb_client_id!, p])
  );
  return appointments.map((a) => {
    const group = a.pbClientId === null;
    const patient = group ? undefined : byPbId.get(a.pbClientId!);
    const ours = patient
      ? `${patient.first_name ?? ""} ${patient.last_name ?? ""}`.trim()
      : "";
    let found: InsuranceFound | undefined;
    if (a.pbClientId !== null) found = insurance.get(a.pbClientId);
    return {
      id: a.id,
      at: a.at,
      patientId: patient?.id ?? null,
      name: group ? "Group session" : ours || a.pbName || "Name not available",
      group,
      service: a.service,
      practitioner: a.practitioner,
      fee: feeShown(a.feeCents, a.internalNotes),
      paymentStatus: a.paymentStatus,
      noShow: a.noShow,
      insurance: !isInsuranceService(a.service)
        ? null
        : !found
          ? { status: "unknown", payer: null }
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
function utcDay(ymd: string): number | null {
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
