---
name: db-client
description: Use AI DB Client for any task that needs live PostgreSQL, TimescaleDB, MySQL, or TDengine state, even when database work is only one part of debugging, migration, synchronization, backfill, fixture setup, watermark verification, or performance investigation. Use it to resolve project database roles, verify the actual connected target, inspect schemas, run bounded queries and writes, initialize fixtures, preflight SQL, and evolve reusable profiles without exposing credentials. Do not use it for static SQL or ORM review that does not require a live database.
---

# AI DB Client

Use the `ai-db-client` MCP tools for interactive, bounded database work. Prefer a repeatable harness and official database CLI for long polling, bulk load, full reset, dump/restore, or multi-system acceptance tests.

## Check The Runtime Contract

Call `db_server_info` at the start of a database workflow when tool availability or plugin freshness is uncertain. Confirm the runtime exposes the features required by this skill, especially:

- `logical_roles`
- `verified_target_identity`
- `url_database_override`
- `profile_variant_suggestions`

If the skill documents a tool or feature that the running server does not expose, stop and ask the user to update or restart the plugin host. Do not compensate for a stale MCP process by reading raw credentials or silently switching to terminal access.

## Establish And Verify The Target

Treat target identity as a prerequisite, not an inference from connectivity.

1. Name the logical roles involved, such as `source`, `target`, `journal`, and `control`.
2. Call `db_resolve_context` with `projectPath` and `role`, or pass an explicit `profile`.
3. Inspect `resolutionSource`, matched route, capability, endpoint reference, environment-reference availability, and `requestedTarget`.
4. Reject an unexpected `single_profile_fallback`, unmatched route, unavailable environment reference, or capability mismatch.
5. Call `db_ping` for the exact context and require `target.verified=true`.
6. Compare `target.requested` with `target.actual`; only the actual database identity returned by the engine proves the target.

Every PostgreSQL/MySQL query and write verifies the connected database and schema before returning results. A mismatch fails closed. For URL-based profiles, a per-call database override rewrites the URL database path and then verifies the result. Non-URL DSNs cannot be safely rewritten and are rejected when an override is requested.

## Choose MCP Or A Harness

Use MCP tools for:

- schema and table inspection
- bounded ad hoc queries
- one focused write or DDL change
- small atomic fixture initialization
- query-plan and SQL-dialect preflight

Use an official CLI or checked-in/attempt-scoped harness for:

- repeated polling and convergence loops
- large fixture generation or imports
- full database reset and recreation
- dump, restore, and export
- stateful tests spanning databases, queues, caches, or services

Use an official CLI only when a safe credential mechanism is already configured. Do not scrape application config, print secrets, or construct a terminal fallback merely to bypass a missing or read-only profile.

## Read And Verify

- Use `db_list_tables` or `db_table_schema` before assuming table shape.
- Use `db_query` for one read-only statement and keep result limits bounded.
- Check the returned verified `target`, not only the top-level profile or requested database fields.
- Use least-privileged read profiles. Known server-file, advisory-lock, and privileged helpers are blocked, but arbitrary extension functions cannot be classified perfectly.
- Use `db_explain` on the verified target to preflight verifier SQL. Never request `EXPLAIN ANALYZE`.
- Use aggregate queries for bounded full-count verification; use a harness for polling or large exports.

## Write Safely

- `db_execute` accepts one write or DDL statement. Use parameters for values when supported.
- `db_seed` executes PostgreSQL/MySQL statements in one transaction when the adapter can guarantee atomicity.
- `dryRun: true` validates local policy only. It does not connect, verify target identity, validate dialect, predict rows, or exercise constraints.
- Immediately before execution, re-check profile, verified target, capability, reversibility, and affected-row boundary.
- `UPDATE` and `DELETE` require `WHERE`; `DROP` and `TRUNCATE` require explicit confirmation.
- Stored routines are rejected because their effects and transaction boundaries cannot be bounded reliably.
- `maxAffectedRows` is enforced before PostgreSQL/MySQL commits when the adapter reports affected rows.
- `prod_guarded` remains read-only through this plugin.
- After a successful write, re-query invariants and report the audit log path. The audit stores the verified actual target and SQL hash, not SQL text.

## Evolve Profiles Without Secrets

When the target is known but the selected profile has the wrong database, schema, or capability:

1. Call `db_suggest_profile_variant` with the existing profile, desired database/schema, capability, project path, and role.
2. Review the redacted suggestion. It may reuse `urlEnv` or `passwordEnv` names, never their values.
3. Explain the capability change and route addition.
4. Write local profile configuration only after explicit user confirmation.
5. Restart or refresh the MCP host, call `db_server_info`, then resolve and ping the new profile before use.

A `prod_guarded` profile cannot be cloned into a writable variant. For connection details that are not yet configured, use `db_suggest_profile` with redacted source text and the same confirmation rule.

## Stateful Tests

Before calling a reset or backfill successful, record:

- resolved roles and verified actual targets
- initial schema and counts
- checkpoints or watermarks
- expected batch or event shape
- final counts, gaps, lag, and residual processes

If a mutation attempt fails, preserve it as failed state. Reset declared targets and checkpoints before rerunning; never combine partial attempts into a pass.

## Default Interactive Flow

1. Check `db_server_info` when runtime freshness is uncertain.
2. Resolve the exact profile and role.
3. Ping and require verified actual target identity.
4. Inspect tables or schema.
5. Preflight relevant read SQL with `db_explain`.
6. Query current data.
7. If capability is insufficient, suggest a profile variant and obtain confirmation instead of bypassing the plugin.
8. Run policy-only dry run for the proposed write.
9. Execute the bounded write or atomic seed.
10. Re-query invariants and report actual target, affected rows, and audit path.
