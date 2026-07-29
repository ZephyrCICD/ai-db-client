import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { audit } from "../audit.js";
import { ResolvedContext } from "../types.js";

test("audits the resolved target without retaining SQL literals", () => {
  const stateDir = mkdtempSync(join(tmpdir(), "ai-db-client-audit-"));
  const context: ResolvedContext = {
    profile: {
      name: "main",
      type: "postgres",
      database: "profile_default",
      schema: "public",
      capability: "dev_write",
    },
    database: "routed_database",
    schema: "tenant_schema",
    resolutionSource: "project_route",
    route: { match: "/workspace/app", profile: "main", database: "routed_database" },
  };

  const auditLog = audit(stateDir, {
    tool: "db_execute",
    context,
    sql: "/* password=comment-secret */ insert into users(email, password, token) values ('person@example.com', \"super-secret-123\", 0xdeadbeef)",
    error: "Key (email)=(person@example.com) already exists",
    ok: true,
    target: {
      requested: { database: "routed_database", schema: "tenant_schema" },
      actual: {
        database: "routed_database",
        schema: "tenant_schema",
        user: "app",
        serverAddress: "db.example.test",
        serverPort: 5432,
      },
      verified: true,
    },
  });

  const entry = JSON.parse(readFileSync(auditLog, "utf8").trim());
  assert.equal(entry.database, "routed_database");
  assert.equal(entry.schema, "tenant_schema");
  assert.equal(entry.resolutionSource, "project_route");
  assert.equal(entry.targetVerified, true);
  assert.equal(entry.actualTarget.database, "routed_database");
  assert.equal(entry.operation, "insert");
  assert.equal(entry.sqlPreview, undefined);
  assert.equal(entry.error, undefined);
  assert.match(entry.errorHash, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(entry), /person@example\.com|comment-secret|super-secret-123|deadbeef/);
});

test("audit never replaces a SQL safety error with its own parse failure", () => {
  const stateDir = mkdtempSync(join(tmpdir(), "ai-db-client-audit-invalid-"));
  const context: ResolvedContext = {
    profile: { name: "main", type: "postgres", capability: "read_only" },
    resolutionSource: "explicit_profile",
  };

  const auditLog = audit(stateDir, {
    tool: "db_execute",
    context,
    sql: "select 1; delete from users",
    error: "Database tools accept exactly one SQL statement per call.",
    ok: false,
  });

  const entry = JSON.parse(readFileSync(auditLog, "utf8").trim());
  assert.equal(entry.operation, "unclassified");
  assert.match(entry.sqlHash, /^[a-f0-9]{64}$/);
});
