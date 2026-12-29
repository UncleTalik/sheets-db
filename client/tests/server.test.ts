// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { createServerClient } from "../src/index.js";

const WEB_APP_URL = "https://script.google.com/macros/s/FAKE/exec";
const TOKEN = "fake.id.token";
const getIdToken = async () => TOKEN;

function mockFetchJson(body: unknown) {
  return vi.fn(async (_url: string, _init?: RequestInit) => Response.json(body));
}

function sentBody(fetchMock: ReturnType<typeof mockFetchJson>): unknown {
  return JSON.parse(fetchMock.mock.calls[0]![1]!.body as string);
}

describe("createServerClient", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("runs in an environment without window", () => {
    expect(typeof window).toBe("undefined");
  });

  it("exposes only table, schema and provision", () => {
    const db = createServerClient({ webAppUrl: WEB_APP_URL, getIdToken });
    expect(Object.keys(db).sort()).toEqual(["provision", "schema", "table"]);
  });

  it("insertMany sends exactly idToken, op, table and rows", async () => {
    const rows = [{ name: "a" }, { name: "b" }];
    const fetchMock = mockFetchJson({ ok: true, data: rows });
    const db = createServerClient({
      webAppUrl: WEB_APP_URL,
      getIdToken,
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(await db.table("companies").insertMany(rows)).toEqual(rows);
    expect(sentBody(fetchMock)).toEqual({
      idToken: TOKEN,
      op: "insertMany",
      table: "companies",
      rows,
    });
  });

  it("schema and provision send their ops", async () => {
    const fetchMock = mockFetchJson({ ok: true, data: {} });
    const db = createServerClient({
      webAppUrl: WEB_APP_URL,
      getIdToken,
      fetch: fetchMock as unknown as typeof fetch,
    });
    const spec = { allowlist: ["a@example.com"] };

    await db.schema();
    await db.provision(spec);

    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(init!.body as string));
    expect(bodies).toEqual([
      { idToken: TOKEN, op: "schema" },
      { idToken: TOKEN, op: "provision", spec },
    ]);
  });

  it("asks for a token on every request", async () => {
    const rotatingToken = vi
      .fn<[], Promise<string>>()
      .mockResolvedValueOnce("first")
      .mockResolvedValueOnce("second");
    const fetchMock = mockFetchJson({ ok: true, data: [] });
    const db = createServerClient({
      webAppUrl: WEB_APP_URL,
      getIdToken: rotatingToken,
      fetch: fetchMock as unknown as typeof fetch,
    });

    await db.table("companies").select();
    await db.table("companies").select();

    const tokens = fetchMock.mock.calls.map(
      ([, init]) => JSON.parse(init!.body as string).idToken,
    );
    expect(tokens).toEqual(["first", "second"]);
  });

  it.each([
    { label: "null", token: null },
    { label: "empty", token: "" },
  ])("throws unauthorized naming getIdToken when the token is $label", async ({ token }) => {
    const fetchMock = mockFetchJson({ ok: true, data: [] });
    const db = createServerClient({
      webAppUrl: WEB_APP_URL,
      getIdToken: async () => token as string,
      fetch: fetchMock as unknown as typeof fetch,
    });

    await expect(db.table("companies").select()).rejects.toMatchObject({
      name: "SheetsDBError",
      code: "unauthorized",
      message: expect.stringContaining("getIdToken"),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses insertMany against a system table without a request", async () => {
    const fetchMock = mockFetchJson({ ok: true, data: [] });
    const db = createServerClient({
      webAppUrl: WEB_APP_URL,
      getIdToken,
      fetch: fetchMock as unknown as typeof fetch,
    });

    await expect(
      db.table("_allowlist").insertMany([{ email: "a@example.com" }]),
    ).rejects.toMatchObject({ code: "unauthorized" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { label: "defaults to 25 seconds", timeoutMs: undefined, expected: 25_000 },
    { label: "uses the configured value", timeoutMs: 1_234, expected: 1_234 },
  ])("timeout $label", async ({ timeoutMs, expected }) => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const db = createServerClient({
      webAppUrl: WEB_APP_URL,
      getIdToken,
      timeoutMs,
      fetch: mockFetchJson({ ok: true, data: [] }) as unknown as typeof fetch,
    });

    await db.table("companies").select();

    expect(timeoutSpy).toHaveBeenCalledWith(expected);
  });

  it.each([0, -1, 1.5, NaN, Infinity, 2 ** 31])(
    "rejects timeoutMs %s as misconfigured when the client is created",
    (timeoutMs) => {
      expect(() =>
        createServerClient({ webAppUrl: WEB_APP_URL, getIdToken, timeoutMs }),
      ).toThrowError(
        expect.objectContaining({ name: "SheetsDBError", code: "misconfigured" }),
      );
    },
  );

  it("throws timeout when the backend never responds", async () => {
    const hangingFetch = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<never>((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
        }),
    );
    const db = createServerClient({
      webAppUrl: WEB_APP_URL,
      getIdToken,
      timeoutMs: 10,
      fetch: hangingFetch as unknown as typeof fetch,
    });

    await expect(db.table("companies").select()).rejects.toMatchObject({
      name: "SheetsDBError",
      code: "timeout",
    });
  });
});
