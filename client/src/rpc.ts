import {
  SheetsDBError,
  type Op,
  type Permission,
  type ProvisionSpec,
  type RpcRequest,
  type RpcResponse,
  type Row,
  type ShareEntry,
  type Where,
} from "./types.js";

export interface RpcOptions {
  op: Op;
  table?: string;
  where?: Where;
  row?: Row;
  rows?: Row[];
  id?: string;
  spec?: ProvisionSpec;
  email?: string;
  perm?: Permission;
  shareWith?: ShareEntry[];
  unshareWith?: string[];
}

export interface RpcClient {
  call<T>(opts: RpcOptions): Promise<T>;
}

export interface RpcTransportOptions {
  timeoutMs?: number;
  fetch?: typeof fetch;
}

function snapshotPayload(opts: RpcOptions): RpcOptions {
  try {
    return JSON.parse(JSON.stringify(opts)) as RpcOptions;
  } catch (err) {
    throw new SheetsDBError(
      "internal",
      "request could not be serialized to JSON",
      err instanceof Error ? err.message : String(err),
    );
  }
}

export function createRpc(
  webAppUrl: string,
  getIdToken: () => string | null | Promise<string | null>,
  { timeoutMs, fetch: injectedFetch }: RpcTransportOptions = {},
): RpcClient {
  function toRequestError(
    err: unknown,
    message: string,
    signal: AbortSignal | undefined,
  ): SheetsDBError {
    if (signal?.aborted) {
      return new SheetsDBError("timeout", `backend did not respond within ${timeoutMs} ms`);
    }
    return new SheetsDBError(
      "internal",
      message,
      err instanceof Error ? err.message : String(err),
    );
  }

  return {
    async call<T>(opts: RpcOptions): Promise<T> {
      // Taken before the first await: a caller may reuse or clear its rows
      // while the token is being fetched.
      const payload = snapshotPayload(opts);
      const idToken = await getIdToken();
      if (!idToken) {
        throw new SheetsDBError(
          "unauthorized",
          "not signed in; call signIn() before making requests",
        );
      }

      // System sheets (`_meta`, `_allowlist`, any future `_*`) are managed
      // by the owner via the spreadsheet UI; the backend rejects them too.
      // Short-circuiting here saves a round-trip and gives a clearer stack.
      // Coerce via String() so a caller passing a non-string (e.g. an
      // array, bypassing the TS type) can't slip past — Sheets would
      // resolve `["_meta"]` to "_meta" server-side otherwise.
      if (opts.table !== undefined && String(opts.table).startsWith("_")) {
        throw new SheetsDBError(
          "unauthorized",
          `table ${String(opts.table)} is reserved (system table)`,
        );
      }

      const body: RpcRequest = { idToken, ...payload };
      const signal = timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs);
      const sendRequest = injectedFetch ?? fetch;

      let res: Response;
      try {
        res = await sendRequest(webAppUrl, {
          method: "POST",
          // Apps Script responds with a 302 to a googleusercontent.com URL.
          // "follow" is the default but set explicitly for clarity.
          redirect: "follow",
          body: JSON.stringify(body),
          ...(signal ? { signal } : {}),
        });
      } catch (err) {
        throw toRequestError(err, "network error calling backend", signal);
      }

      if (!res.ok) {
        throw new SheetsDBError(
          "internal",
          `backend responded with HTTP ${res.status}`,
        );
      }

      let json: RpcResponse<T>;
      try {
        json = (await res.json()) as RpcResponse<T>;
      } catch (err) {
        throw toRequestError(err, "backend returned non-JSON response", signal);
      }

      if (!json.ok) {
        throw new SheetsDBError(json.error, json.error, json.details);
      }
      return json.data;
    },
  };
}
