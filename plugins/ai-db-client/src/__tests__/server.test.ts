import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

function textPayload(result: unknown): Record<string, unknown> {
  assert.ok(result && typeof result === "object");
  const content = (result as { content?: unknown }).content;
  assert.ok(Array.isArray(content));
  const block = content.find(
    (item): item is { type: "text"; text: string } =>
      Boolean(item) &&
      typeof item === "object" &&
      (item as { type?: unknown }).type === "text" &&
      typeof (item as { text?: unknown }).text === "string",
  );
  assert.ok(block);
  return JSON.parse(block.text) as Record<string, unknown>;
}

test("publishes the target-verification runtime contract", { timeout: 15_000 }, async () => {
  const configDir = mkdtempSync(join(tmpdir(), "ai-db-client-server-config-"));
  const stateDir = mkdtempSync(join(tmpdir(), "ai-db-client-server-state-"));
  writeFileSync(join(configDir, "profiles.yaml"), `
profiles:
  main:
    type: postgres
    urlEnv: DB_PROFILE_MAIN
    database: postgres
    schema: public
    capability: read_only
`);
  writeFileSync(join(configDir, "projects.yaml"), `
projects:
  - match: /workspace/app
    role: target
    profile: main
    database: app_dev
    schema: tenant_1001
`);

  const builtServerEntry = process.env.AI_DB_CLIENT_TEST_SERVER_ENTRY;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: builtServerEntry
      ? [builtServerEntry]
      : ["--import", "tsx", "src/index.ts"],
    env: {
      ...process.env,
      AI_DB_CLIENT_CONFIG_DIR: configDir,
      AI_DB_CLIENT_STATE_DIR: stateDir,
    } as Record<string, string>,
  });
  const client = new Client({ name: "ai-db-client-test", version: "1.0.0" });

  try {
    await client.connect(transport);
    const tools = await client.listTools();
    const resolveTool = tools.tools.find((tool) => tool.name === "db_resolve_context");
    assert.ok(resolveTool);
    assert.ok("role" in (resolveTool.inputSchema.properties ?? {}));
    assert.ok(tools.tools.some((tool) => tool.name === "db_server_info"));
    assert.ok(tools.tools.some((tool) => tool.name === "db_suggest_profile_variant"));

    const serverInfo = textPayload(await client.callTool({ name: "db_server_info", arguments: {} }));
    assert.equal(serverInfo.serverVersion, "0.1.4");
    assert.deepEqual(serverInfo.features, [
      "logical_roles",
      "verified_target_identity",
      "url_database_override",
      "profile_variant_suggestions",
    ]);

    const resolved = textPayload(await client.callTool({
      name: "db_resolve_context",
      arguments: { projectPath: "/workspace/app", role: "target" },
    }));
    assert.equal(resolved.resolutionSource, "project_route");
    assert.deepEqual(resolved.requestedTarget, {
      database: "app_dev",
      schema: "tenant_1001",
    });
    assert.equal(resolved.targetVerified, false);
    assert.deepEqual(resolved.endpoint, {
      kind: "url_env",
      urlEnv: "DB_PROFILE_MAIN",
      configured: false,
    });

    const variant = textPayload(await client.callTool({
      name: "db_suggest_profile_variant",
      arguments: {
        baseProfile: "main",
        preferredName: "app_dev_ddl",
        database: "app_dev",
        schema: "tenant_1001",
        capability: "dev_ddl",
        projectPath: "/workspace/app",
        role: "target",
      },
    }));
    assert.equal(variant.profileName, "app_dev_ddl");
    assert.equal((variant.profile as Record<string, unknown>).urlEnv, "DB_PROFILE_MAIN");
  } finally {
    await client.close();
  }
});
