import { Capability, DbProfile } from "./types.js";

const WRITE_KEYWORDS = new Set([
  "insert",
  "update",
  "delete",
  "merge",
  "replace",
  "create",
  "alter",
  "drop",
  "truncate",
  "grant",
  "revoke",
  "comment",
]);
const DDL_KEYWORDS = new Set(["create", "alter", "drop", "truncate", "grant", "revoke", "comment"]);
const ROW_MUTATION_KEYWORDS = new Set(["insert", "update", "delete", "merge", "replace"]);
const QUERY_START = new Set(["select", "with", "show", "describe", "desc", "explain"]);
const TRANSACTION_CONTROL = new Set(["begin", "start", "commit", "rollback", "savepoint", "release"]);
const STORED_ROUTINE_KEYWORDS = new Set(["call", "do", "execute"]);
const SERVER_SIDE_EFFECT_KEYWORDS = new Set([
  "outfile",
  "dumpfile",
  "load_file",
  "sys_exec",
  "sys_eval",
  "get_lock",
  "release_lock",
  "release_all_locks",
  "pg_read_file",
  "pg_read_binary_file",
  "pg_ls_dir",
  "pg_stat_file",
  "lo_import",
  "lo_export",
  "dblink",
  "dblink_exec",
  "pg_advisory_lock",
  "pg_try_advisory_lock",
  "pg_notify",
]);

interface SqlAnalysis {
  statement: string;
  tokens: string[];
}

function stripQuotedAndCommentedText(sql: string): string {
  let result = "";
  let index = 0;

  while (index < sql.length) {
    const current = sql[index];
    const next = sql[index + 1];

    if (current === "-" && next === "-") {
      index += 2;
      while (index < sql.length && sql[index] !== "\n") index += 1;
      result += " ";
      continue;
    }

    if (current === "/" && next === "*") {
      index += 2;
      let depth = 1;
      while (index < sql.length && depth > 0) {
        if (sql[index] === "/" && sql[index + 1] === "*") {
          depth += 1;
          index += 2;
        } else if (sql[index] === "*" && sql[index + 1] === "/") {
          depth -= 1;
          index += 2;
        } else {
          index += 1;
        }
      }
      result += " ";
      continue;
    }

    const dollarTag = current === "$" ? sql.slice(index).match(/^\$[A-Za-z_0-9]*\$/)?.[0] : undefined;
    if (dollarTag) {
      const closingIndex = sql.indexOf(dollarTag, index + dollarTag.length);
      index = closingIndex === -1 ? sql.length : closingIndex + dollarTag.length;
      result += " ";
      continue;
    }

    if (current === "'") {
      const quote = current;
      index += 1;
      while (index < sql.length) {
        if (sql[index] === "\\") {
          index += 2;
        } else if (sql[index] === quote && sql[index + 1] === quote) {
          index += 2;
        } else if (sql[index] === quote) {
          index += 1;
          break;
        } else {
          index += 1;
        }
      }
      result += " ";
      continue;
    }

    if (current === '"' || current === "`") {
      const quote = current;
      let identifier = "";
      index += 1;
      while (index < sql.length) {
        if (sql[index] === "\\") {
          identifier += sql[index + 1] ?? "";
          index += 2;
        } else if (sql[index] === quote && sql[index + 1] === quote) {
          identifier += quote;
          index += 2;
        } else if (sql[index] === quote) {
          index += 1;
          break;
        } else {
          identifier += sql[index];
          index += 1;
        }
      }
      result += ` ${identifier.toLowerCase()} `;
      continue;
    }

    result += current.toLowerCase();
    index += 1;
  }

  return result;
}

function analyzeSingleStatement(sql: string): SqlAnalysis {
  const cleaned = stripQuotedAndCommentedText(sql);
  const statements = cleaned.split(";").map((statement) => statement.trim()).filter(Boolean);
  if (statements.length !== 1) {
    throw new Error("Database tools accept exactly one SQL statement per call.");
  }
  const statement = statements[0];
  const tokens = statement.match(/[a-z_][a-z0-9_$]*/g) ?? [];
  if (tokens.length === 0) throw new Error("SQL statement is empty.");
  return { statement, tokens };
}

function containsWrite(tokens: string[]): boolean {
  return tokens.some((token) => WRITE_KEYWORDS.has(token));
}

function containsStoredRoutine(tokens: string[]): boolean {
  return STORED_ROUTINE_KEYWORDS.has(tokens[0]);
}

function containsServerSideEffect(tokens: string[]): boolean {
  return tokens.some((token) => SERVER_SIDE_EFFECT_KEYWORDS.has(token));
}

export function sqlOperation(sql: string): string {
  const { tokens } = analyzeSingleStatement(sql);
  return tokens.find((token) => WRITE_KEYWORDS.has(token)) ?? tokens[0];
}

export function isRowMutatingSql(sql: string): boolean {
  try {
    return ROW_MUTATION_KEYWORDS.has(sqlOperation(sql));
  } catch {
    return false;
  }
}

export function isReadOnlySql(sql: string): boolean {
  try {
    const { tokens } = analyzeSingleStatement(sql);
    return QUERY_START.has(tokens[0]) &&
      !containsWrite(tokens) &&
      !containsStoredRoutine(tokens) &&
      !containsServerSideEffect(tokens) &&
      !tokens.some((token) => TRANSACTION_CONTROL.has(token));
  } catch {
    return false;
  }
}

export function isWriteSql(sql: string): boolean {
  try {
    return containsWrite(analyzeSingleStatement(sql).tokens);
  } catch {
    return false;
  }
}

export function isDdlSql(sql: string): boolean {
  try {
    return analyzeSingleStatement(sql).tokens.some((token) => DDL_KEYWORDS.has(token));
  } catch {
    return false;
  }
}

function canWrite(capability: Capability): boolean {
  return capability === "dev_write" || capability === "dev_ddl" || capability === "admin_tools";
}

function canDdl(capability: Capability): boolean {
  return capability === "dev_ddl" || capability === "admin_tools";
}

export function assertCanQuery(sql: string): void {
  const { tokens } = analyzeSingleStatement(sql);
  if (containsServerSideEffect(tokens) || containsStoredRoutine(tokens)) {
    throw new Error("db_query rejects SQL forms that can cause server-side effects.");
  }
  if (!QUERY_START.has(tokens[0]) || containsWrite(tokens) || tokens.some((token) => TRANSACTION_CONTROL.has(token))) {
    throw new Error("db_query only accepts read-only SQL. Use db_execute for writes.");
  }
  if (tokens[0] === "explain" && tokens.includes("analyze")) {
    throw new Error("EXPLAIN ANALYZE is not allowed because it executes the statement.");
  }
}

export function assertCanExplain(sql: string): void {
  const { tokens } = analyzeSingleStatement(sql);
  if (tokens[0] === "analyze" || tokens.includes("analyze")) {
    throw new Error("EXPLAIN ANALYZE is not allowed because it executes the statement.");
  }
  if (containsServerSideEffect(tokens) || containsStoredRoutine(tokens)) {
    throw new Error("db_explain rejects SQL forms that can cause server-side effects.");
  }
  if (!QUERY_START.has(tokens[0]) || tokens[0] === "explain" || containsWrite(tokens)) {
    throw new Error("db_explain only accepts one read-only SQL statement without EXPLAIN ANALYZE.");
  }
}

export function assertAffectedRows(
  profile: DbProfile,
  rowCount?: number | null,
  required = false,
): void {
  if (
    required &&
    profile.maxAffectedRows !== undefined &&
    (rowCount === undefined || rowCount === null || !Number.isFinite(rowCount))
  ) {
    throw new Error(
      `Adapter cannot enforce profile limit ${profile.maxAffectedRows} because the affected row count is unavailable. Transaction rolled back.`,
    );
  }
  if (
    rowCount !== undefined &&
    rowCount !== null &&
    profile.maxAffectedRows !== undefined &&
    rowCount > profile.maxAffectedRows
  ) {
    throw new Error(
      `Affected row count ${rowCount} exceeds profile limit ${profile.maxAffectedRows}. Transaction rolled back.`,
    );
  }
}

export function assertCanExecute(
  profile: DbProfile,
  sql: string,
  options: { confirmed?: boolean; dryRun?: boolean } = {},
): void {
  const { tokens } = analyzeSingleStatement(sql);
  if (containsStoredRoutine(tokens)) {
    throw new Error(
      "Stored routines are not supported because their effects and transaction boundaries cannot be bounded reliably.",
    );
  }
  if (!containsWrite(tokens)) {
    throw new Error("db_execute only accepts write or DDL SQL. Use db_query for reads.");
  }

  if (profile.capability === "prod_guarded") {
    throw new Error("Production guarded profiles are read-only in this server.");
  }

  if (!canWrite(profile.capability)) {
    throw new Error(`Profile ${profile.name} has capability ${profile.capability}; writes are not allowed.`);
  }

  if (tokens.some((token) => DDL_KEYWORDS.has(token)) && !canDdl(profile.capability)) {
    throw new Error(`Profile ${profile.name} does not allow DDL. Use a dev_ddl or admin_tools profile.`);
  }

  const firstWriteIndex = tokens.findIndex((token) => WRITE_KEYWORDS.has(token));
  const firstWrite = tokens[firstWriteIndex];
  if (
    (firstWrite === "update" || firstWrite === "delete") &&
    !tokens.slice(firstWriteIndex + 1).includes("where")
  ) {
    throw new Error("Refusing UPDATE/DELETE without WHERE.");
  }

  if (tokens.some((token) => token === "drop" || token === "truncate") && !options.confirmed && !options.dryRun) {
    throw new Error("Dangerous SQL requires confirmed=true.");
  }
}
