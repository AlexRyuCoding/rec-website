import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchClientRecord,
  fetchDaySessionItems,
  fetchFormRequestItems,
  fetchOpenTaskItems,
  forgetPbToken,
  getPbToken,
} from "./practice-better";

const reply = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200 });

afterEach(() => {
  forgetPbToken();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("fetchClientRecord", () => {
  it("uses the token it is given and asks for none", async () => {
    const fetchMock = vi.fn(async () => reply({ id: "id" }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchClientRecord("id", "tok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toContain("/consultant/records/id");
    expect(init.headers).toEqual({ Authorization: "Bearer tok" });
  });

  it("without a token it still signs in first", async () => {
    vi.stubEnv("PB_CLIENT_ID", "a");
    vi.stubEnv("PB_CLIENT_SECRET", "b");
    const fetchMock = vi.fn(async (url: string) =>
      url.includes("/oauth2/token")
        ? reply({ access_token: "fresh" })
        : reply({ id: "id" })
    );
    vi.stubGlobal("fetch", fetchMock);
    await fetchClientRecord("id");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toContain("/consultant/records/id");
    expect(init.headers).toEqual({ Authorization: "Bearer fresh" });
  });
});

const tokenOr = (body: (url: string) => Response) =>
  vi.fn(async (url: string) =>
    url.includes("/oauth2/token") ? reply({ access_token: "tok" }) : body(url)
  );

describe("fetchOpenTaskItems", () => {
  it("asks for the open consultant tasks, 100 a page", async () => {
    vi.stubEnv("PB_CLIENT_ID", "a");
    vi.stubEnv("PB_CLIENT_SECRET", "b");
    const fetchMock = tokenOr(() => reply({ items: [{ id: "t1" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchOpenTaskItems();
    expect(out).toEqual({ items: [{ id: "t1" }], complete: true });
    const url = new URL((fetchMock.mock.calls[1] as unknown as [string])[0]);
    expect(url.pathname).toBe("/consultant/reminders");
    expect(url.searchParams.get("completed")).toBe("false");
    expect(url.searchParams.get("type")).toBe("consultant");
    expect(url.searchParams.get("limit")).toBe("100");
  });

  it("pages with before_id and stops at 3 pages, incomplete", async () => {
    vi.stubEnv("PB_CLIENT_ID", "a");
    vi.stubEnv("PB_CLIENT_SECRET", "b");
    let n = 0;
    const fetchMock = tokenOr(() => {
      n++;
      return reply({ items: [{ id: `t${n}` }], hasMore: true });
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchOpenTaskItems();
    expect(out.complete).toBe(false);
    expect(out.items).toHaveLength(3);
    const urls = fetchMock.mock.calls
      .map((c) => (c as unknown as [string])[0])
      .filter((u) => !u.includes("/oauth2/token"));
    expect(urls).toHaveLength(3);
    expect(new URL(urls[0]).searchParams.get("before_id")).toBeNull();
    expect(new URL(urls[1]).searchParams.get("before_id")).toBe("t1");
    expect(new URL(urls[2]).searchParams.get("before_id")).toBe("t2");
  });

  it("uses the token it is given and asks for none", async () => {
    const fetchMock = vi.fn(async () => reply({ items: [{ id: "t1" }] }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchOpenTaskItems("given");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(new URL(url).pathname).toBe("/consultant/reminders");
    expect(init.headers).toEqual({ Authorization: "Bearer given" });
  });

  it("throws on a server error", async () => {
    vi.stubEnv("PB_CLIENT_ID", "a");
    vi.stubEnv("PB_CLIENT_SECRET", "b");
    vi.stubGlobal(
      "fetch",
      tokenOr(() => new Response("no", { status: 500 }))
    );
    await expect(fetchOpenTaskItems()).rejects.toThrow();
  });
});

describe("fetchDaySessionItems", () => {
  const NOW = new Date("2026-12-08T18:00:00Z");

  it("without a token it signs in first, as the Appointments tab and the Expected list call it", async () => {
    vi.stubEnv("PB_CLIENT_ID", "a");
    vi.stubEnv("PB_CLIENT_SECRET", "b");
    const fetchMock = tokenOr(() => reply({ items: [{ id: "s1" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchDaySessionItems(NOW);
    expect(out).toEqual({ items: [{ id: "s1" }], complete: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[1] as unknown as [
      string,
      RequestInit,
    ];
    expect(new URL(url).pathname).toBe("/consultant/sessions");
    expect(new URL(url).searchParams.get("date_gte")).toBe(
      "2026-12-08T00:00:00-08:00"
    );
    expect(init.headers).toEqual({ Authorization: "Bearer tok" });
  });

  it("uses the token it is given and asks for none", async () => {
    const fetchMock = vi.fn(async () => reply({ items: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchDaySessionItems(NOW, "given");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(new URL(url).pathname).toBe("/consultant/sessions");
    expect(init.headers).toEqual({ Authorization: "Bearer given" });
  });
});

describe("fetchFormRequestItems", () => {
  it("asks for one patient's requests with the token it is given", async () => {
    const fetchMock = vi.fn(async () => reply({ items: [{ a: 1 }] }));
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchFormRequestItems("pb 1", "tok");
    expect(out).toEqual({ items: [{ a: 1 }], complete: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(new URL(url).pathname).toBe("/consultant/formrequests");
    expect(new URL(url).searchParams.get("records")).toBe("pb 1");
    expect(new URL(url).searchParams.get("limit")).toBe("100");
    expect(init.headers).toEqual({ Authorization: "Bearer tok" });
  });

  it("is incomplete when Practice Better says there is more", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply({ items: [], hasMore: true }))
    );
    expect((await fetchFormRequestItems("x", "tok")).complete).toBe(false);
  });

  it("throws on a non-2xx", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("no", { status: 503 }))
    );
    await expect(fetchFormRequestItems("x", "tok")).rejects.toThrow();
  });
});

describe("getPbToken reuse", () => {
  const signIns = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.filter(([url]) =>
      String(url).includes("/oauth2/token")
    ).length;
  const setup = (tokenReply: () => Response) => {
    vi.stubEnv("PB_CLIENT_ID", "a");
    vi.stubEnv("PB_CLIENT_SECRET", "b");
    const fetchMock = vi.fn(async (url: string) =>
      url.includes("/oauth2/token") ? tokenReply() : reply({ id: "id" })
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("signs in once for calls in a row and at the same moment", async () => {
    let n = 0;
    const fetchMock = setup(() =>
      reply({ access_token: `t${++n}`, expires_in: 3600 })
    );
    const [a, b] = await Promise.all([getPbToken(), getPbToken()]);
    expect([a, b, await getPbToken()]).toEqual(["t1", "t1", "t1"]);
    expect(signIns(fetchMock)).toBe(1);
  });

  it("signs in again a minute before expiry, and at most every 30 minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let n = 0;
    const fetchMock = setup(() =>
      reply({ access_token: `t${++n}`, expires_in: 300 })
    );
    expect(await getPbToken()).toBe("t1");
    vi.advanceTimersByTime(239_000);
    expect(await getPbToken()).toBe("t1");
    vi.advanceTimersByTime(1_000);
    expect(await getPbToken()).toBe("t2");

    forgetPbToken();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply({ access_token: "long", expires_in: 86_400 }))
    );
    expect(await getPbToken()).toBe("long");
    vi.advanceTimersByTime(29 * 60_000);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => reply({ access_token: "next" }))
    );
    expect(await getPbToken()).toBe("next");
    expect(signIns(fetchMock)).toBe(2);
  });

  it("does not keep a failed sign-in", async () => {
    let fail = true;
    const fetchMock = setup(() =>
      fail ? new Response("no", { status: 500 }) : reply({ access_token: "ok" })
    );
    await expect(getPbToken()).rejects.toThrow();
    fail = false;
    expect(await getPbToken()).toBe("ok");
    expect(signIns(fetchMock)).toBe(2);
  });

  it("refuses a reply without a token", async () => {
    setup(() => reply({}));
    await expect(getPbToken()).rejects.toThrow();
  });

  it("forgets the token Practice Better answers 401 to", async () => {
    vi.stubEnv("PB_CLIENT_ID", "a");
    vi.stubEnv("PB_CLIENT_SECRET", "b");
    let n = 0;
    const fetchMock = vi.fn(async (url: string) =>
      url.includes("/oauth2/token")
        ? reply({ access_token: `t${++n}` })
        : new Response("", { status: 401 })
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchClientRecord("id")).rejects.toThrow("401");
    // An older token's 401 does not drop the one held now.
    forgetPbToken("someone-else");
    expect(await getPbToken()).toBe("t2");
  });
});
