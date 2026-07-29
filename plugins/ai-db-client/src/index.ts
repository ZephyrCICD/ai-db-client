#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { audit } from "./audit.js";
import { loadConfig, resolveContext } from "./config.js";
import { getAdapter } from "./adapters/index.js";
import { assertCanExplain, assertCanQuery } from "./safety.js";
import { suggestProfile, suggestProfileVariant } from "./profileSuggestion.js";
import { executeSeed, executeStatement } from "./operations.js";
import { Capability } from "./types.js";
import { SERVER_FEATURES, SERVER_VERSION } from "./version.js";

const config = loadConfig();

const server = new McpServer({
  name: "ai-db-client",
  version: SERVER_VERSION,
});

const contextShape = {
  profile: z.string().optional().describe("Configured database profile name."),
  projectPath: z.string().optional().describe("Current project path used by project routing."),
  database: z.string().optional().describe("Override database/dbname for this call."),
  schema: z.string().optional().describe("Override schema/search_path for this call."),
  role: z.string().optional().describe("Logical database role for multi-database project routing."),
};

function ctx(args: {
  profile?: string;
  projectPath?: string;
  database?: string;
  schema?: string;
  role?: string;
}) {
  return resolveContext(config, args.profile, args.projectPath, args.database, args.schema, args.role);
}

function jsonText(value: unknown) {
  const payload = value !== null && typeof value === "object" && !Array.isArray(value)
    ? { serverVersion: SERVER_VERSION, ...(value as Record<string, unknown>) }
    : value;
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function endpointSummary(profile: ReturnType<typeof ctx>["profile"]) {
  if (profile.urlEnv) {
    return {
      kind: "url_env",
      urlEnv: profile.urlEnv,
      configured: Boolean(process.env[profile.urlEnv]),
    };
  }
  return {
    kind: "host_port",
    host: profile.host,
    port: profile.port,
  };
}

function credentialSummary(profile: ReturnType<typeof ctx>["profile"]) {
  return profile.passwordEnv
    ? {
        passwordEnv: profile.passwordEnv,
        configured: Boolean(process.env[profile.passwordEnv]),
      }
    : { passwordEnv: undefined, configured: undefined };
}

server.tool("db_server_info", {}, async () => {
  return jsonText({
    name: "ai-db-client",
    version: SERVER_VERSION,
    features: SERVER_FEATURES,
    configDir: config.configDir,
    stateDir: config.stateDir,
    profileCount: config.profiles.size,
    projectRouteCount: config.projects.length,
  });
});

server.tool("db_list_profiles", {}, async () => {
  return jsonText({
    configDir: config.configDir,
    stateDir: config.stateDir,
    profiles: [...config.profiles.values()].map((profile) => ({
      name: profile.name,
      type: profile.type,
      database: profile.database,
      schema: profile.schema,
      capability: profile.capability,
      extensions: profile.extensions ?? [],
      description: profile.description,
      endpoint: endpointSummary(profile),
      credentials: credentialSummary(profile),
    })),
  });
});

server.tool(
  "db_resolve_context",
  {
    ...contextShape,
  },
  async (args) => {
    const resolved = ctx(args);
    return jsonText({
      profile: resolved.profile.name,
      type: resolved.profile.type,
      database: resolved.database,
      schema: resolved.schema,
      capability: resolved.profile.capability,
      endpoint: endpointSummary(resolved.profile),
      credentials: credentialSummary(resolved.profile),
      requestedTarget: { database: resolved.database, schema: resolved.schema },
      targetVerified: false,
      route: resolved.route,
      resolutionSource: resolved.resolutionSource,
      matchedProjectPath: resolved.matchedProjectPath,
    });
  },
);

server.tool(
  "db_ping",
  {
    ...contextShape,
  },
  async (args) => {
    const resolved = ctx(args);
    const adapter = getAdapter(resolved.profile.type);
    return jsonText(await adapter.ping(resolved));
  },
);

server.tool(
  "db_query",
  {
    ...contextShape,
    sql: z.string().describe("Read-only SQL."),
    params: z.array(z.unknown()).optional(),
    limit: z.number().int().positive().max(10000).optional(),
  },
  async (args) => {
    const resolved = ctx(args);
    assertCanQuery(args.sql);
    const adapter = getAdapter(resolved.profile.type);
    return jsonText(await adapter.query(resolved, args));
  },
);

server.tool(
  "db_execute",
  {
    ...contextShape,
    sql: z.string().describe("Write or DDL SQL. Guarded by profile capability and safety policy."),
    params: z.array(z.unknown()).optional(),
    confirmed: z.boolean().optional().describe("Required for dangerous operations."),
    dryRun: z.boolean().optional().describe("Validate local capability and policy only, without connecting or executing."),
  },
  async (args) => {
    const resolved = ctx(args);
    const adapter = getAdapter(resolved.profile.type);
    try {
      const result = await executeStatement(adapter, resolved, args);
      const auditLog = audit(config.stateDir, {
        tool: "db_execute",
        context: resolved,
        sql: args.sql,
        dryRun: args.dryRun,
        ok: true,
        target: result.target,
      });
      return jsonText({ ...result, auditLog });
    } catch (error) {
      audit(config.stateDir, {
        tool: "db_execute",
        context: resolved,
        sql: args.sql,
        dryRun: args.dryRun,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  },
);

server.tool(
  "db_seed",
  {
    ...contextShape,
    statements: z.array(z.string()).min(1).describe("Idempotent seed or mock-data SQL statements."),
    confirmed: z.boolean().optional().describe("Required for dangerous operations."),
    dryRun: z.boolean().optional().describe("Validate local capability and policy only, without connecting or executing."),
  },
  async (args) => {
    const resolved = ctx(args);
    const adapter = getAdapter(resolved.profile.type);
    try {
      const results = await executeSeed(adapter, resolved, args);
      const auditLog = audit(config.stateDir, {
        tool: "db_seed",
        context: resolved,
        action: `${args.statements.length} statements`,
        dryRun: args.dryRun,
        ok: true,
        target: results.find((result) => result.target)?.target,
      });
      return jsonText({
        profile: resolved.profile.name,
        database: resolved.database,
        schema: resolved.schema,
        dryRun: args.dryRun,
        statementCount: args.statements.length,
        results,
        auditLog,
      });
    } catch (error) {
      audit(config.stateDir, {
        tool: "db_seed",
        context: resolved,
        action: `${args.statements.length} statements`,
        dryRun: args.dryRun,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  },
);

server.tool(
  "db_list_tables",
  {
    ...contextShape,
  },
  async (args) => {
    const resolved = ctx(args);
    const adapter = getAdapter(resolved.profile.type);
    return jsonText(await adapter.listTables(resolved));
  },
);

server.tool(
  "db_table_schema",
  {
    ...contextShape,
    table: z.string(),
  },
  async (args) => {
    const resolved = ctx(args);
    const adapter = getAdapter(resolved.profile.type);
    return jsonText(await adapter.tableSchema(resolved, args.table));
  },
);

server.tool(
  "db_explain",
  {
    ...contextShape,
    sql: z.string(),
  },
  async (args) => {
    const resolved = ctx(args);
    assertCanExplain(args.sql);
    const adapter = getAdapter(resolved.profile.type);
    if (!adapter.explain) throw new Error(`${resolved.profile.type} adapter does not support explain yet.`);
    return jsonText(await adapter.explain(resolved, args.sql));
  },
);

server.tool(
  "db_suggest_profile",
  {
    text: z.string().describe("Conversation text or connection notes to summarize into a profile suggestion."),
    preferredName: z.string().optional(),
    projectPath: z.string().optional(),
    role: z.string().optional().describe("Logical database role to include in the route suggestion."),
  },
  async (args) => {
    return jsonText(suggestProfile(args));
  },
);

server.tool(
  "db_suggest_profile_variant",
  {
    baseProfile: z.string().describe("Existing configured profile to reuse without reading credential values."),
    preferredName: z.string().optional(),
    database: z.string().optional(),
    schema: z.string().optional(),
    capability: z.enum(["read_only", "dev_write", "dev_ddl", "admin_tools", "prod_guarded"]).optional(),
    projectPath: z.string().optional(),
    role: z.string().optional().describe("Logical database role for the optional route suggestion."),
  },
  async (args) => {
    const baseProfile = config.profiles.get(args.baseProfile);
    if (!baseProfile) throw new Error(`Unknown database profile: ${args.baseProfile}`);
    return jsonText(suggestProfileVariant(baseProfile, {
      preferredName: args.preferredName,
      database: args.database,
      schema: args.schema,
      capability: args.capability as Capability | undefined,
      projectPath: args.projectPath,
      role: args.role,
    }));
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
