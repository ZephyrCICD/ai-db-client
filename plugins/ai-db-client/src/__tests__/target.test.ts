import assert from "node:assert/strict";
import test from "node:test";
import {
  connectionUrlForDatabase,
  connectionUrlWithPassword,
  requireEnvironmentReference,
  verifyTargetIdentity,
} from "../target.js";

test("overrides the database in PostgreSQL URL profiles", () => {
  const result = connectionUrlForDatabase(
    "postgresql://app:credential-placeholder@db.example.test:5432/postgres?sslmode=require",
    "app_dev",
    ["postgres:", "postgresql:"],
  );

  const parsed = new URL(result);
  assert.equal(parsed.pathname, "/app_dev");
  assert.equal(parsed.searchParams.get("sslmode"), "require");
  assert.equal(parsed.hostname, "db.example.test");
});

test("overrides the database in MySQL URL profiles", () => {
  const result = connectionUrlForDatabase(
    "mysql://app:credential-placeholder@db.example.test:3306/default_db?ssl=true",
    "ship_journal",
    ["mysql:"],
  );

  const parsed = new URL(result);
  assert.equal(parsed.pathname, "/ship_journal");
  assert.equal(parsed.searchParams.get("ssl"), "true");
});

test("applies password environment references to URL profiles", () => {
  const result = connectionUrlWithPassword(
    "postgresql://app@db.example.test:5432/postgres",
    "credential-placeholder",
  );

  const parsed = new URL(result);
  assert.equal(parsed.username, "app");
  assert.equal(parsed.password, "credential-placeholder");
});

test("redacts invalid URL errors while applying password references", () => {
  assert.throws(
    () => connectionUrlWithPassword("not-a-url-with-sensitive-context", "credential-placeholder"),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /configured connection URL is invalid/i);
      assert.doesNotMatch(error.message, /sensitive-context|credential-placeholder/);
      return true;
    },
  );
});

test("refuses an unparseable URL when a database override must be honored", () => {
  assert.throws(
    () => connectionUrlForDatabase("host=db.example.test dbname=postgres", "app_dev", ["postgres:"]),
    /cannot safely apply database override app_dev/i,
  );
});

test("requires configured environment references instead of silently falling back", () => {
  assert.throws(
    () => requireEnvironmentReference("DB_PROFILE_MAIN", {}, "connection URL"),
    /DB_PROFILE_MAIN.*not set/i,
  );
  assert.equal(
    requireEnvironmentReference("DB_PROFILE_MAIN", { DB_PROFILE_MAIN: "configured" }, "connection URL"),
    "configured",
  );
});

test("verifies the actual database and schema before returning results", () => {
  const target = verifyTargetIdentity(
    { database: "app_dev", schema: "tenant_1001" },
    {
      database: "app_dev",
      schema: "tenant_1001",
      user: "app",
      serverAddress: "db.example.test",
      serverPort: 5432,
    },
  );

  assert.equal(target.verified, true);
  assert.equal(target.actual.database, "app_dev");
});

test("fails closed when the actual database or schema differs", () => {
  assert.throws(
    () => verifyTargetIdentity(
      { database: "app_dev", schema: "tenant_1001" },
      { database: "postgres", schema: null },
    ),
    /target mismatch.*database requested=app_dev actual=postgres.*schema requested=tenant_1001 actual=<none>/i,
  );
});
