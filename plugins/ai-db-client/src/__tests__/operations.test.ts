import assert from "node:assert/strict";
import test from "node:test";
import { executeSeed, executeStatement } from "../operations.js";
import { DbAdapter } from "../adapters/base.js";
import { ResolvedContext } from "../types.js";

const context: ResolvedContext = {
  profile: {
    name: "test",
    type: "postgres",
    capability: "dev_write",
  },
  resolutionSource: "explicit_profile",
};

test("runs seed statements through one adapter batch", async () => {
  let batchCalls = 0;
  const adapter = {
    executeBatch: async (_context: ResolvedContext, statements: string[]) => {
      batchCalls += 1;
      return statements.map(() => ({ profile: "test", rowCount: 1 }));
    },
  } as unknown as DbAdapter;

  const results = await executeSeed(adapter, context, {
    statements: [
      "insert into users(id) values (1)",
      "insert into users(id) values (2)",
    ],
  });

  assert.equal(batchCalls, 1);
  assert.equal(results.length, 2);
});

test("allows a legal write through the shared execute operation", async () => {
  let calls = 0;
  const adapter = {
    execute: async () => {
      calls += 1;
      return { profile: "test", rowCount: 1 };
    },
  } as unknown as DbAdapter;

  const result = await executeStatement(adapter, context, {
    sql: "update users set active = false where id = 1",
  });

  assert.equal(calls, 1);
  assert.equal(result.rowCount, 1);
});

test("rejects reads sent through the shared execute operation", async () => {
  const adapter = {} as DbAdapter;

  await assert.rejects(
    () => executeStatement(adapter, context, { sql: "select * from users" }),
    /db_execute only accepts write or DDL SQL/,
  );
});

test("refuses multi-statement seeds when an adapter cannot guarantee atomicity", async () => {
  const adapter = {} as DbAdapter;

  await assert.rejects(
    () =>
      executeSeed(adapter, context, {
        statements: [
          "insert into users(id) values (1)",
          "insert into users(id) values (2)",
        ],
      }),
    /does not support atomic seed batches/,
  );
});

test("refuses mixed MySQL DDL batches because DDL auto-commits", async () => {
  const adapter = {
    executeBatch: async () => [],
  } as unknown as DbAdapter;
  const mysqlContext: ResolvedContext = {
    ...context,
    profile: { ...context.profile, type: "mysql", capability: "dev_ddl" },
  };

  await assert.rejects(
    () =>
      executeSeed(adapter, mysqlContext, {
        statements: [
          "create table users(id bigint primary key)",
          "insert into users(id) values (1)",
        ],
      }),
    /MySQL DDL auto-commits/,
  );
});
