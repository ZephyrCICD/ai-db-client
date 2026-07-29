import assert from "node:assert/strict";
import test from "node:test";
import { suggestProfile, suggestProfileVariant } from "../profileSuggestion.js";
import { DbProfile } from "../types.js";

test("redacts common credential forms from profile suggestions", () => {
  const suggestion = suggestProfile({
    text: [
      "postgresql://app:url-secret@db.example.test:5432/app",
      "host=db.example.test password: plain-secret",
      "token=token-secret Authorization: Bearer bearer-secret",
    ].join(" "),
    preferredName: "app_read",
  });

  const serialized = JSON.stringify(suggestion);
  assert.doesNotMatch(serialized, /url-secret|plain-secret|token-secret|bearer-secret/);
  assert.match(serialized, /<redacted>/);
});

test("includes the logical role in a project route suggestion", () => {
  const suggestion = suggestProfile({
    text: "mysql host=db.example.test database=ship user=app",
    projectPath: "/workspace/sango",
    role: "journal",
  }) as {
    profileName: string;
    projectRouteSuggestion: { match: string; role: string; profile: string };
  };

  assert.match(suggestion.profileName, /journal_mysql_ship/);
  assert.deepEqual(suggestion.projectRouteSuggestion, {
    match: "/workspace/sango",
    role: "journal",
    profile: suggestion.profileName,
    database: "ship",
    schema: undefined,
  });
});

test("suggests a write-capable variant without materializing credentials", () => {
  const baseProfile: DbProfile = {
    name: "main_read",
    type: "postgres",
    urlEnv: "DB_PROFILE_MAIN",
    database: "postgres",
    schema: "public",
    capability: "read_only",
    maxAffectedRows: 100,
  };

  const suggestion = suggestProfileVariant(baseProfile, {
    preferredName: "app_dev_ddl",
    database: "app_dev",
    schema: "tenant_1001",
    capability: "dev_ddl",
    projectPath: "/workspace/sango",
    role: "target",
  }) as {
    profile: DbProfile;
    projectRouteSuggestion: Record<string, unknown>;
    warnings: string[];
  };

  assert.equal(suggestion.profile.urlEnv, "DB_PROFILE_MAIN");
  assert.equal(suggestion.profile.database, "app_dev");
  assert.equal(suggestion.profile.schema, "tenant_1001");
  assert.equal(suggestion.profile.capability, "dev_ddl");
  assert.equal(suggestion.projectRouteSuggestion.role, "target");
  assert.match(suggestion.warnings.join(" "), /explicit user confirmation/i);
  assert.doesNotMatch(JSON.stringify(suggestion), /credential-placeholder/);
});

test("does not turn a production-guarded profile into a write profile", () => {
  const productionProfile: DbProfile = {
    name: "production",
    type: "postgres",
    host: "db.example.test",
    capability: "prod_guarded",
  };

  assert.throws(
    () => suggestProfileVariant(productionProfile, { capability: "dev_ddl" }),
    /prod_guarded.*cannot be cloned into a writable profile/i,
  );
});
