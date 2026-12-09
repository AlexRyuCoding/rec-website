// One load of the dashboard's Daily Brief: ONE sign-in to Practice Better,
// then today's sessions and the team's open tasks (read at the same time),
// names joined from our patients table, and the per-patient look-ups behind
// them — forms for new patients, insurance on file, herbal receipts — all
// through one limiter for the load (lookup-pool.ts). Rules for what any of
// it means: brief.ts.
//
// A part Practice Better could not give is null, never an empty list: a
// look-up that failed, did not finish or was incomplete is "unknown" (forms)
// or "not signed" (receipts), never a warning.
//
// Names, notes, task text, fees and form names go nowhere but the value this
// returns: not into a table, not into a log line, not into an error message.
// Practice Better's raw items only ever go into the parsers of brief.ts and
// appointments.ts, which copy the fields they name. The only thing kept is
// a memo of signed receipts, by task id, in the server's memory. This file
// writes nothing to the database.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isInsuranceService,
  parsePbAppointments,
  shownName,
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
  receiptSignedAfter,
  visitsRunningOut,
  type FormRequestSeen,
  type FormsAnswer,
  type Glance,
  type HerbalOrder,
  type OpenTask,
  type VisitFlag,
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
    visits: (BriefPerson & { flags: VisitFlag[]; internalNotes: string[] })[];
    // `total`: the day's insurance appointment rows; `none`: those whose
    // patient Practice Better answered has no insurance on file; `unknown`:
    // those it could not tell; `checking` (first stage only): those still
    // being looked up.
    insurance: {
      total: number;
      none: number;
      unknown: number;
      checking?: number;
    };
  };
  // null = the tasks could not be read.
  herbal: null | { orders: HerbalOrder[]; complete: boolean };
  // Only on the first stage of a reply: the look-ups are still running —
  // forms say "checking", no receipt is credited yet.
  checking?: true;
}

const MEMO_MAX = 2_000;

// What was learnt that cannot change within the clinic day: a herbal
// receipt is signed. Only that settled answer is kept — never "not signed" —
// by task id, for the clinic day it was learnt on. Forms are NOT kept: a form
// can be sent after the brief said "Forms complete", and a remembered
// "complete" would then be a wrong all-clear until midnight.
export interface BriefMemo {
  readonly __brief: true;
}

interface MemoState extends BriefMemo {
  day: string;
  receiptsSigned: Set<string>;
}

export function createBriefMemo(): BriefMemo {
  return {
    __brief: true,
    day: "",
    receiptsSigned: new Set(),
  } as MemoState;
}

// One per server process.
const processMemo = createBriefMemo();

function remember(set: Set<string>, id: string) {
  if (set.size >= MEMO_MAX) set.clear();
  set.add(id);
}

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
    // Called with the brief before the look-ups run, when there are any:
    // the page shows it while they do.
    onPartial?: (reply: BriefReply) => void;
  } = {}
): Promise<{ reply: BriefReply; patientIds: string[] }> {
  const now = new Date(nowMs);
  const day = clinicDayBounds(now).day;
  const fetchDay = deps.fetchDay ?? fetchDaySessionItems;
  const fetchTasks = deps.fetchTasks ?? fetchOpenTaskItems;
  const memo = (deps.memo ?? processMemo) as MemoState;
  if (memo.day !== day) {
    memo.day = day;
    memo.receiptsSigned.clear();
  }

  // ONE sign-in for the whole load: both list reads and every look-up use
  // it. Without it nothing can be read — both parts are null (the page
  // treats that as a failed load) and nothing more is asked.
  let token: string;
  try {
    token = await getPbToken();
  } catch {
    console.error("PB brief sign-in failed");
    return {
      reply: { day, fetchedAt: now.toISOString(), today: null, herbal: null },
      patientIds: [],
    };
  }
  const fetchForms =
    deps.fetchForms ?? ((id: string) => fetchFormRequestItems(id, token));
  const fetchRecord =
    deps.fetchRecord ?? ((id: string) => fetchClientRecord(id, token));

  // The two list reads start together; either failing nulls its own part.
  const [sessions, tasksRead] = await Promise.all([
    fetchDay(now, token).catch(() => {
      console.error("PB brief sessions fetch failed");
      return null;
    }),
    fetchTasks(token).catch(() => {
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
    return {
      id: a.id,
      at: a.at,
      patientId: ours?.id ?? null,
      name: shownName(ours, a.pbName),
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
  // to compare the receipt with. Not at all when the task list is
  // incomplete — another order may be among the tasks not read — or when ANY
  // open order has no linked patient: it may be this patient's other order,
  // and its receipt would mark this one signed.
  const ordersPerClient = new Map<string, number>();
  for (const t of herbalTasks) {
    if (t.pbClientId) {
      ordersPerClient.set(
        t.pbClientId,
        (ordersPerClient.get(t.pbClientId) ?? 0) + 1
      );
    }
  }
  const receiptsReadable =
    tasksRead?.complete === true &&
    herbalTasks.every((t) => t.pbClientId !== null);
  const receiptTasks = receiptsReadable
    ? herbalTasks.filter(
        (t) => ordersPerClient.get(t.pbClientId!) === 1 && orderDay(t) !== null
      )
    : [];
  const signed = new Set<string>();
  for (const t of receiptTasks) {
    if (memo.receiptsSigned.has(t.id)) signed.add(t.id);
  }
  const receiptsToAsk = receiptTasks.filter((t) => !signed.has(t.id));

  // One form-request fetch per patient, serving every reason for it: every
  // new patient (forms are asked on every load), then the patients asked
  // about for a receipt only.
  const formsOf = new Map<string, FormsAnswer>();
  const wantsForms = new Set(newAppointments.map((a) => a.pbClientId!));
  const receiptOf = new Map<string, OpenTask>(
    receiptsToAsk.map((t) => [t.pbClientId!, t])
  );
  const receiptOnlyIds = [...receiptOf.keys()].filter(
    (id) => !wantsForms.has(id)
  );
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
        task !== undefined && receiptSignedAfter(requests, orderDay(task));
      // A signed receipt is kept even if this answer came after the budget.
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
    ...[...wantsForms].map(formJob),
    ...insuranceJobs,
    ...receiptOnlyIds.map(formJob),
  ];
  // The reply as it stands. `checking`: the look-ups have not run yet, so
  // what they would answer is "checking", not "unknown".
  const replyNow = (checking: boolean): BriefReply => {
    let today: BriefReply["today"] = null;
    if (sessions && parsed) {
      const visits = individual.flatMap((a) => {
        const flags = visitsRunningOut(a.internalNotes);
        return flags.length > 0
          ? [{ ...personOf(a), flags, internalNotes: a.internalNotes }]
          : [];
      });
      const notFound = insuranceRows.filter(
        (a) => !found.has(a.pbClientId!)
      ).length;
      today = {
        glance: glanceOf(appointments),
        cancelled: parsed.cancelled,
        complete: sessions.complete,
        newPatients: newAppointments.map((a) => ({
          ...personOf(a),
          forms:
            formsOf.get(a.pbClientId!) ??
            (checking ? { status: "checking" } : { status: "unknown" }),
        })),
        visits,
        insurance: {
          total: insuranceRows.length,
          none: insuranceRows.filter(
            (a) => found.get(a.pbClientId!)?.onFile === false
          ).length,
          unknown: checking ? 0 : notFound,
          ...(checking ? { checking: notFound } : {}),
        },
      };
    }
    const herbal: BriefReply["herbal"] = tasksRead
      ? {
          orders: herbalOrders(tasks, patients, signed, day),
          complete: tasksRead.complete,
        }
      : null;
    return {
      day,
      fetchedAt: now.toISOString(),
      today,
      herbal,
      ...(checking ? { checking: true as const } : {}),
    };
  };

  if (jobs.length > 0 && deps.onPartial) deps.onPartial(replyNow(true));
  await runLookups(jobs);
  const reply = replyNow(false);
  const { today, herbal } = reply;

  const patientIds = new Set<string>();
  for (const p of today?.newPatients ?? [])
    if (p.patientId) patientIds.add(p.patientId);
  for (const p of today?.visits ?? [])
    if (p.patientId) patientIds.add(p.patientId);
  for (const o of herbal?.orders ?? [])
    if (o.patientId) patientIds.add(o.patientId);

  return {
    reply,
    patientIds: [...patientIds],
  };
}
