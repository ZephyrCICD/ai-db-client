---
name: db-client
description: Use AI DB Client for any task that needs live PostgreSQL, TimescaleDB, MySQL, or TDengine state, even when database work is only one part of a larger debugging, migration, synchronization, backfill, zero-baseline integration test, watermark/checkpoint verification, or performance investigation. Use it to resolve project database roles, inspect schemas, run bounded queries and writes, initialize fixtures, preflight verifier SQL against the real engine, and suggest reusable profiles. Do not use it for static SQL or ORM code review that does not require a live database.
---

# AI DB Client

Use the `ai-db-client` MCP tools for interactive, bounded database work. For long-running polling, bulk load, full reset, dump/restore, or repeatable stateful acceptance tests, use versioned harness scripts and official database CLIs while keeping the target and safety gates below.

## Establish The Target

Treat target identity as a prerequisite, not an inference from connectivity.

1. List the logical database roles involved, such as `source`, `target`, `journal`, and `control`. A repository can use several engines and profiles.
2. Call `db_resolve_context` with `projectPath` and `role` when project routing should apply, or pass an explicit `profile`.
3. Check `resolutionSource`, profile, engine type, endpoint reference, database, schema, capability, and matched route.
4. Call `db_ping` and confirm that its reported engine/database matches the intended role.

Do not continue from an unmatched route or an unexpected `single_profile_fallback`. Call `db_list_profiles`, select an explicit profile if one is already correct, or propose a new redacted profile.

## Choose MCP Or A Harness

Use MCP tools for:

- schema and table inspection
- bounded ad hoc queries
- one focused write
- small, atomic fixture initialization
- query-plan and SQL-dialect preflight

Use an official CLI or a checked-in/attempt-scoped harness for:

- repeated polling and convergence loops
- large fixture generation or imports
- full database reset and recreation
- dump, restore, and export
- stateful integration tests spanning databases, queues, caches, or services

Stable harnesses make commands, counts, checkpoints, and failure evidence reproducible. Do not replace them with a long sequence of opaque MCP calls.

## Read And Verify

- Use `db_list_tables` or `db_table_schema` before assuming table shape.
- Use `db_query` only for one read-only statement and keep result limits bounded.
- Use least-privileged read profiles. The plugin blocks known server-file, advisory-lock, and privileged helper functions, but it cannot prove that every installed extension or UDF is side-effect free.
- Use `db_explain` on the exact target profile to preflight every verifier query before reset, traffic, or fixture publication. This catches engine-specific SQL errors before mutable test state exists.
- Never request `EXPLAIN ANALYZE`; it executes the statement.
- Use aggregate queries for full-count verification when the result is small. Use a harness for high-frequency polling or large result export.

## Write Safely

- `db_execute` accepts one write or DDL statement. Use parameters for values when supported.
- `dryRun: true` validates plugin policy only. It does not connect to the engine, validate SQL syntax, predict affected rows, or exercise constraints.
- Confirm profile, endpoint, database, schema, capability, reversibility, and the bounded row set immediately before execution.
- `UPDATE` and `DELETE` require a `WHERE` clause. `DROP` and `TRUNCATE` require explicit confirmation.
- Stored routines are rejected because their affected rows and transaction boundaries cannot be bounded reliably.
- `maxAffectedRows` is enforced before PostgreSQL/MySQL transactions commit when the adapter reports affected rows.
- `db_seed` executes PostgreSQL/MySQL statements in one transaction. Adapters that cannot guarantee an atomic multi-statement batch reject it; use one idempotent statement or an official CLI workflow instead.
- `prod_guarded` is read-only through this plugin. Explicit user authorization does not turn it into a write profile.
- Report the returned audit log path after a successful write when it helps traceability.

## Stateful Tests

Before calling a reset or backfill successful, record:

- resolved source and target identities
- initial counts and schema state
- checkpoints or watermarks
- expected batch/event shape
- final counts, gap checks, lag, and residual processes

If a run mutates state and then fails, preserve it as a failed attempt. Reset the declared targets and checkpoints before rerunning; do not combine partial attempts into a pass.

## Evolve Profiles Without Secrets

When a stable database role is repeatedly read from conversation or project configuration but has no matching profile:

1. Redact passwords, tokens, and URL user-info before calling `db_suggest_profile`. Keep the endpoint and database only when they are needed for the local profile suggestion.
2. Include the intended project path and logical role.
3. Show the redacted suggestion and explain whether a route is also needed.
4. Write local profile configuration only after explicit user confirmation and only with credential references such as environment-variable names.

Profiles and audit examples must not contain raw passwords, tokens, private keys, or production credentials.

## Default Interactive Flow

1. Resolve and verify the exact target role.
2. Ping the target.
3. Inspect tables or schema.
4. Preflight verifier SQL with `db_explain` when the task will later mutate state.
5. Query current data.
6. Run policy-only `dryRun` for a proposed write.
7. Execute the bounded write or atomic seed only when intent and target are clear.
8. Re-query invariants and report the resolved target, affected rows, and audit path.
