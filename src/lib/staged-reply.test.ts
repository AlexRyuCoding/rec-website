import { describe, expect, it } from "vitest";
import {
  LATE_FAILURE,
  readStages,
  STAGED_HEADERS,
  stagedReply,
} from "./staged-reply";

const failed = () => new Response("failed", { status: 500 });

async function lines(res: Response) {
  const got: unknown[] = [];
  await readStages(res, (v) => got.push(v));
  return got;
}

describe("stagedReply", () => {
  it("sends the early part first, then the whole answer", async () => {
    let finish!: () => void;
    const res = await stagedReply<{ n: number }>(async (early) => {
      early({ n: 1 });
      await new Promise<void>((r) => (finish = r));
      return { n: 2 };
    }, failed);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(
      STAGED_HEADERS["Cache-Control"]
    );
    const reader = res.body!.getReader();
    // The first line is readable while the load is still running.
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe('{"n":1}\n');
    finish();
    const rest = await reader.read();
    expect(new TextDecoder().decode(rest.value)).toBe('{"n":2}\n');
    expect((await reader.read()).done).toBe(true);
  });

  it("is one line when nothing was sent early", async () => {
    const res = await stagedReply(async () => ({ n: 2 }), failed);
    expect(await lines(res)).toEqual([{ n: 2 }]);
  });

  it("answers with the route's error when the load fails before anything was sent", async () => {
    const res = await stagedReply(async () => {
      throw new Error("db");
    }, failed);
    expect(res.status).toBe(500);
  });

  it("ends with a fixed error line when the load fails after the early part", async () => {
    const res = await stagedReply<{ n: number }>(async (early) => {
      early({ n: 1 });
      await Promise.resolve();
      throw new Error("Ann Licater's row");
    }, failed);
    expect(await lines(res)).toEqual([{ n: 1 }, LATE_FAILURE]);
  });
});

describe("readStages", () => {
  it("joins a line split across chunks and reads a last line with no newline", async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('{"a":'));
        c.enqueue(enc.encode('1}\n{"b"'));
        c.enqueue(enc.encode(":2}"));
        c.close();
      },
    });
    expect(await lines(new Response(body))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("reads a plain JSON error reply", async () => {
    const res = Response.json({ error: "Locked" }, { status: 423 });
    expect(await lines(res)).toEqual([{ error: "Locked" }]);
  });
});
