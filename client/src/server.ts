import { createTableQuery } from "./query.js";
import { createRpc } from "./rpc.js";
import {
  SheetsDBError,
  type ProvisionResult,
  type ProvisionSpec,
  type Row,
  type Schema,
  type ServerClientConfig,
  type ServerSheetsDB,
  type TableQuery,
} from "./types.js";

const DEFAULT_TIMEOUT_MS = 25_000;
// Node timers fire almost immediately when given a longer delay than this.
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

function assertValidTimeout(timeoutMs: number): void {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new SheetsDBError(
      "misconfigured",
      `timeoutMs must be a whole number from 1 to ${MAX_TIMEOUT_MS}, got ${timeoutMs}`,
    );
  }
}

export function createServerClient({
  webAppUrl,
  getIdToken,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetch,
}: ServerClientConfig): ServerSheetsDB {
  assertValidTimeout(timeoutMs);

  async function requireIdToken(): Promise<string> {
    const idToken = await getIdToken();
    if (!idToken) {
      throw new SheetsDBError("unauthorized", "getIdToken returned no token");
    }
    return idToken;
  }

  const rpc = createRpc(webAppUrl, requireIdToken, { timeoutMs, fetch });

  return {
    table<T = Row>(name: string): TableQuery<T> {
      return createTableQuery<T>(rpc, name);
    },
    async schema(): Promise<Schema> {
      return rpc.call<Schema>({ op: "schema" });
    },
    async provision(spec: ProvisionSpec): Promise<ProvisionResult> {
      return rpc.call<ProvisionResult>({ op: "provision", spec });
    },
  };
}
