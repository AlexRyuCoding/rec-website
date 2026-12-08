// One load of the dashboard's Daily Brief: today's sessions and the team's
// open tasks from Practice Better (read at the same time), names joined from
// our patients table, and the per-patient look-ups behind them — forms for
// new patients, insurance on file, herbal receipts — all through ONE shared
// limiter (lookup-pool.ts). Rules for what any of it means: brief.ts.
//
// A part Practice Better could not give is null, never an empty list: a
// look-up that failed, did not finish or was incomplete is "unknown" (forms)
// or "not signed" (receipts), never a warning.
//
// Names, notes, task text, fees and form names go nowhere but the value this
// returns: not into a table, not into a log line, not into an error message.
// Practice Better's raw items only ever go into the parsers of brief.ts and
// appointments.ts, which copy the fields they name. The only thing kept is
// a memo of settled answers, by id, in the server's memory. This file writes
// nothing to the database.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isInsuranceService,
  parsePbAppointments,
  type DayAppointment,
  type KnownPatient,
} from "./appointments";
import { insuranceLookups, type InsuranceMemo } from "./appointments-server";
import {
  formsAnswer,
  glanceOf,
  herbalOrders,
  isHerbalTitle,
  isInitialVisit,
  orderDay,
  parsePbFormRequests,
  parsePbTasks,
  receiptSignedSince,
  visitsRunningOut,
  type FormRequestSeen,
  type FormsAnswer,
  type Glance,
  type HerbalOrder,
  type OpenTask,
  type VisitCount,
  type VisitsKind,
} from "./brief";
import { runLookups, type LookupJob } from "./lookup-pool";
import {
  clinicDayBounds,
  fetchClientRecord,
  fetchDaySessionItems,
  fetchFormRequestItems,
  fetchOpenTaskItems,
  getPbToken,
} from "./practice-better";

export interface BriefPerson {
  id: string;
  at: string;
  patientId: string | null;
  name: string;
  service: string | null;
  practitioner: string | null;
}

export interface BriefReply {
  day: string;
  fetchedAt: string;
  // null = Practice Better's sessions could not be read.
  today: null | {
    glance: Glance;
    cancelled: number;
    complete: boolean;
    newPatients: (BriefPerson & { forms: FormsAnswer })[];
    visits: (BriefPerson &
      VisitCount & { kind: VisitsKind; internalNotes: string[] })[];
    insurance: { none: number; unknown: number };
  };
  // null = the tasks could not be read.
  herbal: null | { orders: HerbalOrder[]; complete: boolean };
}

const MEMO_MAX = 2_000;

// What was learnt that cannot change within the clinic day: a patient's
// forms are all filled in; a herbal receipt is signed. Only those two
// settled answers are kept — never "missing", "none sent", "unknown" or
// "not signed". By id only, for the clinic day it was learnt on.
export interface BriefMemo {
  readonly __brief: true;
}

interface MemoState extends BriefMemo {
  day: string;
  formsComplete: Set<string>;
  receiptsSigned: Set<string>;
}

export function createBriefMemo(): BriefMemo {
  return {
    __brief: true,
    day: "",
    formsComplete: new Set(),
    receiptsSigned: new Set(),
  } as MemoState;
}

// One per server process.
const processMemo = createBriefMemo();

function remember(set: Set<string>, id: string) {
  if (set.size >= MEMO_MAX) set.clear();
  set.add(id);
}

// ONE sign-in for every look-up of the load, asked for on the first look-up
// (a day with none asks for none). If it fails, every look-up fails with it.
function sharedToken(): () => Promise<string> {
  let token: Promise<string> | undefined;
  return () => (token ??= getPbToken());
}

const NO_NAME = "Name not available";

export async function loadBrief(
  supabase: SupabaseClient,
  nowMs: number,
  deps: {
    fetchDay?: typeof fetchDaySessionItems;
    fetchTasks?: typeof fetchOpenTaskItems;
    fetchForms?: (
      pbClientId: string
    ) => Promise<{ items: unknown[]; complete: boolean }>;
    fetchRecord?: (pbClientId: string) => Promise<unknown>;
    memo?: BriefMemo;
    insuranceMemo?: InsuranceMemo;
  } = {}
): Promise<{ reply: BriefReply; patientIds: string[] }> {
  const now = new Date(nowMs);
  const day = clinicDayBounds(now).day;
  const fetchDay = deps.fetchDay ?? fetchDaySessionItems;
  const fetchTasks = deps.fetchTasks ?? fetchOpenTaskItems;
  const token = sharedToken();
  const fetchForms =
    deps.fetchForms ??
    (async (id: string) => fetchFormRequestItems(id, await token()));
  const fetchRecord =
    deps.fetchRecord ??
    (async (id: string) => fetchClientRecord(id, await token()));
  const memo = (deps.memo ?? processMemo) as MemoState;
  if (memo.day !== day) {
    memo.day = day;
    memo.formsComplete.clear();
    memo.receiptsSigned.clear();
  }

  // The two list reads start together; either failing nulls its own part.
  const [sessions, tasksRead] = await Promise.all([
    fetchDay(now).catch(() => {
      console.error("PB brief sessions fetch failed");
      return null;
    }),
    fetchTasks().catch(() => {
      console.error("PB brief tasks fetch failed");
      return null;
    }),
  ]);

  const parsed = sessions ? parsePbAppointments(sessions.items, day) : null;
  const appointments = parsed?.appointments ?? [];
  const individual = appointments
    .filter((a) => a.pbClientId !== null)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const tasks: OpenTask[] = tasksRead ? parsePbTasks(tasksRead.items) : [];
  const herbalTasks = tasks.filter((t) => isHerbalTitle(t.title));

  // Our patients, by Practice Better id.
  const pbIds = [
    ...new Set(
      [
        ...individual.map((a) => a.pbClientId),
        ...herbalTasks.map((t) => t.pbClientId),
      ].filter((id): id is string => id !== null)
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
  const byPbId = new Map(
    patients.filter((p) => p.pb_client_id).map((p) => [p.pb_client_id!, p])
  );
  const personOf = (a: DayAppointment): BriefPerson => {
    const ours = byPbId.get(a.pbClientId ?? "");
    const ourName = ours
      ? `${ours.first_name ?? ""} ${ours.last_name ?? ""}`.trim()
      : "";
    return {
      id: a.id,
      at: a.at,
      patientId: ours?.id ?? null,
      name: ourName || a.pbName || NO_NAME,
      service: a.service,
      practitioner: a.practitioner,
    };
  };

  // New patients: one row per patient, their earliest initial visit.
  const newAppointments: DayAppointment[] = [];
  const newSeen = new Set<string>();
  for (const a of individual) {
    if (!isInitialVisit(a.service) || newSeen.has(a.pbClientId!)) continue;
    newSeen.add(a.pbClientId!);
    newAppointments.push(a);
  }

  // Herbal receipts: only a patient with exactly one open order, and a day
  // to compare the receipt with.
  const ordersPerClient = new Map<string, number>();
  for (const t of herbalTasks) {
    if (t.pbClientId) {
      ordersPerClient.set(
        t.pbClientId,
        (ordersPerClient.get(t.pbClientId) ?? 0) + 1
      );
    }
  }
  // An incomplete task list cannot say "exactly one": another order may be
  // among the tasks not read, and its receipt would mark this one signed.
  const receiptTasks = herbalTasks.filter(
    (t) =>
      tasksRead?.complete === true &&
      t.pbClientId !== null &&
      ordersPerClient.get(t.pbClientId) === 1 &&
      orderDay(t) !== null
  );
  const signed = new Set<string>();
  for (const t of receiptTasks) {
    if (memo.receiptsSigned.has(t.id)) signed.add(t.id);
  }
  const receiptsToAsk = receiptTasks.filter((t) => !signed.has(t.id));

  const formsOf = new Map<string, FormsAnswer>();
  const newToAsk: string[] = [];
  for (const a of newAppointments) {
    const id = a.pbClientId!;
    if (memo.formsComplete.has(id)) formsOf.set(id, { status: "complete" });
    else newToAsk.push(id);
  }

  // One form-request fetch per patient, serving every reason for it.
  const wantsForms = new Set(newToAsk);
  const receiptOf = new Map<string, OpenTask>(
    receiptsToAsk.map((t) => [t.pbClientId!, t])
  );
  const askIds = [
    ...newToAsk,
    ...receiptsToAsk
      .map((t) => t.pbClientId!)
      .filter((id) => !wantsForms.has(id)),
  ];
  const formJob =
    (id: string): LookupJob =>
    async (open) => {
      let requests: FormRequestSeen[] | null = null;
      try {
        const got = await fetchForms(id);
        // More than one page of requests is not a full picture.
        requests = got.complete ? parsePbFormRequests(got.items) : null;
      } catch {
        console.error("PB brief forms lookup failed");
      }
      const answer = formsAnswer(requests);
      const task = receiptOf.get(id);
      const isSigned =
        task !== undefined && receiptSignedSince(requests, orderDay(task));
      // Settled answers are kept even if this one came after the budget.
      if (wantsForms.has(id) && answer.status === "complete") {
        remember(memo.formsComplete, id);
      }
      if (task && isSigned) remember(memo.receiptsSigned, task.id);
      if (!open()) return;
      if (wantsForms.has(id)) formsOf.set(id, answer);
      if (task && isSigned) signed.add(task.id);
    };

  const insuranceRows = individual.filter((a) => isInsuranceService(a.service));
  const { found, jobs: insuranceJobs } = insuranceLookups(
    [...new Set(insuranceRows.map((a) => a.pbClientId!))],
    day,
    fetchRecord,
    deps.insuranceMemo
  );

  const jobs: LookupJob[] = [
    ...newToAsk.map(formJob),
    ...insuranceJobs,
    ...askIds.filter((id) => !wantsForms.has(id)).map(formJob),
  ];
  await runLookups(jobs);

  let today: BriefReply["today"] = null;
  if (sessions && parsed) {
    const visits = individual.flatMap((a) => {
      const running = visitsRunningOut(a.internalNotes);
      return running
        ? [{ ...personOf(a), ...running, internalNotes: a.internalNotes }]
        : [];
    });
    today = {
      glance: glanceOf(appointments),
      cancelled: parsed.cancelled,
      complete: sessions.complete,
      newPatients: newAppointments.map((a) => ({
        ...personOf(a),
        forms: formsOf.get(a.pbClientId!) ?? { status: "unknown" },
      })),
      visits,
      insurance: {
        none: insuranceRows.filter(
          (a) => found.get(a.pbClientId!)?.onFile === false
        ).length,
        unknown: insuranceRows.filter((a) => !found.has(a.pbClientId!)).length,
      },
    };
  }

  const herbal: BriefReply["herbal"] = tasksRead
    ? {
        orders: herbalOrders(tasks, patients, signed, day),
        complete: tasksRead.complete,
      }
    : null;

  const patientIds = new Set<string>();
  for (const p of today?.newPatients ?? [])
    if (p.patientId) patientIds.add(p.patientId);
  for (const p of today?.visits ?? [])
    if (p.patientId) patientIds.add(p.patientId);
  for (const o of herbal?.orders ?? [])
    if (o.patientId) patientIds.add(o.patientId);

  return {
    reply: { day, fetchedAt: now.toISOString(), today, herbal },
    patientIds: [...patientIds],
  };
}
