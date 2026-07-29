import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { sqlOperation } from "./safety.js";
import { ResolvedContext, TargetVerification } from "./types.js";

function auditOperation(sql: string): string {
  try {
    return sqlOperation(sql);
  } catch {
    return "unclassified";
  }
}

export function audit(
  stateDir: string,
  event: {
    tool: string;
    context: ResolvedContext;
    sql?: string;
    action?: string;
    dryRun?: boolean;
    ok: boolean;
    error?: string;
    target?: TargetVerification;
  },
): string {
  mkdirSync(stateDir, { recursive: true });
  const auditLog = join(stateDir, "audit.log");
  const entry = {
    ts: new Date().toISOString(),
    tool: event.tool,
    profile: event.context.profile.name,
    type: event.context.profile.type,
    database: event.context.database,
    schema: event.context.schema,
    actualTarget: event.target?.actual,
    targetVerified: event.target?.verified ?? false,
    resolutionSource: event.context.resolutionSource,
    route: event.context.route
      ? { match: event.context.route.match, role: event.context.route.role }
      : undefined,
    action: event.action,
    dryRun: event.dryRun,
    ok: event.ok,
    errorHash: event.error
      ? createHash("sha256").update(event.error).digest("hex")
      : undefined,
    operation: event.sql ? auditOperation(event.sql) : undefined,
    sqlHash: event.sql ? createHash("sha256").update(event.sql).digest("hex") : undefined,
  };
  appendFileSync(auditLog, `${JSON.stringify(entry)}\n`);
  return auditLog;
}
