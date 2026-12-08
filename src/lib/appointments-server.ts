// One clinic day's appointments for the dashboard's Appointments tab:
// Practice Better's sessions for the day, names joined from our patients
// table, and "insurance on file" for each insurance patient. Rules for what
// a session means and what a row shows: appointments.ts.
//
// Insurance is looked up on the patient's OWN Practice Better record, one
// request per patient, because the client record inside a session does not
// carry it (checked against Practice Better on 2026-12-07).
//
// Fees, notes and insurance go nowhere but the value this returns: not into
// a cache table, not into a log line, not into an error message. This file
// writes nothing to the database.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AppointmentRow,
  appointmentRows,
  clinicNoon,
  InsuranceFound,
  insuranceFromRecord,
  isInsuranceService,
  KnownPatient,
  parsePbAppointments,
} from "./appointments";
import {
  clinicDayBounds,
  fetchClientRecord,
  fetchDaySessionItems,
  getPbToken,
} from "./practice-better";

export interface AppointmentsReply {
  // The clinic day listed.
  day: string;
  // The clinic's today, for the page's "Today".
  today: string;
  // ISO
  fetchedAt: string;
  // false = the day had more sessions than were read.
  complete: boolean;
  cancelled: number;
  rows: AppointmentRow[];
}

// Practice Better could not be reached (or answered with an error).
export class PracticeBetterUnavailable extends Error {}

export const INSURANCE_LOOKUPS_AT_ONCE = 4;
// Practice Better allows 5 requests a second, and a day needs a look-up
// for every patient with an insurance appointment. Past this the list is
// shown with what is known.
export const INSURANCE_LOOKUP_BUDGET_MS = 8_000;
// Look-ups START at least this far apart (still at most
// INSURANCE_LOOKUPS_AT_ONCE running): four quick answers in a row would
// otherwise be four requests in a few milliseconds, and Practice Better's
// 5 a second is for everything the clinic does — the kiosk's check-ins
// and the rooms board's schedule share it. The first starts at once.
export const INSURANCE_LOOKUP_SPACING_MS = 150;
const MEMO_MAX = 2_000;

// What was learnt about who has insurance on file. Only a "yes" is kept: a
// "no" may change the minute the patient adds a policy, so it is asked
// again. A yes is kept for the clinic day it was learnt on only.
export interface InsuranceMemo {
  readonly __memo: true;
}

interface MemoState extends InsuranceMemo {
  day: string;
  yes: Map<string, InsuranceFound>;
}

export function createInsuranceMemo(): InsuranceMemo {
  return { __memo: true, day: "", yes: new Map() } as MemoState;
}

// One per server process.
const processMemo = createInsuranceMemo();

// The default look-up for ONE load: the sign-in to Practice Better is asked
// for once, on the first look-up (a day with no insurance appointment asks
// for none), and every look-up of the load carries it. If the sign-in
// fails, every look-up of the load fails with it.
function sharedTokenFetchRecord(): (pbClientId: string) => Promise<unknown> {
  let token: Promise<string> | undefined;
  return async (pbClientId) => {
    token ??= getPbToken();
    return fetchClientRecord(pbClientId, await token);
  };
}

export async function loadAppointments(
  supabase: SupabaseClient,
  day: string,
  nowMs: number,
  deps: {
    fetchDay?: typeof fetchDaySessionItems;
    fetchRecord?: (pbClientId: string) => Promise<unknown>;
    memo?: InsuranceMemo;
  } = {}
): Promise<{ reply: AppointmentsReply; patientIds: string[] }> {
  const fetchDay = deps.fetchDay ?? fetchDaySessionItems;
  const fetchRecord = deps.fetchRecord ?? sharedTokenFetchRecord();
  const memo = (deps.memo ?? processMemo) as MemoState;
  const today = clinicDayBounds(new Date(nowMs)).day;

  let fetched: { items: unknown[]; complete: boolean };
  try {
    fetched = await fetchDay(clinicNoon(day));
  } catch {
    console.error("PB appointments fetch failed");
    throw new PracticeBetterUnavailable("practice better unavailable");
  }
  const { appointments, cancelled } = parsePbAppointments(fetched.items, day);

  const pbIds = [
    ...new Set(
      appointments
        .map((a) => a.pbClientId)
        .filter((id): id is string => id !== null)
    ),
  ];
  let patients: KnownPatient[] = [];
  if (pbIds.length > 0) {
    const { data, error } = await supabase
      .from("patients")
      .select("id, first_name, last_name, pb_client_id")
      .in("pb_client_id", pbIds);
    if (error) throw new Error("patients fetch failed");
    patients = (data ?? []) as KnownPatient[];
  }

  const insuranceIds = [
    ...new Set(
      appointments
        .filter((a) => isInsuranceService(a.service) && a.pbClientId)
        .map((a) => a.pbClientId!)
    ),
  ];
  const insurance = await lookUpInsurance(
    insuranceIds,
    memo,
    clinicDayBounds(new Date(nowMs)).day,
    fetchRecord
  );

  return {
    reply: {
      day,
      today,
      fetchedAt: new Date(nowMs).toISOString(),
      complete: fetched.complete,
      cancelled,
      rows: appointmentRows(appointments, patients, insurance),
    },
    patientIds: [...new Set(patients.map((p) => p.id))],
  };
}

// A patient with no entry in the result is "unknown": the look-up threw,
// found no record, found a record that says nothing, or did not finish in
// time. "None on file" is only ever what Practice Better answered.
async function lookUpInsurance(
  pbClientIds: string[],
  memo: MemoState,
  learntOn: string,
  fetchRecord: (pbClientId: string) => Promise<unknown>
): Promise<Map<string, InsuranceFound>> {
  if (memo.day !== learntOn) {
    memo.day = learntOn;
    memo.yes.clear();
  }
  const found = new Map<string, InsuranceFound>();
  const queue: string[] = [];
  for (const id of pbClientIds) {
    const known = memo.yes.get(id);
    if (known) found.set(id, known);
    else queue.push(id);
  }
  if (queue.length === 0) return found;

  // Set once the budget is spent: no new look-ups start, and answers that
  // arrive later are not added to what is returned.
  let closed = false;
  const lookUp = async (id: string) => {
    try {
      const answer = insuranceFromRecord(await fetchRecord(id));
      if (!answer) return;
      if (answer.onFile) {
        if (memo.yes.size >= MEMO_MAX) memo.yes.clear();
        memo.yes.set(id, answer);
      }
      if (!closed) found.set(id, answer);
    } catch {
      console.error("PB insurance lookup failed");
    }
  };
  // Each start takes the next free slot, INSURANCE_LOOKUP_SPACING_MS after
  // the one before; the first is now. Measured on the monotonic clock, so a
  // change of the wall clock cannot stretch a wait. The waits are kept so
  // that none is left running once this returns.
  let nextStart = performance.now();
  const waits = new Set<{
    timer: ReturnType<typeof setTimeout>;
    done: () => void;
  }>();
  const takeTurn = async () => {
    const now = performance.now();
    const at = Math.max(now, nextStart);
    nextStart = at + INSURANCE_LOOKUP_SPACING_MS;
    if (at <= now) return;
    await new Promise<void>((resolve) => {
      const wait = {
        done: resolve,
        timer: setTimeout(() => {
          waits.delete(wait);
          resolve();
        }, at - now),
      };
      waits.add(wait);
    });
  };
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      if (closed) return;
      await takeTurn();
      if (closed) return;
      await lookUp(id);
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, INSURANCE_LOOKUP_BUDGET_MS);
  });
  try {
    const workers = Array.from(
      { length: Math.min(INSURANCE_LOOKUPS_AT_ONCE, queue.length) },
      worker
    );
    await Promise.race([Promise.all(workers), budget]);
  } finally {
    closed = true;
    clearTimeout(timer);
    // A worker waiting for its turn is let go; it sees `closed` and stops.
    for (const wait of waits) {
      clearTimeout(wait.timer);
      wait.done();
    }
    waits.clear();
  }
  return found;
}
