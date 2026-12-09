// A reply in stages: one JSON value per line (NDJSON). A route that has
// something worth showing before it has everything sends that first, then
// the whole answer on the last line. The Daily Brief and the Appointments
// tab use it so the list is on screen while the per-patient look-ups
// (forms, insurance, receipts) are still running.
//
// No server-only imports: the page reads the stages with readStages.

export const STAGED_HEADERS = {
  "Content-Type": "application/x-ndjson; charset=utf-8",
  // no-transform: Next.js's gzip would otherwise hold the first line back
  // until the whole answer is there (and so would any proxy that compresses).
  "Cache-Control": "no-store, no-transform",
};

// What the last line says when the load fails after the first was sent.
export const LATE_FAILURE = { error: "The rest could not be loaded." };

const line = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value) + "\n");

// `load` may call `early` once with what can be shown already, and resolves
// with the whole answer. A load that throws before `early` is answered by
// `failed` (the route's own error reply, as before). One that throws after
// it ends the stream with LATE_FAILURE: never a line that says why — the
// error may carry what was being read.
export async function stagedReply<T>(
  load: (early: (first: T) => void) => Promise<T>,
  failed: (error: unknown) => Response
): Promise<Response> {
  let sendEarly: (first: T) => void = () => {};
  const early = new Promise<{ first: T }>((resolve) => {
    sendEarly = (first) => resolve({ first });
  });
  const loading = load((first) => sendEarly(first));
  let got: { first: T } | { whole: T };
  try {
    got = await Promise.race([early, loading.then((whole) => ({ whole }))]);
  } catch (error) {
    return failed(error);
  }
  if ("whole" in got) {
    return new Response(line(got.whole), { headers: STAGED_HEADERS });
  }
  const { first } = got;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(line(first));
      let last: unknown;
      try {
        last = await loading;
      } catch {
        last = LATE_FAILURE;
      }
      try {
        controller.enqueue(line(last));
        controller.close();
      } catch {
        // The page went away; nobody is reading.
      }
    },
  });
  return new Response(body, { headers: STAGED_HEADERS });
}

// The page's side: calls `onValue` with each line's value as it arrives.
// Also reads an ordinary one-value JSON reply (an error answer). Throws on
// a line that is not JSON.
export async function readStages(
  res: Response,
  onValue: (value: unknown) => void
): Promise<void> {
  const decoder = new TextDecoder();
  let buffered = "";
  const flush = (all: boolean) => {
    let at: number;
    while ((at = buffered.indexOf("\n")) >= 0) {
      const text = buffered.slice(0, at);
      buffered = buffered.slice(at + 1);
      if (text.trim()) onValue(JSON.parse(text));
    }
    if (all && buffered.trim()) {
      const text = buffered;
      buffered = "";
      onValue(JSON.parse(text));
    }
  };
  if (!res.body) {
    buffered = await res.text();
    flush(true);
    return;
  }
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffered += decoder.decode(value, { stream: true });
    flush(false);
  }
  buffered += decoder.decode();
  flush(true);
}
