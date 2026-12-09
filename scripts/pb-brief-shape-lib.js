// The rules behind scripts/pb-brief-shape.js: turn Practice Better's
// replies about tasks, form requests and the day's sessions into lines that
// describe their SHAPE and nothing else.
//
// The replies hold patients' names, task notes, form names, amounts and
// dates, and the output gets pasted into a chat. So every line below is
// built from fixed words, counts and type names — never from a value, and
// never from a field name found in the data. The one value that is named
// is a task's `reminderType`, and only when it is one of the two words the
// API documents; any other is counted as "other".
//
// Pure: no network, no process, no console.

// The script's copies of the rules in src/lib/brief.ts.
const HERBAL_TITLE_PATTERN = /^[^\p{L}]*herbal\s+med/iu;
const INITIAL_VISIT_PATTERN = /\binitial\s+visit\b/i;
const RECEIPT_FORM_PATTERN = /^\s*herbal\s+medicine\s+receipt\b/i;
// The first match anywhere in a note.
const VISIT_COUNT_PATTERN =
  /\bvisits?\s*[#:]?\s*(\d{1,3})\s*(?:\/|of)\s*(\d{1,3})(?!\d|\s*\/\s*\d)/i;
const MONTH_VISIT_PATTERN =
  /\b(?:month(?:ly)?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?(?:\s*[.:–—-]\s*|\s+)visits?\s*[#:]?\s*(\d{1,3})\s*(?:\/|of)\s*(\d{1,3})(?!\d|\s*\/\s*\d)/i;
const ANNUAL_COUNT_PATTERN =
  /\b(?:semi-?|bi-?)?(?:annual(?:ly)?|yearly)(?:(?:\s*[.:–—-]\s*|\s+)visits?)?\s*[#:]?\s*(\d{1,3})\s*(?:\/|of)\s*(\d{1,3})(?!\d|\s*\/\s*\d)/i;
const DUE_LINE_PATTERN =
  /^\s*due(?:\s+date)?\s*[:-]?\s*(?:[a-z]{3,9}\.?,?\s+)?(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\s*$/i;
const ORDERED_LINE_PATTERN =
  /^\s*date\s+ordered\s*[:-]?\s*(?:[a-z]{3,9}\.?,?\s+)?(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/i;
const BALANCE_LINE_PATTERN =
  /^\s*balance(?:\s+due)?\s*[:-]?\s*\$?\s*(\d{1,5}(?:\.\d{1,2})?)\s*$/i;

const MAX_PATIENTS = 5;

const isObject = (v) =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function typeName(v) {
  if (v === undefined) return "absent";
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  const t = typeof v;
  return t === "string" || t === "number" || t === "boolean" ? t : "object";
}

// type names with how many of each, e.g. "null 1, string 2"
function typeCounts(values) {
  const c = {};
  for (const v of values) c[typeName(v)] = (c[typeName(v)] || 0) + 1;
  const names = Object.keys(c).sort();
  return names.length ? names.map((n) => `${n} ${c[n]}`).join(", ") : "-";
}

// A small piece of HTML as lines of plain text (like noteText in
// src/lib/appointments.ts, but only as far as this check needs).
function textLines(html) {
  return html
    .replace(/<\s*(?:br|\/p|\/div|\/li|\/h\d)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&amp;/gi, "&")
    .split(/\r?\n/);
}
const wholeText = (html) => textLines(html).join(" ");

// Only a status or "no response" may be shown, never a reply's text.
function failureWords(failure) {
  return typeof failure === "string" && /^HTTP \d{3}\b/.test(failure)
    ? failure.slice(0, 8)
    : "no response";
}

const itemsOf = (check) =>
  isObject(check) && check.ok === true && Array.isArray(check.items)
    ? check.items.filter(isObject)
    : [];

const LIST_LABELS = {
  any: "no type",
  consultant: "type=consultant",
  client: "type=client",
};
const listLabel = (list) =>
  LIST_LABELS[isObject(list) ? list.kind : undefined] ?? "other";

const isHerbal = (task) =>
  typeof task.title === "string" && HERBAL_TITLE_PATTERN.test(task.title);

// The list that holds the most Herbal Med titles (the first, on a tie).
function bestList(taskLists) {
  let best = null;
  let most = 0;
  for (const list of Array.isArray(taskLists) ? taskLists : []) {
    const n = itemsOf(list).filter(isHerbal).length;
    if (n > most) {
      best = list;
      most = n;
    }
  }
  return best;
}

function distinctIds(records) {
  const ids = [];
  for (const r of records) {
    const id =
      isObject(r) && isObject(r.clientRecord) ? r.clientRecord.id : null;
    if (typeof id === "string" && id !== "" && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, MAX_PATIENTS);
}

// For the form-request look-ups. The ids are only ever sent to Practice
// Better, never printed.
function herbalPatientIds(taskLists) {
  return distinctIds(itemsOf(bestList(taskLists)).filter(isHerbal));
}

const serviceName = (s) => (isObject(s.service) ? s.service.name : undefined);

const liveSessions = (sessions) =>
  (Array.isArray(sessions) ? sessions : []).filter(
    (s) => isObject(s) && s.cancelled !== true
  );

function initialVisitPatientIds(sessions) {
  return distinctIds(
    liveSessions(sessions).filter(
      (s) =>
        typeof serviceName(s) === "string" &&
        INITIAL_VISIT_PATTERN.test(serviceName(s))
    )
  );
}

function listLines(list) {
  const label = listLabel(list);
  if (!isObject(list) || list.ok !== true) {
    return [
      `task list "${label}": failed (${failureWords(isObject(list) ? list.failure : null)})`,
    ];
  }
  const items = itemsOf(list);
  const types = { consultant: 0, client: 0, other: 0 };
  const shared = { true: 0, false: 0, other: 0 };
  for (const t of items) {
    types[
      t.reminderType === "consultant" || t.reminderType === "client"
        ? t.reminderType
        : "other"
    ]++;
    shared[
      t.isTeamShared === true
        ? "true"
        : t.isTeamShared === false
          ? "false"
          : "other"
    ]++;
  }
  return [
    `task list "${label}": HTTP ok`,
    `  items ${items.length} | hasMore ${list.hasMore === true ? "true" : list.hasMore === false ? "false" : "not said"}`,
    `  reminderType: consultant ${types.consultant} | client ${types.client} | other ${types.other}`,
    `  isTeamShared: true ${shared.true} | false ${shared.false} | other ${shared.other}`,
    `  completed types: ${typeCounts(items.map((t) => t.completed))}`,
  ];
}

function herbalLines(taskLists) {
  const list = bestList(taskLists);
  if (!list) return ["Herbal Med tasks: no title matched in any list"];
  const all = itemsOf(list);
  const herbal = all.filter(isHerbal);
  const n = herbal.length;
  const noteLines = herbal.map((t) =>
    typeof t.notes === "string" ? textLines(t.notes) : []
  );
  const withLine = (pattern) =>
    noteLines.filter((lines) => lines.some((l) => pattern.test(l))).length;
  return [
    `Herbal Med tasks, in the list "${listLabel(list)}": ${n} of ${all.length} titles match`,
    `  with clientRecord.id as text: ${herbal.filter((t) => isObject(t.clientRecord) && typeof t.clientRecord.id === "string").length}/${n}`,
    `  notes types: ${typeCounts(herbal.map((t) => t.notes))}`,
    `  notes with a readable Due line ${withLine(DUE_LINE_PATTERN)}/${n} | Ordered line ${withLine(ORDERED_LINE_PATTERN)}/${n} | Balance line ${withLine(BALANCE_LINE_PATTERN)}/${n}`,
    `  with a dueDate as text: ${herbal.filter((t) => typeof t.dueDate === "string").length}/${n}`,
  ];
}

function formLines(label, checks) {
  const lines = [];
  (Array.isArray(checks) ? checks : []).forEach((check, i) => {
    const head = `${label} patient ${i + 1}:`;
    if (!isObject(check) || check.ok !== true) {
      lines.push(
        `${head} failed (${failureWords(isObject(check) ? check.failure : null)})`
      );
      return;
    }
    const items = itemsOf(check);
    const done = { true: 0, false: 0, other: 0 };
    for (const r of items) {
      done[
        r.completed === true
          ? "true"
          : r.completed === false
            ? "false"
            : "other"
      ]++;
    }
    lines.push(
      `${head} HTTP ok | requests ${items.length} | hasMore ${check.hasMore === true ? "true" : check.hasMore === false ? "false" : "not said"}`,
      `  for the patient asked: ${items.filter((r) => typeof check.askedId === "string" && isObject(r.clientRecord) && r.clientRecord.id === check.askedId).length} of ${items.length}`,
      `  completed: true ${done.true} | false ${done.false} | other ${done.other}`,
      `  form.name types: ${typeCounts(items.map((r) => (isObject(r.form) ? r.form.name : undefined)))}`,
      `  dateCompleted types: ${typeCounts(items.map((r) => r.dateCompleted))}`,
      `  dateCreated types: ${typeCounts(items.map((r) => r.dateCreated))}`
    );
  });
  return lines;
}

const hasReceipt = (check) =>
  itemsOf(check).some(
    (r) =>
      r.completed === true &&
      isObject(r.form) &&
      typeof r.form.name === "string" &&
      RECEIPT_FORM_PATTERN.test(r.form.name)
  );

function sessionLines(sessions, sessionsCheck) {
  if (isObject(sessionsCheck) && sessionsCheck.ok !== true) {
    return [
      `sessions that day: failed (${failureWords(sessionsCheck.failure)})`,
      "  G4 and the Initial Visit form checks could not be made",
    ];
  }
  const live = liveSessions(sessions);
  const noteTexts = (s) =>
    (Array.isArray(s.internalNotesHistory) ? s.internalNotesHistory : [])
      .filter((e) => isObject(e) && typeof e.notes === "string")
      .map((e) => wholeText(e.notes));
  let withNotes = 0;
  let withWord = 0;
  let readCount = 0;
  const fresh = () => ({ last: 0, "one left": 0, "more left": 0, over: 0 });
  const kinds = { approval: fresh(), year: fresh(), month: fresh() };
  // What one pattern reads from a text, as a count of one kind, or null.
  const read = (pattern, t) => {
    const m = pattern.exec(t);
    if (!m) return null;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 0 || b === 0) return null;
    return a === b
      ? "last"
      : a === b - 1
        ? "one left"
        : a > b
          ? "over"
          : "more left";
  };
  for (const s of live) {
    const texts = noteTexts(s);
    if (texts.length > 0) withNotes++;
    if (texts.some((t) => /visit/i.test(t))) withWord++;
    // The newest note that holds any count decides; it is counted once for
    // each scope it holds. The month's and the year's matches are blanked
    // out before the approval is read, as src/lib/brief.ts does.
    for (const t of texts) {
      const year = read(ANNUAL_COUNT_PATTERN, t);
      const month = read(MONTH_VISIT_PATTERN, t);
      let rest = t;
      for (const pattern of [ANNUAL_COUNT_PATTERN, MONTH_VISIT_PATTERN]) {
        for (const m of t.matchAll(
          new RegExp(pattern.source, pattern.flags + "g")
        )) {
          rest =
            rest.slice(0, m.index) +
            "|".repeat(m[0].length) +
            rest.slice(m.index + m[0].length);
        }
      }
      const approval = read(VISIT_COUNT_PATTERN, rest);
      if (!approval && !year && !month) continue;
      readCount++;
      if (approval) kinds.approval[approval]++;
      if (year) kinds.year[year]++;
      if (month) kinds.month[month]++;
      break;
    }
  }
  const line = (name, k) =>
    `    ${name}: last ${k.last} | one left ${k["one left"]} | more left ${k["more left"]} | over ${k.over}`;
  return [
    `sessions that day: ${live.length}`,
    `  with internal notes: ${withNotes}/${live.length}`,
    `  notes containing the word "visit": ${withWord}/${live.length}`,
    `  notes where the rule reads a visit count: ${readCount}/${live.length}`,
    line("approval", kinds.approval),
    line("year", kinds.year),
    line("month", kinds.month),
  ];
}

function summarizeBriefShape({
  taskLists,
  sessions,
  sessionsCheck,
  formChecks,
  receiptChecks,
  day,
}) {
  const lines = [
    "Practice Better Daily Brief shape check — counts only, no values",
    // The day is the owner's own input, shown only in its checked form.
    ...(typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)
      ? [`Day checked: ${day}`]
      : []),
    "",
    "G1  tasks (open ones)",
  ];
  for (const list of Array.isArray(taskLists) ? taskLists : []) {
    lines.push(...listLines(list));
  }
  lines.push("", "G2  Herbal Med tasks", ...herbalLines(taskLists));
  const receipts = Array.isArray(receiptChecks) ? receiptChecks : [];
  lines.push(
    "",
    "G3  form requests",
    ...formLines("Initial Visit", formChecks),
    ...formLines("Herbal", receipts),
    `herbal patients with a completed receipt request: ${receipts.filter(hasReceipt).length}/${receipts.length}`,
    "",
    "G4  that day's sessions",
    ...sessionLines(sessions, sessionsCheck)
  );
  return lines;
}

module.exports = {
  summarizeBriefShape,
  herbalPatientIds,
  initialVisitPatientIds,
  HERBAL_TITLE_PATTERN,
  INITIAL_VISIT_PATTERN,
  RECEIPT_FORM_PATTERN,
  VISIT_COUNT_PATTERN,
  MONTH_VISIT_PATTERN,
  ANNUAL_COUNT_PATTERN,
  DUE_LINE_PATTERN,
  ORDERED_LINE_PATTERN,
  BALANCE_LINE_PATTERN,
};
