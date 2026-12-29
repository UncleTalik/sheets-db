import { describe, expect, it, vi } from "vitest";
import { createTableQuery } from "../src/query.js";
import type { RpcClient } from "../src/rpc.js";

interface Expense {
  id: string;
  amount: number;
  category: string;
  note?: string;
}

function mockRpc() {
  const call = vi.fn(async (_opts: unknown) => [] as unknown);
  const rpc: RpcClient = { call: call as RpcClient["call"] };
  return { rpc, call };
}

describe("TableQuery", () => {
  it("select with no where sends empty filter", async () => {
    const { rpc, call } = mockRpc();
    call.mockResolvedValueOnce([]);
    await createTableQuery<Expense>(rpc, "expenses").select();
    expect(call).toHaveBeenCalledWith({ op: "select", table: "expenses", where: {} });
  });

  it("where() produces a new instance without mutating the base", async () => {
    const { rpc, call } = mockRpc();
    const base = createTableQuery<Expense>(rpc, "expenses");
    const filtered = base.where({ category: "groceries" });
    expect(filtered).not.toBe(base);

    call.mockResolvedValueOnce([]);
    await base.select();
    expect(call).toHaveBeenLastCalledWith({ op: "select", table: "expenses", where: {} });

    call.mockResolvedValueOnce([]);
    await filtered.select();
    expect(call).toHaveBeenLastCalledWith({
      op: "select",
      table: "expenses",
      where: { category: "groceries" },
    });
  });

  it("chained where() merges filters", async () => {
    const { rpc, call } = mockRpc();
    call.mockResolvedValueOnce([]);
    await createTableQuery<Expense>(rpc, "expenses")
      .where({ category: "groceries" })
      .where({ amount: 10 })
      .select();
    expect(call).toHaveBeenCalledWith({
      op: "select",
      table: "expenses",
      where: { category: "groceries", amount: 10 },
    });
  });

  it("later where() overrides the same key", async () => {
    const { rpc, call } = mockRpc();
    call.mockResolvedValueOnce([]);
    await createTableQuery<Expense>(rpc, "expenses")
      .where({ category: "groceries" })
      .where({ category: "gas" })
      .select();
    expect(call).toHaveBeenCalledWith({
      op: "select",
      table: "expenses",
      where: { category: "gas" },
    });
  });

  it("selectOne returns first row or null", async () => {
    const { rpc, call } = mockRpc();
    const row = { id: "exp_1", amount: 5, category: "x" };
    call.mockResolvedValueOnce([row]);
    expect(await createTableQuery<Expense>(rpc, "expenses").selectOne()).toEqual(row);

    call.mockResolvedValueOnce([]);
    expect(await createTableQuery<Expense>(rpc, "expenses").selectOne()).toBeNull();
  });

  it("insert sends op=insert with row", async () => {
    const { rpc, call } = mockRpc();
    const inserted = { id: "exp_1", amount: 12.5, category: "groceries" };
    call.mockResolvedValueOnce(inserted);
    const result = await createTableQuery<Expense>(rpc, "expenses").insert({
      amount: 12.5,
      category: "groceries",
    });
    expect(call).toHaveBeenCalledWith({
      op: "insert",
      table: "expenses",
      row: { amount: 12.5, category: "groceries" },
    });
    expect(result).toEqual(inserted);
  });

  it("insertMany sends op=insertMany with rows and returns the inserted rows", async () => {
    const { rpc, call } = mockRpc();
    const rows = [
      { amount: 12.5, category: "groceries" },
      { amount: 40, category: "gas" },
    ];
    const inserted = rows.map((row, i) => ({ id: `exp_${i}`, ...row }));
    call.mockResolvedValueOnce(inserted);

    const result = await createTableQuery<Expense>(rpc, "expenses").insertMany(rows);

    expect(call).toHaveBeenCalledWith({ op: "insertMany", table: "expenses", rows });
    expect(result).toEqual(inserted);
  });

  it("update sends op=update with id + patch", async () => {
    const { rpc, call } = mockRpc();
    const updated = { id: "exp_1", amount: 20, category: "groceries" };
    call.mockResolvedValueOnce(updated);
    await createTableQuery<Expense>(rpc, "expenses").update("exp_1", { amount: 20 });
    expect(call).toHaveBeenCalledWith({
      op: "update",
      table: "expenses",
      id: "exp_1",
      row: { amount: 20 },
    });
  });

  it("delete sends op=delete with id", async () => {
    const { rpc, call } = mockRpc();
    call.mockResolvedValueOnce({ id: "exp_1" });
    const result = await createTableQuery<Expense>(rpc, "expenses").delete("exp_1");
    expect(call).toHaveBeenCalledWith({ op: "delete", table: "expenses", id: "exp_1" });
    expect(result).toEqual({ id: "exp_1" });
  });

  it("base query is reusable after .where() was called on it", async () => {
    const { rpc, call } = mockRpc();
    const base = createTableQuery<Expense>(rpc, "expenses");
    base.where({ category: "groceries" }); // throwaway derived query

    call.mockResolvedValueOnce([]);
    await base.select();
    expect(call).toHaveBeenLastCalledWith({ op: "select", table: "expenses", where: {} });
  });

  it("operator clause passes through verbatim", async () => {
    const { rpc, call } = mockRpc();
    call.mockResolvedValueOnce([]);
    await createTableQuery<Expense>(rpc, "expenses")
      .where({ amount: { gte: 5, lt: 10 } })
      .select();
    expect(call).toHaveBeenCalledWith({
      op: "select",
      table: "expenses",
      where: { amount: { gte: 5, lt: 10 } },
    });
  });

  it("`in` array clause passes through verbatim", async () => {
    const { rpc, call } = mockRpc();
    call.mockResolvedValueOnce([]);
    await createTableQuery<Expense>(rpc, "expenses")
      .where({ category: { in: ["groceries", "gas"] } })
      .select();
    expect(call).toHaveBeenCalledWith({
      op: "select",
      table: "expenses",
      where: { category: { in: ["groceries", "gas"] } },
    });
  });

  it("`like` clause passes through verbatim", async () => {
    const { rpc, call } = mockRpc();
    call.mockResolvedValueOnce([]);
    await createTableQuery<Expense>(rpc, "expenses")
      .where({ note: { like: "%test%" } })
      .select();
    expect(call).toHaveBeenCalledWith({
      op: "select",
      table: "expenses",
      where: { note: { like: "%test%" } },
    });
  });

  it("primitive shorthand and operator clause coexist on different fields", async () => {
    const { rpc, call } = mockRpc();
    call.mockResolvedValueOnce([]);
    await createTableQuery<Expense>(rpc, "expenses")
      .where({ category: "groceries", amount: { gt: 1 } })
      .select();
    expect(call).toHaveBeenCalledWith({
      op: "select",
      table: "expenses",
      where: { category: "groceries", amount: { gt: 1 } },
    });
  });

  it("later where() replaces an operator clause on the same field", async () => {
    const { rpc, call } = mockRpc();
    call.mockResolvedValueOnce([]);
    await createTableQuery<Expense>(rpc, "expenses")
      .where({ amount: { gt: 5 } })
      .where({ amount: { lt: 10 } })
      .select();
    expect(call).toHaveBeenCalledWith({
      op: "select",
      table: "expenses",
      where: { amount: { lt: 10 } },
    });
  });

  describe("sharing", () => {
    it("insert without opts omits shareWith from payload", async () => {
      const { rpc, call } = mockRpc();
      call.mockResolvedValueOnce({ id: "n_1", title: "x" });
      await createTableQuery(rpc, "notes").insert({ title: "x" });
      expect(call).toHaveBeenCalledWith({
        op: "insert",
        table: "notes",
        row: { title: "x" },
      });
    });

    it("insert with opts.shareWith forwards the array", async () => {
      const { rpc, call } = mockRpc();
      call.mockResolvedValueOnce({ id: "n_1", title: "x" });
      await createTableQuery(rpc, "notes").insert(
        { title: "x" },
        { shareWith: [{ email: "b@x.io", perm: "READ" }] },
      );
      expect(call).toHaveBeenCalledWith({
        op: "insert",
        table: "notes",
        row: { title: "x" },
        shareWith: [{ email: "b@x.io", perm: "READ" }],
      });
    });

    it("insertMany never sends shareWith, even if a caller bypasses the types", async () => {
      const { rpc, call } = mockRpc();
      call.mockResolvedValueOnce([{ id: "n_1", title: "x" }]);
      const insertManyUntyped = createTableQuery(rpc, "notes").insertMany as (
        ...args: unknown[]
      ) => Promise<unknown>;

      await insertManyUntyped([{ title: "x" }], {
        shareWith: [{ email: "b@x.io", perm: "READ" }],
      });

      expect(call.mock.calls[0]![0]).not.toHaveProperty("shareWith");
    });

    it("update with both shareWith and unshareWith forwards both", async () => {
      const { rpc, call } = mockRpc();
      call.mockResolvedValueOnce({ id: "n_1", title: "x" });
      await createTableQuery(rpc, "notes").update(
        "n_1",
        { title: "renamed" },
        {
          shareWith: [{ email: "c@x.io", perm: "WRITE" }],
          unshareWith: ["b@x.io"],
        },
      );
      expect(call).toHaveBeenCalledWith({
        op: "update",
        table: "notes",
        id: "n_1",
        row: { title: "renamed" },
        shareWith: [{ email: "c@x.io", perm: "WRITE" }],
        unshareWith: ["b@x.io"],
      });
    });

    it("update without opts omits both share fields", async () => {
      const { rpc, call } = mockRpc();
      call.mockResolvedValueOnce({ id: "n_1", title: "x" });
      await createTableQuery(rpc, "notes").update("n_1", { title: "y" });
      expect(call).toHaveBeenCalledWith({
        op: "update",
        table: "notes",
        id: "n_1",
        row: { title: "y" },
      });
    });

    it("share() sends op=share with email + perm", async () => {
      const { rpc, call } = mockRpc();
      call.mockResolvedValueOnce({ id: "n_1" });
      await createTableQuery(rpc, "notes").share("n_1", "b@x.io", "WRITE_DELETE");
      expect(call).toHaveBeenCalledWith({
        op: "share",
        table: "notes",
        id: "n_1",
        email: "b@x.io",
        perm: "WRITE_DELETE",
      });
    });

    it("unshare() sends op=unshare with email", async () => {
      const { rpc, call } = mockRpc();
      call.mockResolvedValueOnce({ id: "n_1" });
      await createTableQuery(rpc, "notes").unshare("n_1", "b@x.io");
      expect(call).toHaveBeenCalledWith({
        op: "unshare",
        table: "notes",
        id: "n_1",
        email: "b@x.io",
      });
    });
  });
});
