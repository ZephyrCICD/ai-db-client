import assert from "node:assert/strict";
import test from "node:test";
import {
  assertCanExecute,
  assertCanExplain,
  assertCanQuery,
  assertAffectedRows,
} from "../safety.js";
import { DbProfile } from "../types.js";

const readOnlyProfile: DbProfile = {
  name: "read_only",
  type: "postgres",
  capability: "read_only",
};

const writeProfile: DbProfile = {
  name: "dev_write",
  type: "postgres",
  capability: "dev_write",
};

test("rejects multiple statements in read-only queries", () => {
  assert.throws(
    () => assertCanQuery("select 1; delete from users where id = 1"),
    /exactly one SQL statement/,
  );
});

test("rejects data-modifying CTEs in read-only queries", () => {
  assert.throws(
    () =>
      assertCanQuery(
        "with removed as (delete from users where id = 1 returning id) select * from removed",
      ),
    /read-only SQL/,
  );
});

test("ignores write keywords inside comments and string literals", () => {
  assert.doesNotThrow(() =>
    assertCanQuery("select 'delete from users' as sample /* update users */"),
  );
});

test("rejects transaction-control wrappers that bypass write classification", () => {
  assert.throws(
    () =>
      assertCanExecute(
        readOnlyProfile,
        "begin; delete from users where id = 1; commit",
      ),
    /exactly one SQL statement/,
  );
});

test("allows bounded updates for write profiles", () => {
  assert.doesNotThrow(() =>
    assertCanExecute(writeProfile, "update users set active = false where id = 1"),
  );
});

test("does not treat an INSERT conflict clause as an unbounded UPDATE", () => {
  assert.doesNotThrow(() =>
    assertCanExecute(
      writeProfile,
      "insert into users(id, active) values (1, true) on conflict (id) do update set active = excluded.active",
    ),
  );
});

test("rejects EXPLAIN ANALYZE and write statements", () => {
  assert.throws(
    () => assertCanExplain("analyze delete from users where id = 1"),
    /EXPLAIN ANALYZE/,
  );
  assert.throws(
    () => assertCanExplain("delete from users where id = 1"),
    /read-only SQL/,
  );
  assert.doesNotThrow(() => assertCanExplain("select * from users where id = 1"));
});

test("rejects stored routines whose effects cannot be bounded", () => {
  assert.throws(
    () => assertCanExecute(writeProfile, "call rebuild_all_users()"),
    /stored routines/i,
  );
});

test("rejects server filesystem and privileged side effects in read queries", () => {
  assert.throws(
    () => assertCanQuery("select * from users into outfile '/tmp/users.csv'"),
    /server-side effects/,
  );
  assert.throws(
    () => assertCanQuery("select pg_read_file('/etc/passwd')"),
    /server-side effects/,
  );
  assert.throws(
    () => assertCanQuery("select get_lock('fixture', 10)"),
    /server-side effects/,
  );
  assert.throws(
    () => assertCanQuery("select \"pg_read_file\"('/etc/passwd')"),
    /server-side effects/,
  );
  assert.throws(
    () => assertCanQuery("select `get_lock`('fixture', 10)"),
    /server-side effects/,
  );
});

test("enforces the configured affected-row ceiling", () => {
  const boundedProfile = { ...writeProfile, maxAffectedRows: 10 };

  assert.doesNotThrow(() => assertAffectedRows(boundedProfile, 10));
  assert.throws(
    () => assertAffectedRows(boundedProfile, 11),
    /exceeds profile limit 10/,
  );
  assert.throws(
    () => assertAffectedRows(boundedProfile, undefined, true),
    /cannot enforce profile limit 10/,
  );
});
