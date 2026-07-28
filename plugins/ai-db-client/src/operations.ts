import { BatchExecuteOptions, DbAdapter, ExecuteOptions } from "./adapters/base.js";
import { assertCanExecute, isDdlSql } from "./safety.js";
import { ExecuteResult, ResolvedContext } from "./types.js";

export interface SeedOptions extends BatchExecuteOptions {
  statements: string[];
}

export async function executeStatement(
  adapter: DbAdapter,
  context: ResolvedContext,
  options: ExecuteOptions,
): Promise<ExecuteResult> {
  assertCanExecute(context.profile, options.sql, options);
  return adapter.execute(context, options);
}

export async function executeSeed(
  adapter: DbAdapter,
  context: ResolvedContext,
  options: SeedOptions,
): Promise<ExecuteResult[]> {
  if (
    context.profile.type === "mysql" &&
    options.statements.length > 1 &&
    options.statements.some(isDdlSql)
  ) {
    throw new Error(
      "MySQL DDL auto-commits, so it cannot be combined with other statements in an atomic seed batch.",
    );
  }

  for (const sql of options.statements) {
    assertCanExecute(context.profile, sql, options);
  }

  if (adapter.executeBatch) {
    return adapter.executeBatch(context, options.statements, options);
  }

  if (options.statements.length > 1) {
    throw new Error(
      `${context.profile.type} adapter does not support atomic seed batches; use one idempotent statement or an official database CLI.`,
    );
  }

  return [
    await adapter.execute(context, {
      sql: options.statements[0],
      confirmed: options.confirmed,
      dryRun: options.dryRun,
    }),
  ];
}
