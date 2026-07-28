import assert from "node:assert/strict";
import test from "node:test";
import { ClientConfig, resolveContext } from "../config.js";
import { DbProfile } from "../types.js";

const postgresProfile: DbProfile = {
  name: "postgres_main",
  type: "postgres",
  database: "postgres",
  schema: "public",
  capability: "read_only",
};

const mysqlProfile: DbProfile = {
  name: "ship_mysql",
  type: "mysql",
  database: "ship",
  capability: "dev_write",
};

function config(overrides: Partial<ClientConfig> = {}): ClientConfig {
  return {
    profiles: new Map([
      [postgresProfile.name, postgresProfile],
      [mysqlProfile.name, mysqlProfile],
    ]),
    projects: [],
    configDir: "/tmp/config",
    stateDir: "/tmp/state",
    ...overrides,
  };
}

test("does not silently use the only profile for an unmatched project path", () => {
  const singleProfileConfig = config({
    profiles: new Map([[postgresProfile.name, postgresProfile]]),
  });

  assert.throws(
    () => resolveContext(singleProfileConfig, undefined, "/workspace/unmatched"),
    /No project route matched/,
  );
});

test("reports explicit profile resolution provenance", () => {
  const resolved = resolveContext(config(), "postgres_main", "/workspace/app");

  assert.equal(resolved.resolutionSource, "explicit_profile");
  assert.equal(resolved.matchedProjectPath, undefined);
});

test("uses the longest matching project route", () => {
  const resolved = resolveContext(
    config({
      projects: [
        { match: "/workspace/ship", profile: "postgres_main" },
        { match: "/workspace/ship/sync", profile: "ship_mysql" },
      ],
    }),
    undefined,
    "/workspace/ship/sync/module",
  );

  assert.equal(resolved.profile.name, "ship_mysql");
  assert.equal(resolved.route?.match, "/workspace/ship/sync");
  assert.equal(resolved.resolutionSource, "project_route");
  assert.equal(resolved.matchedProjectPath, "/workspace/ship/sync/module");
});

test("does not match an absolute route against a sibling path prefix", () => {
  assert.throws(
    () =>
      resolveContext(
        config({
          projects: [{ match: "/workspace/app", profile: "postgres_main" }],
        }),
        undefined,
        "/workspace/application",
      ),
    /No project route matched/,
  );
});

test("selects a database role within a multi-database project", () => {
  const resolved = resolveContext(
    config({
      projects: [
        { match: "/workspace/sango", role: "target", profile: "postgres_main" },
        { match: "/workspace/sango", role: "journal", profile: "ship_mysql" },
      ],
    }),
    undefined,
    "/workspace/sango",
    undefined,
    undefined,
    "journal",
  );

  assert.equal(resolved.profile.name, "ship_mysql");
  assert.equal(resolved.route?.role, "journal");
});

test("does not fall back to a different role when an exact role is requested", () => {
  assert.throws(
    () =>
      resolveContext(
        config({
          projects: [
            { match: "/workspace/sango", role: "target", profile: "postgres_main" },
          ],
        }),
        undefined,
        "/workspace/sango",
        undefined,
        undefined,
        "journal",
      ),
    /No project route matched.*role journal/,
  );
});

test("requires a role when matching routes are ambiguous", () => {
  assert.throws(
    () =>
      resolveContext(
        config({
          projects: [
            { match: "/workspace/sango", role: "target", profile: "postgres_main" },
            { match: "/workspace/sango", role: "journal", profile: "ship_mysql" },
          ],
        }),
        undefined,
        "/workspace/sango",
      ),
    /Multiple database roles match/,
  );
});
