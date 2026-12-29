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

export function createServerClient({
  webAppUrl,
  getIdToken,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetch,
}: ServerClientConfig): ServerSheetsDB {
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
