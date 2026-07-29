import mysql from "mysql2/promise";
import { BatchExecuteOptions, DbAdapter, ExecuteOptions, QueryOptions } from "./base.js";
import { ExecuteResult, QueryResult, ResolvedContext } from "../types.js";
import { assertAffectedRows, isRowMutatingSql } from "../safety.js";
import {
  connectionUrlForDatabase,
  connectionUrlWithPassword,
  requireEnvironmentReference,
  verifyTargetIdentity,
} from "../target.js";

async function connection(context: ResolvedContext): Promise<mysql.Connection> {
  const { profile } = context;
  const rawUri = profile.urlEnv
    ? requireEnvironmentReference(profile.urlEnv, process.env, "connection URL")
    : undefined;
  const routedUri = rawUri
    ? connectionUrlForDatabase(rawUri, context.database, ["mysql:"])
    : undefined;
  const password = profile.passwordEnv
    ? requireEnvironmentReference(profile.passwordEnv, process.env, "database password")
    : undefined;
  const uri = routedUri ? connectionUrlWithPassword(routedUri, password) : undefined;
  if (uri) return mysql.createConnection(uri);
  return mysql.createConnection({
    host: profile.host,
    port: profile.port,
    database: context.database,
    user: profile.user,
    password,
    ssl: profile.ssl === true ? {} : (profile.ssl as mysql.SslOptions | undefined),
  });
}

async function withConnection<T>(
  context: ResolvedContext,
  fn: (connection: mysql.Connection, target: NonNullable<QueryResult["target"]>) => Promise<T>,
): Promise<T> {
  const conn = await connection(context);
  try {
    const [identityRows] = await conn.query(
      "select database() as database, database() as `schema`, current_user() as user, @@hostname as server_address, @@port as server_port",
    );
    const row = toRows(identityRows)[0] ?? {};
    const target = verifyTargetIdentity(
      { database: context.database, schema: context.schema },
      {
        database: (row.database as string | null | undefined) ?? null,
        schema: (row.schema as string | null | undefined) ?? null,
        user: (row.user as string | null | undefined) ?? null,
        serverAddress: (row.server_address as string | null | undefined) ?? null,
        serverPort: (row.server_port as number | null | undefined) ?? null,
      },
    );
    return await fn(conn, target);
  } finally {
    await conn.end();
  }
}

function toRows(rows: unknown): Record<string, unknown>[] {
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
}

function toQueryResult(
  context: ResolvedContext,
  target: NonNullable<QueryResult["target"]>,
  rows: unknown,
  fields: mysql.FieldPacket[] | undefined,
  limit?: number,
): QueryResult {
  const records = toRows(rows);
  const max = limit ?? context.profile.defaultLimit ?? 100;
  return {
    columns: fields?.map((field) => field.name) ?? Object.keys(records[0] ?? {}),
    rows: records.slice(0, max),
    rowCount: records.length,
    truncated: records.length > max,
    profile: context.profile.name,
    database: target.actual.database ?? context.database,
    schema: target.actual.schema ?? context.schema,
    target,
  };
}

export class MySqlAdapter implements DbAdapter {
  async ping(context: ResolvedContext): Promise<Record<string, unknown>> {
    return withConnection(context, async (conn, target) => {
      const [rows] = await conn.query("select database() as database, version() as version");
      return {
        ok: true,
        profile: context.profile.name,
        type: "mysql",
        ...(toRows(rows)[0] ?? {}),
        schema: target.actual.schema,
        target,
      };
    });
  }

  async query(context: ResolvedContext, options: QueryOptions): Promise<QueryResult> {
    return withConnection(context, async (conn, target) => {
      await conn.query("start transaction read only");
      try {
        const [rows, fields] = await conn.query(options.sql, options.params);
        await conn.rollback();
        return toQueryResult(context, target, rows, fields as mysql.FieldPacket[], options.limit);
      } catch (error) {
        await conn.rollback();
        throw error;
      }
    });
  }

  async execute(context: ResolvedContext, options: ExecuteOptions): Promise<ExecuteResult> {
    if (options.dryRun) {
      return {
        profile: context.profile.name,
        database: context.database,
        schema: context.schema,
        dryRun: true,
        validation: "policy_only",
      };
    }
    return withConnection(context, async (conn, target) => {
      await conn.beginTransaction();
      try {
        const [result] = await conn.query(options.sql, options.params);
        const header = result as mysql.ResultSetHeader;
        const rowCount = Number.isFinite(header?.affectedRows) ? header.affectedRows : undefined;
        assertAffectedRows(context.profile, rowCount, isRowMutatingSql(options.sql));
        await conn.commit();
        return {
          command: "execute",
          rowCount,
          profile: context.profile.name,
          database: target.actual.database ?? context.database,
          schema: target.actual.schema ?? context.schema,
          target,
        };
      } catch (error) {
        await conn.rollback();
        throw error;
      }
    });
  }

  async executeBatch(
    context: ResolvedContext,
    statements: string[],
    options: BatchExecuteOptions = {},
  ): Promise<ExecuteResult[]> {
    if (options.dryRun) {
      return statements.map(() => ({
        profile: context.profile.name,
        database: context.database,
        schema: context.schema,
        dryRun: true,
        validation: "policy_only" as const,
      }));
    }

    return withConnection(context, async (conn, target) => {
      await conn.beginTransaction();
      try {
        const results: ExecuteResult[] = [];
        let affectedRows = 0;
        for (const sql of statements) {
          const [result] = await conn.query(sql);
          const header = result as mysql.ResultSetHeader;
          const rowCount = Number.isFinite(header?.affectedRows) ? header.affectedRows : undefined;
          assertAffectedRows(context.profile, rowCount, isRowMutatingSql(sql));
          affectedRows += rowCount ?? 0;
          assertAffectedRows(context.profile, affectedRows);
          results.push({
            command: "execute",
            rowCount,
            profile: context.profile.name,
            database: target.actual.database ?? context.database,
            schema: target.actual.schema ?? context.schema,
            target,
          });
        }
        await conn.commit();
        return results;
      } catch (error) {
        await conn.rollback();
        throw error;
      }
    });
  }

  async listTables(context: ResolvedContext): Promise<QueryResult> {
    return this.query(context, {
      sql: "select table_schema, table_name, table_type from information_schema.tables where table_schema = coalesce(?, database()) order by table_schema, table_name",
      params: [context.database],
      limit: context.profile.maxRows,
    });
  }

  async tableSchema(context: ResolvedContext, table: string): Promise<QueryResult> {
    return this.query(context, {
      sql: "select table_schema, table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = coalesce(?, database()) and table_name = ? order by ordinal_position",
      params: [context.database, table],
      limit: context.profile.maxRows,
    });
  }

  async explain(context: ResolvedContext, sql: string): Promise<QueryResult> {
    return this.query(context, { sql: `explain ${sql}`, limit: context.profile.maxRows });
  }
}
