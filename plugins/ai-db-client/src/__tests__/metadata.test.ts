import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { SERVER_VERSION } from "../version.js";

function json(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

test("keeps package and marketplace versions aligned", () => {
  const packageRoot = process.cwd();
  const repositoryRoot = resolve(packageRoot, "../..");
  const packageJson = json(resolve(packageRoot, "package.json"));
  const codexManifest = json(resolve(packageRoot, ".codex-plugin/plugin.json"));
  const claudeManifest = json(resolve(repositoryRoot, ".claude-plugin/plugin.json"));
  const claudeMarketplace = json(resolve(repositoryRoot, ".claude-plugin/marketplace.json")) as {
    plugins: Array<{ version: string }>;
  };

  assert.equal(packageJson.version, SERVER_VERSION);
  assert.equal(codexManifest.version, SERVER_VERSION);
  assert.equal(claudeManifest.version, SERVER_VERSION);
  assert.equal(claudeMarketplace.plugins[0]?.version, SERVER_VERSION);
});

test("keeps Codex and Claude skill packages identical", () => {
  const packageRoot = process.cwd();
  const repositoryRoot = resolve(packageRoot, "../..");

  assert.equal(
    readFileSync(resolve(packageRoot, "skills/db-client/SKILL.md"), "utf8"),
    readFileSync(resolve(repositoryRoot, "skills/db-client/SKILL.md"), "utf8"),
  );
  assert.equal(
    readFileSync(resolve(packageRoot, "skills/db-client/evals/evals.json"), "utf8"),
    readFileSync(resolve(repositoryRoot, "skills/db-client/evals/evals.json"), "utf8"),
  );
});
