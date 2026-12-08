import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchClientRecord } from "./practice-better";

const reply = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200 });

afterEach(() => {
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
