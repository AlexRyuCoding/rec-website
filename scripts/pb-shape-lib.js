// The rules behind scripts/pb-appointments-shape.js: turn Practice Better's
// replies into lines that describe their SHAPE and nothing else.
//
// The replies hold patients' names, fees, free-text notes and insurance
// details, and the output gets pasted into a chat. So every line below is
// built from fixed words, counts and the six type names — never from a
// value, and never from a field name found in the data (a name is a label
// somebody typed into Practice Better, so it could hold anything). The
// only fields looked at are the ones named in this file.
//
// Pure: no network, no process, no console.

// The first amount after "copay" / "co-pay" / "co pay", any capitals. A
// comma or a period may follow it; a percentage, a fraction, a date, a
// thousands separator or an amount it cannot read whole (a period with
// more digits) is not a co-pay, and then none is found.
const COPAY_PATTERN =
  /\bco[\s-]?pay(?:ment)?s?\b\s*[:=-]?\s*\$?\s*(\d{1,5}(?:\.\d{1,2})?)(?![\d%]|[,./]\d)/i;
// An insurance service: the name begins with the word "Insurance".
const isInsuranceServiceName = (name) =>
  typeof name === "string" && /^\s*insurance\b/i.test(name);

const SESSION_FIELDS = [
  "fee",
  "paymentStatus",
  "internalNotesHistory",
  "notes",
  "confirmationStatus",
  "clientRecord",
  "service",
  "consultant",
  "sessionDate",
];
// Asked of the one session fetched by itself: does it carry what the list
// does, for the same session?
const SINGLE_FIELDS = ["fee", "paymentStatus", "internalNotesHistory", "notes"];

const isObject = (v) =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function typeName(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  const t = typeof v;
  return t === "string" || t === "number" || t === "boolean" ? t : "object";
}

// "absent" = no fee at all; "unreadable" = a fee whose amount is not a number.
function feeKind(session) {
  const fee = session.fee;
  if (fee === undefined || fee === null) return "absent";
  const raw = isObject(fee) ? fee.amount : fee;
  const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isFinite(n)) return "unreadable";
  return n > 0 ? "above zero" : "zero";
}

function feeKindsLine(label, group) {
  const c = { absent: 0, zero: 0, "above zero": 0, unreadable: 0 };
  for (const s of group) c[feeKind(s)]++;
  const parts = [
    `absent ${c.absent}`,
    `zero ${c.zero}`,
    `above zero ${c["above zero"]}`,
  ];
  if (c.unreadable) parts.push(`unreadable ${c.unreadable}`);
  return `fee kinds, ${label}: ${parts.join(" | ")}`;
}

// The history entries that are objects.
const entriesOf = (s) =>
  Array.isArray(s.internalNotesHistory)
    ? s.internalNotesHistory.filter(isObject)
    : [];

// The app reads a co-pay only from each internal note's "notes" text (the
// history entries), never from the booking note. This count also looks in
// the booking note, to say whether co-pays are written there too.
function noteHasCopay(session) {
  return [
    ...(typeof session.notes === "string" ? [session.notes] : []),
    ...entriesOf(session).flatMap((e) =>
      typeof e.notes === "string" ? [e.notes] : []
    ),
  ].some((t) => COPAY_PATTERN.test(t));
}

function feeAmount(session) {
  const fee = session.fee;
  const raw = isObject(fee) ? fee.amount : fee;
  const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

// "absent", or the type, with a size for an array.
function describeField(obj, f) {
  if (!isObject(obj) || obj[f] === undefined) return "absent";
  const v = obj[f];
  if (!Array.isArray(v)) return typeName(v);
  return `array (${v.length === 0 ? "none" : v.length === 1 ? "one" : "several"})`;
}

// type names with how many of each, e.g. "null 1, string 2"
function typeCounts(values) {
  const c = {};
  for (const v of values) c[typeName(v)] = (c[typeName(v)] || 0) + 1;
  const names = Object.keys(c).sort();
  return names.length ? names.map((n) => `${n} ${c[n]}`).join(", ") : "-";
}

const PAYMENT_WORDS = ["unpaid", "partial", "paid"];
function paymentKindsLine(group) {
  const c = { unpaid: 0, partial: 0, paid: 0, other: 0, null: 0, absent: 0 };
  for (const s of group) {
    const v = s.paymentStatus;
    if (v === undefined) c.absent++;
    else if (v === null) c.null++;
    else if (PAYMENT_WORDS.includes(v)) c[v]++;
    else c.other++;
  }
  return `paymentStatus kinds: unpaid ${c.unpaid} | partial ${c.partial} | paid ${c.paid} | other word ${c.other} | null ${c.null} | absent ${c.absent}`;
}

const hasPolicy = (rec) =>
  isObject(rec) &&
  isObject(rec.profile) &&
  isObject(rec.profile.healthInsuranceProfile) &&
  Array.isArray(rec.profile.healthInsuranceProfile.policies) &&
  rec.profile.healthInsuranceProfile.policies.length > 0;

function policiesOf(profile) {
  if (Array.isArray(profile)) return profile;
  return isObject(profile) && Array.isArray(profile.policies)
    ? profile.policies
    : [];
}

function policyHasPayerName(policy) {
  const named = (v) => typeof v === "string" && v.trim() !== "";
  return (
    isObject(policy) &&
    (named(policy.payerName) ||
      (isObject(policy.payer) && named(policy.payer.name)))
  );
}

// What a list of client records says about insurance, in fixed words and
// counts. The design expects it at record.profile.healthInsuranceProfile
// (policies and payer names are counted there); the record's top level is
// a second probe, in case it sits there instead.
function insuranceLines(recs) {
  const probe = (get) => {
    const c = { absent: 0, null: 0, present: 0 };
    const kinds = new Set();
    for (const rec of recs) {
      const v = get(rec);
      if (v === undefined) c.absent++;
      else if (v === null) c.null++;
      else {
        c.present++;
        kinds.add(typeName(v));
      }
    }
    return { c, kinds };
  };
  const inProfile = (rec) =>
    isObject(rec) && isObject(rec.profile)
      ? rec.profile.healthInsuranceProfile
      : undefined;
  const atTop = (rec) =>
    isObject(rec) ? rec.healthInsuranceProfile : undefined;
  const counts = (label, { c }) =>
    `  ${label}: absent ${c.absent} | null ${c.null} | present ${c.present}`;

  const prof = probe(inProfile);
  const top = probe(atTop);
  const policyCounts = { none: 0, one: 0, several: 0 };
  let policies = 0;
  let withPayer = 0;
  for (const rec of recs) {
    const list = policiesOf(inProfile(rec));
    if (list.length === 0) policyCounts.none++;
    else if (list.length === 1) policyCounts.one++;
    else policyCounts.several++;
    for (const p of list) {
      policies++;
      if (policyHasPayerName(p)) withPayer++;
    }
  }
  return [
    counts("profile.healthInsuranceProfile", prof),
    `  profile.healthInsuranceProfile type when present: ${prof.kinds.size ? [...prof.kinds].sort().join(", ") : "-"}`,
    counts("healthInsuranceProfile at the record's top level", top),
    `  policies: none ${policyCounts.none} | one ${policyCounts.one} | several ${policyCounts.several}`,
    `  policy has payer name: ${withPayer}/${policies}`,
  ];
}

function summarizeRecords(records, insurancePatients) {
  const lines = [];
  const list = Array.isArray(records) ? records : [];
  const fetched = list
    .filter((r) => isObject(r) && r.ok === true)
    .map((r) => r.record);
  const failed = list.length - fetched.length;
  lines.push("", `client records fetched on their own: ${list.length}`);
  if (Number.isInteger(insurancePatients)) {
    lines.push(
      `client records fetched: ${list.length} of ${insurancePatients} patients with an insurance service (at most 10 are fetched)`
    );
  }
  lines.push(`  could not be fetched ${failed}`);
  if (fetched.length === 0) return lines;
  lines.push(...insuranceLines(fetched));

  // The same patients, two ways: the record inside the session and the
  // record fetched by itself.
  const pairs = list.filter(
    (r) => isObject(r) && r.ok === true && isObject(r.embedded)
  );
  const both = pairs.filter(
    (r) => hasPolicy(r.embedded) && hasPolicy(r.record)
  ).length;
  lines.push(
    `insurance patients, the record inside the session and the record fetched by itself agree on having a policy: ${both}/${pairs.length}`
  );
  return lines;
}

function summarizeShape({
  sessions,
  singleSession,
  singleFromList,
  singleFailure,
  records,
  insurancePatients,
  hasMore,
}) {
  const items = Array.isArray(sessions) ? sessions : [];
  const objects = items.filter(isObject);
  const cancelled = objects.filter((s) => s.cancelled === true);
  const live = objects.filter((s) => s.cancelled !== true);
  const noRecord = live.filter(
    (s) => s.clientRecord === undefined || s.clientRecord === null
  ).length;

  const lines = ["Practice Better shape check — counts only, no values", ""];
  lines.push(
    `sessions: ${objects.length} (cancelled ${cancelled.length}, without a client record ${noRecord})`
  );
  if (items.length > objects.length) {
    lines.push(
      `entries that were not objects: ${items.length - objects.length}`
    );
  }
  lines.push("", "field  present/total  types (cancelled sessions left out)");
  for (const f of SESSION_FIELDS) {
    const present = live.filter((s) => s[f] !== undefined);
    lines.push(
      `${f}  ${present.length}/${live.length}  ${typeCounts(present.map((s) => s[f]))}`
    );
  }

  const insurance = live.filter((s) =>
    isInsuranceServiceName(isObject(s.service) ? s.service.name : undefined)
  );
  lines.push("", `insurance services: ${insurance.length}/${live.length}`);
  lines.push(feeKindsLine("all", live));
  lines.push(feeKindsLine("insurance services", insurance));
  lines.push(
    feeKindsLine("sessions with a co-pay in a note", live.filter(noteHasCopay))
  );
  lines.push(`co-pay found in a note: ${live.filter(noteHasCopay).length}`);
  const amounts = live.map(feeAmount).filter((n) => n !== null && n > 0);
  lines.push(
    `fee amounts above zero that are multiples of 100: ${amounts.filter((n) => Number.isInteger(n) && n % 100 === 0).length}/${amounts.length}`
  );
  lines.push(paymentKindsLine(live));

  const notesCount = { none: 0, one: 0, several: 0 };
  for (const s of live) {
    const n = Array.isArray(s.internalNotesHistory)
      ? s.internalNotesHistory.length
      : 0;
    if (n === 0) notesCount.none++;
    else if (n === 1) notesCount.one++;
    else notesCount.several++;
  }
  lines.push(
    `internal notes per session: none ${notesCount.none} | one ${notesCount.one} | several ${notesCount.several}`
  );
  lines.push(
    `notes containing "<": ${live.filter((s) => typeof s.notes === "string" && s.notes.includes("<")).length}`
  );
  const entries = live.flatMap(entriesOf);
  const withText = entries.filter((e) => typeof e.notes === "string");
  lines.push(
    `internal note entries with a string "notes": ${withText.length}/${entries.length}`
  );
  lines.push(
    `internal notes containing "<": ${withText.filter((e) => e.notes.includes("<")).length}`
  );

  const embedded = live.map((s) => s.clientRecord).filter((r) => isObject(r));
  lines.push(
    "",
    `client record inside a session: ${embedded.length} of ${live.length} sessions`
  );
  if (embedded.length > 0) lines.push(...insuranceLines(embedded));

  lines.push(
    "",
    `more sessions than this page (100): ${hasMore === true ? "yes" : hasMore === false ? "no" : "not said"}`
  );

  lines.push("");
  if (singleSession === null || singleSession === undefined) {
    // Only a status or "no response" may be shown, never a reply's text.
    const why = /^HTTP \d{3}$/.test(singleFailure)
      ? singleFailure
      : singleFailure
        ? "no response"
        : null;
    lines.push(
      why
        ? `single session: could not be fetched (${why})`
        : "single session: not fetched"
    );
  } else if (!isObject(singleSession)) {
    lines.push("single session: fetched, but not an object");
  } else {
    lines.push(
      `single session reply: has an id ${typeof singleSession.id === "string" ? "yes" : "no"}`
    );
    for (const f of SINGLE_FIELDS) {
      lines.push(
        `single session ${f}: in the list ${isObject(singleFromList) ? describeField(singleFromList, f) : "not found"} | by itself ${describeField(singleSession, f)}`
      );
    }
  }

  return [...lines, ...summarizeRecords(records, insurancePatients)];
}

module.exports = { summarizeShape, COPAY_PATTERN, isInsuranceServiceName };
