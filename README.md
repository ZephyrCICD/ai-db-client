# AI DB Client

AI DB Client is a local-first database plugin for AI agents. It gives Codex and Claude a profile-aware MCP server for querying and safely mutating PostgreSQL, TimescaleDB, MySQL, TDengine, and future database backends.

The plugin does not ship with personal profiles, credentials, or database endpoints. Developers configure their own local profiles after installation.

## Why This Exists

AI agents often need database context while coding: inspect schemas, verify records, initialize mock data, or update development fixtures. Raw terminal access is powerful but easy to misuse. AI DB Client adds a structured layer between the agent and the database:

- reusable local profiles
- project-to-database routing
- verified requested-versus-actual target identity
- URL-profile database overrides that fail closed on mismatch
- read/write capability levels
- safer write guards
- audit logs
- profile suggestions from repeated conversation context
- adapter-based database support

`db_check`-style read-only tools become unnecessary once this MCP is installed, because `db_query`, `db_list_tables`, and `db_table_schema` cover the same read-only use cases. If you already use `db_check`, treat AI DB Client as its replacement and keep read-only behavior by setting profiles to `read_only`.

## Supported Backends

Current scaffold:

- PostgreSQL via `pg`
- TimescaleDB as a PostgreSQL extension profile
- MySQL via `mysql2`
- TDengine via the official `taos` CLI

Planned adapter targets include SQLite, DuckDB, ClickHouse, SQL Server, MongoDB, Redis/Valkey, and InfluxDB.

## Install

Clone the repository and install dependencies:

```bash
git clone https://github.com/zephyrcicd/ai-db-client.git
cd ai-db-client/plugins/ai-db-client
npm install
npm run build
```

The published plugin includes `dist/index.js`, so normal plugin installation does not require users to build from source.

### Codex Plugin

Codex uses the plugin package under `plugins/ai-db-client`:

```text
plugins/ai-db-client/.codex-plugin/plugin.json
plugins/ai-db-client/.mcp.json
plugins/ai-db-client/skills/db-client/SKILL.md
```

Install the GitHub repository as a marketplace, then install the plugin:

```bash
codex plugin marketplace add zephyrcicd/ai-db-client
codex plugin add ai-db-client@ai-db-client
```

For local development, point the marketplace command at the repository path instead of GitHub.

### Claude Code Plugin

Claude Code uses the repository root as the plugin source:

```text
.claude-plugin/plugin.json
.mcp.json
skills/db-client/SKILL.md
```

Install the GitHub repository as a marketplace, then install the plugin:

```bash
claude plugin marketplace add zephyrcicd/ai-db-client
claude plugin install ai-db-client@ai-db-client
```

### Manual MCP Setup

If you are not using plugin installation, add an MCP server entry that points to the built server:

```json
{
  "mcpServers": {
    "ai-db-client": {
      "command": "node",
      "args": ["/absolute/path/to/ai-db-client/plugins/ai-db-client/dist/index.js"],
      "env": {
        "AI_DB_CLIENT_CONFIG_DIR": "~/.config/ai-db-client",
        "AI_DB_CLIENT_STATE_DIR": "~/.local/state/ai-db-client"
      }
    }
  }
}
```

Restart your MCP client after changing the config.

## Configure Profiles

Create a local config directory:

```bash
mkdir -p ~/.config/ai-db-client
cp plugins/ai-db-client/config/profiles.example.yaml ~/.config/ai-db-client/profiles.yaml
cp plugins/ai-db-client/config/projects.example.yaml ~/.config/ai-db-client/projects.yaml
```

Edit the copied files for your own environment. Do not commit them.

Example PostgreSQL profile:

```yaml
profiles:
  app_dev:
    type: postgres
    host: 127.0.0.1
    port: 5432
    database: app_dev
    schema: public
    user: app
    passwordEnv: APP_DEV_POSTGRES_PASSWORD
    capability: dev_write
    defaultLimit: 100
    maxRows: 5000
    maxAffectedRows: 1000
```

Set the password in your shell or secret manager:

```bash
export APP_DEV_POSTGRES_PASSWORD='<set-in-your-shell>'
```

You may also place local environment variables in `~/.config/ai-db-client/.env`.
This file is never part of the plugin repository.

Example TimescaleDB profile:

```yaml
profiles:
  metrics_dev:
    type: postgres
    extensions:
      - timescaledb
    host: 127.0.0.1
    port: 5432
    database: metrics_dev
    schema: public
    user: app
    passwordEnv: METRICS_DEV_POSTGRES_PASSWORD
    capability: dev_write
```

## Project Routing

Map project paths or repository names to profiles:

```yaml
projects:
  - match: /path/to/your-app
    role: primary
    profile: app_dev
    database: app_dev
    schema: public
```

When an agent works inside that project, it can call `db_resolve_context` with the project path and logical role. Roles such as `source`, `target`, `journal`, and `control` let one repository route to several database engines. An explicit project path that matches no route is rejected instead of silently falling back to the only configured profile.

## Capabilities

Profiles use capability levels:

| Capability | Meaning |
| --- | --- |
| `read_only` | Inspect schemas and run read-only SQL only. |
| `dev_write` | Allow bounded writes in development/test databases. |
| `dev_ddl` | Allow development/test writes and DDL. |
| `admin_tools` | Allow administrative tasks such as dump/restore. |
| `prod_guarded` | Production profile. Read-only by default. |

## MCP Tools

Initial tools:

- `db_server_info`
- `db_list_profiles`
- `db_resolve_context`
- `db_ping`
- `db_query`
- `db_execute`
- `db_seed`
- `db_list_tables`
- `db_table_schema`
- `db_explain`
- `db_suggest_profile`
- `db_suggest_profile_variant`

`db_server_info` exposes the running version and feature contract so an agent can detect a stale plugin process after an upgrade. `db_list_profiles` reports endpoint and credential environment-variable names plus availability booleans, never values.

`db_query` accepts exactly one read-only statement and runs PostgreSQL/MySQL queries in a read-only transaction. Before returning, PostgreSQL and MySQL adapters compare the requested database/schema with engine-reported identity and include a verified `target` object. A mismatch fails before user SQL runs. URL-based profiles support per-call database overrides by rewriting the URL database path; non-URL DSNs fail closed when an override cannot be applied safely.

Known server-file, advisory-lock, and privileged helper functions are blocked; read profiles should still use least-privileged database users because arbitrary installed UDFs cannot be classified reliably. `db_explain` rejects `EXPLAIN ANALYZE` and can preflight verifier SQL against the real engine before mutable test state exists. `db_execute` handles one write or DDL statement after capability and safety checks. Stored routines are rejected because their internal row count and transaction boundaries cannot be bounded.

`dryRun: true` is deliberately a local policy check only; it does not connect to the engine or validate SQL syntax. `db_seed` runs PostgreSQL/MySQL DML statements as one transaction, enforces the cumulative `maxAffectedRows` limit before commit, and rejects multi-statement batches when the adapter cannot guarantee atomicity. MySQL DDL cannot be mixed into an atomic seed batch because it auto-commits.

## Profile Suggestions

The plugin is designed to improve with usage, but not by silently saving secrets.

When a conversation repeatedly includes connection details, the agent should:

1. summarize the repeated details
2. call `db_suggest_profile`
3. show the redacted suggestion
4. ask whether to add it to the user's local config

The plugin never needs raw passwords in profile files. Use environment variable references, Keychain-backed workflows, `.pgpass`, `.my.cnf`, or other local secret stores.

When an existing profile already has the correct endpoint but the wrong database, schema, or capability, use `db_suggest_profile_variant`. It reuses only safe references such as `urlEnv` and `passwordEnv`, refuses to turn `prod_guarded` into a write profile, and returns a redacted profile/route suggestion. It never edits local configuration; explicit user confirmation and an MCP restart remain required.

## Security Model

- No default profiles.
- No bundled personal credentials.
- Passwords should be referenced by environment variable names.
- Write profiles must be explicitly configured.
- Explicit project paths must match a configured route or profile; route resolution reports its source and logical role.
- PostgreSQL/MySQL operations verify actual engine identity before running user SQL; requested target labels alone are never treated as proof.
- Configured `urlEnv` and `passwordEnv` references must exist; missing references never silently fall back to another endpoint or credential source.
- Multiple statements, data-modifying read CTEs, transaction-control wrappers, and `EXPLAIN ANALYZE` are blocked.
- `UPDATE` and `DELETE` without `WHERE` are blocked.
- dangerous SQL such as `DROP` and `TRUNCATE` requires explicit confirmation.
- `maxAffectedRows` is checked before PostgreSQL/MySQL transactions commit.
- `prod_guarded` profiles are always read-only through this plugin.
- All writes are logged with the resolved target, operation, and SQL hash. SQL text and database error text are not persisted.
- Successful writes audit the verified actual target as well as the requested route.

Default audit log:

```text
~/.local/state/ai-db-client/audit.log
```

## Development

```bash
npm install
npm test
npm run build
npm run check
```

Run locally:

```bash
AI_DB_CLIENT_CONFIG_DIR=./local/config \
AI_DB_CLIENT_STATE_DIR=./local/state \
npm run dev
```

## Repository Contents

```text
.agents/plugins/marketplace.json       Codex marketplace manifest
.claude-plugin/marketplace.json        Claude Code marketplace manifest
.claude-plugin/plugin.json             Claude Code plugin manifest
.mcp.json                              Claude Code MCP server entry
skills/db-client/SKILL.md              Claude-facing agent workflow instructions
LICENSE                                Repository license
README.zh-CN.md                        Chinese documentation
plugins/ai-db-client/.codex-plugin/    Codex plugin manifest
plugins/ai-db-client/.mcp.json         MCP server entry
plugins/ai-db-client/skills/           Codex-facing agent workflow instructions
plugins/ai-db-client/src/              MCP server implementation
plugins/ai-db-client/dist/             Bundled MCP server used by installs
plugins/ai-db-client/config/           Public schemas and example config
```

## License

MIT
