# AI DB Client

AI DB Client 是一个本地优先的数据库插件，面向 Codex、Claude 等 AI Agent。它通过 MCP 提供带 profile、项目路由、安全写入保护和审计日志的数据库访问能力，目标是让 AI 能可靠地查询、初始化 mock 数据，并在必要时对开发库执行受控写入。

仓库不包含任何个人 profile、凭据或真实数据库地址。安装后由开发者自行配置本地 profile。

## 为什么需要它

AI 写代码时经常需要数据库上下文：查看 schema、确认记录、初始化 mock 数据、修复开发夹具数据。直接给终端权限虽然强大，但缺少结构化边界。AI DB Client 在 Agent 和数据库之间加了一层：

- 可复用本地 profile
- 项目到数据库的自动路由
- 对请求目标与实际连接目标进行强校验
- URL profile 数据库覆盖及失配失败关闭
- 读写能力等级
- 写入安全检查
- 审计日志
- 从高频对话内容中生成 profile 建议
- adapter 化数据库支持

安装这个 MCP 后，`db_check` 这类只读工具不再是必须的。`db_query`、`db_list_tables`、`db_table_schema` 已覆盖只读检查场景。如果你仍想保持只读行为，把 profile 的 `capability` 设置为 `read_only` 即可。

## 支持的数据库

当前骨架支持：

- PostgreSQL，基于 `pg`
- TimescaleDB，作为 PostgreSQL extension profile
- MySQL，基于 `mysql2`
- TDengine，基于官方 `taos` CLI

后续可以扩展 SQLite、DuckDB、ClickHouse、SQL Server、MongoDB、Redis/Valkey、InfluxDB 等。

## 安装

```bash
git clone https://github.com/zephyrcicd/ai-db-client.git
cd ai-db-client/plugins/ai-db-client
npm install
npm run build
```

发布版插件已包含 `dist/index.js`，普通安装不需要用户自行构建。

### Codex Plugin

Codex 使用 `plugins/ai-db-client` 下的插件包：

```text
plugins/ai-db-client/.codex-plugin/plugin.json
plugins/ai-db-client/.mcp.json
plugins/ai-db-client/skills/db-client/SKILL.md
```

通过 GitHub repository marketplace 安装：

```bash
codex plugin marketplace add zephyrcicd/ai-db-client
codex plugin add ai-db-client@ai-db-client
```

本地开发时，可以把 marketplace 命令指向仓库本地路径。

### Claude Code Plugin

Claude Code 使用仓库根目录作为插件 source：

```text
.claude-plugin/plugin.json
.mcp.json
skills/db-client/SKILL.md
```

通过 GitHub repository marketplace 安装：

```bash
claude plugin marketplace add zephyrcicd/ai-db-client
claude plugin install ai-db-client@ai-db-client
```

### 手动 MCP 配置

如果不通过 plugin 安装，可以在 MCP 客户端配置中加入：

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

修改后重启你的 MCP 客户端。

## 配置 Profile

创建本地配置目录：

```bash
mkdir -p ~/.config/ai-db-client
cp plugins/ai-db-client/config/profiles.example.yaml ~/.config/ai-db-client/profiles.yaml
cp plugins/ai-db-client/config/projects.example.yaml ~/.config/ai-db-client/projects.yaml
```

编辑复制后的文件。不要提交这些本地配置。

PostgreSQL 示例：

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

密码放到环境变量或本地 secret manager：

```bash
export APP_DEV_POSTGRES_PASSWORD='<set-in-your-shell>'
```

也可以把本地环境变量写入 `~/.config/ai-db-client/.env`。这个文件不属于插件仓库。

TimescaleDB 示例：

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

## 项目路由

把项目路径或仓库名映射到 profile：

```yaml
projects:
  - match: /path/to/your-app
    role: primary
    profile: app_dev
    database: app_dev
    schema: public
```

Agent 在该项目工作时，可以将项目路径和逻辑角色一起传给 `db_resolve_context`。`source`、`target`、`journal`、`control` 等角色允许一个仓库路由到多个数据库引擎。显式传入的项目路径如果没有匹配 route，会直接报错，不再静默回退到唯一 profile。

## 能力等级

| Capability | 含义 |
| --- | --- |
| `read_only` | 只允许查看 schema 和只读查询。 |
| `dev_write` | 允许在开发/测试库执行有边界的写入。 |
| `dev_ddl` | 允许开发/测试库写入和 DDL。 |
| `admin_tools` | 允许 dump/restore 等管理任务。 |
| `prod_guarded` | 生产 profile，默认只读。 |

## MCP Tools

初始工具：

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

`db_server_info` 返回当前运行版本和 feature contract，用于识别插件升级后尚未重启的旧 MCP 进程。`db_list_profiles` 会返回 endpoint、凭据环境变量名及其是否已配置，但绝不返回变量值。

`db_query` 只接受一条只读 SQL，PostgreSQL/MySQL 查询会运行在只读事务中。执行用户 SQL 前，adapter 会将请求的 database/schema 与数据库引擎返回的实际身份进行比较，并在结果中返回已验证的 `target`；不一致时直接失败。URL profile 支持按调用覆盖 database，插件会改写 URL 中的数据库路径；无法安全改写的非 URL DSN 会失败关闭。

插件会阻止已知的服务端文件、advisory lock 和高权限 helper 函数；只读 profile 仍应使用最小权限数据库用户，因为插件无法可靠识别任意扩展 UDF 的副作用。`db_explain` 禁止 `EXPLAIN ANALYZE`，可在测试状态发生变化前用真实目标引擎预检 verifier SQL。`db_execute` 只接受一条写入或 DDL，并执行能力与安全检查。stored routine 的内部影响行数和事务边界无法可靠限制，因此会被拒绝。

`dryRun: true` 仅执行本地策略校验，不连接数据库，也不验证 SQL 方言或语法。`db_seed` 将 PostgreSQL/MySQL DML 作为一个事务执行，在提交前检查累计 `maxAffectedRows`；无法保证原子批处理的 adapter 会拒绝多语句 seed。MySQL DDL 会自动提交，因此不能混入原子 seed 批次。

## 自动进化：Profile 建议

插件可以随着使用变得更顺手，但不会静默保存敏感信息。

当对话里反复出现数据库连接信息时，Agent 应该：

1. 总结重复出现的连接信息
2. 调用 `db_suggest_profile`
3. 展示脱敏后的 profile 建议
4. 询问是否加入用户本地配置

profile 文件不应包含明文密码。请使用环境变量、Keychain、`.pgpass`、`.my.cnf` 或其他本地 secret store。

如果现有 profile 的 endpoint 正确，但 database、schema 或 capability 不合适，使用 `db_suggest_profile_variant`。它只复用 `urlEnv`、`passwordEnv` 等安全引用，拒绝把 `prod_guarded` 转成可写 profile，并返回脱敏的 profile/route 建议。该工具不会直接修改本地配置；仍需用户明确确认并在配置后重启 MCP。

## 安全模型

- 默认没有任何 profile。
- 不包含个人凭据。
- 密码只通过环境变量名等方式引用。
- 写入能力必须显式配置。
- 显式项目路径必须匹配 route 或显式 profile，解析结果会返回来源与逻辑角色。
- PostgreSQL/MySQL 在执行用户 SQL 前校验数据库引擎返回的实际目标，不能把请求参数回显当作连接证明。
- 已配置的 `urlEnv`、`passwordEnv` 必须真实存在，缺失时不再静默退回其他 endpoint 或凭据来源。
- 阻止多语句、带写入的只读 CTE、事务控制包装和 `EXPLAIN ANALYZE`。
- 阻止没有 `WHERE` 的 `UPDATE` 和 `DELETE`。
- `DROP`、`TRUNCATE` 等危险 SQL 需要显式确认。
- PostgreSQL/MySQL 会在事务提交前检查 `maxAffectedRows`。
- `prod_guarded` 在本插件中始终只读。
- 所有写入都会记录真实 resolved target、operation 和 SQL hash，不持久化 SQL 文本或数据库错误正文。
- 成功写入会同时审计经过验证的实际目标。

默认审计日志：

```text
~/.local/state/ai-db-client/audit.log
```

## 开发

```bash
npm install
npm test
npm run build
npm run check
```

本地运行：

```bash
AI_DB_CLIENT_CONFIG_DIR=./local/config \
AI_DB_CLIENT_STATE_DIR=./local/state \
npm run dev
```

## 仓库内容

```text
.agents/plugins/marketplace.json       Codex marketplace manifest
.claude-plugin/marketplace.json        Claude Code marketplace manifest
.claude-plugin/plugin.json             Claude Code plugin manifest
.mcp.json                              Claude Code MCP server entry
skills/db-client/SKILL.md              Claude-facing agent workflow instructions
LICENSE                                Repository license
README.md                              English documentation
plugins/ai-db-client/.codex-plugin/    Codex plugin manifest
plugins/ai-db-client/.mcp.json         MCP server entry
plugins/ai-db-client/skills/           Codex-facing agent workflow instructions
plugins/ai-db-client/src/              MCP server implementation
plugins/ai-db-client/dist/             Bundled MCP server used by installs
plugins/ai-db-client/config/           Public schemas and example config
```

## 许可证

MIT
