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
  LOOKUP_BUDGET_MS,
  LOOKUP_SPACING_MS,
  LOOKUPS_AT_ONCE,
  runLookups,
  type LookupJob,
} from "./lookup-pool";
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
  // Only on the first stage of a reply: the insurance look-ups are still
  // running (those rows say "checking").
  checking?: true;
  cancelled: number;
  rows: AppointmentRow[];
}

// Practice Better could not be reached (or answered with an error).
export class PracticeBetterUnavailable extends Error {}

// The limiter is lookup-pool.ts; these names stay for the tests and the docs.
export const INSURANCE_LOOKUPS_AT_ONCE = LOOKUPS_AT_ONCE;
export const INSURANCE_LOOKUP_BUDGET_MS = LOOKUP_BUDGET_MS;
export const INSURANCE_LOOKUP_SPACING_MS = LOOKUP_SPACING_MS;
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
    // Called with the list before the insurance look-ups run, when there
    // are any to run: the page shows it while they do.
    onList?: (reply: AppointmentsReply) => void;
  } = {}
): Promise<{ reply: AppointmentsReply; patientIds: string[] }> {
  const fetchDay = deps.fetchDay ?? fetchDaySessionItems;
  const fetchRecord = deps.fetchRecord ?? sharedTokenFetchRecord();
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
  const { found: insurance, jobs } = insuranceLookups(
    insuranceIds,
    today,
    fetchRecord,
    deps.memo
  );
  const base = {
    day,
    today,
    fetchedAt: new Date(nowMs).toISOString(),
    complete: fetched.complete,
    cancelled,
  };
  if (jobs.length > 0 && deps.onList) {
    const checking = new Set(insuranceIds.filter((id) => !insurance.has(id)));
    deps.onList({
      ...base,
      checking: true,
      rows: appointmentRows(appointments, patients, insurance, checking),
    });
  }
  await runLookups(jobs);

  return {
    reply: {
      ...base,
      rows: appointmentRows(appointments, patients, insurance),
    },
    patientIds: [...new Set(patients.map((p) => p.id))],
  };
}

// What the look-ups learn goes into `found`. A patient with no entry there
// is "unknown": the look-up threw, found no record, found a record that says
// nothing, or did not finish in time. "None on file" is only ever what
// Practice Better answered. `found` already holds everyone the memo knows;
// `jobs` is one look-up for each of the others, to be run by runLookups
// (alone, or with other kinds of look-up in one budget).
export function insuranceLookups(
  pbClientIds: string[],
  learntOn: string,
  fetchRecord: (pbClientId: string) => Promise<unknown>,
  memo: InsuranceMemo = processMemo
): { found: Map<string, InsuranceFound>; jobs: LookupJob[] } {
  const state = memo as MemoState;
  if (state.day !== learntOn) {
    state.day = learntOn;
    state.yes.clear();
  }
  const found = new Map<string, InsuranceFound>();
  const jobs: LookupJob[] = [];
  for (const id of pbClientIds) {
    const known = state.yes.get(id);
    if (known) {
      found.set(id, known);
      continue;
    }
    jobs.push(async (open) => {
      try {
        const answer = insuranceFromRecord(await fetchRecord(id));
        if (!answer) return;
        if (answer.onFile) {
          if (state.yes.size >= MEMO_MAX) state.yes.clear();
          state.yes.set(id, answer);
        }
        if (open()) found.set(id, answer);
      } catch {
        console.error("PB insurance lookup failed");
      }
    });
  }
  return { found, jobs };
}
