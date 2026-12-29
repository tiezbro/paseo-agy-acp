# paseo-agy-acp

[![License](https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square)](./LICENSE)
[![Version](https://img.shields.io/github/v/release/tiezbro/paseo-agy-acp?label=version&style=flat-square)](https://github.com/tiezbro/paseo-agy-acp/releases/latest)
[![npm](https://img.shields.io/npm/v/paseo-agy-acp?style=flat-square)](https://www.npmjs.com/package/paseo-agy-acp)
[![Node](https://img.shields.io/badge/node-%3E%3D22-brightgreen?style=flat-square)](./package.json)
[![ACP](https://img.shields.io/badge/ACP-NDJSON%20v1-8A2BE2?style=flat-square)](https://agentclientprotocol.com)
[![Paseo: Multi-account](https://img.shields.io/badge/Paseo-Multi--account-2ea44f?style=flat-square)](#provider-instance-setup)

[English](./README.md) | [中文](./README.zh-CN.md) | [Changelog](./CHANGELOG.md)

`paseo-agy-acp` 将 Google 官方 Antigravity ACP 内核（`antigravity-cli`）接入 Paseo 与 MAACS（`v2.15.0+`），提供**强制四重多账号防关联隔离**、**`--doctor` 一键完整性与安全审计**、**MAACS/Paseo 双读与严格技能隔断**，且**无需改动 Paseo 本体**。[最新版本（`3.2.0`）](https://github.com/tiezbro/paseo-agy-acp/releases/tag/v3.2.0)全 6 平台锁定 [ACP Registry 官方 `antigravity-acp` `1.6.2`](https://github.com/tiezbro/paseo-agy-acp/blob/v3.2.0/ACP%20Connector/official-kernel/ensure-managed-kernel.ts#L9) SHA-256 校验单文件 Go 二进制——无 Python 运行时、无 `.par` 热补丁、零运行时 npm 依赖。

<!-- readme:positioning -->
<a name="产品定位"></a>

## 定位与职责

在 Paseo 中选择 **Antigravity Pro** 即可启动 `paseo-agy-acp`，它与 Paseo 内置的 **Antigravity**（`antigravity`）互不冲突。内置 Provider 调用宿主机 `PATH` 上的 `agy` CLI；`paseo-agy-acp` 始终按 SHA-256 校验下载并运行独立托管的锁定版本 `1.6.2`（`~/.local/opt/antigravity-cli-1.6.2/`），并强制执行按账号隔离。

Google 官方 `1.6.2` 内核负责认证、模型目录、服务端默认思考档位、工具、沙箱、重试、`usage_update` 上下文统计、会话内 `/usage` 及会话历史。适配器负责强制四重多账号防关联隔离、开箱默认开启无人值守 `--dangerously-skip-permissions`（支持按账号关闭），传递工作目录、原生系统背景说明、急加载本地技能与 MCP 桥接，并零改写透传回复、`session/fork` 与错误。本项目由社区维护，Google 官方二进制按需单独下载。

### 核心亮点：强制四重多账号防关联隔离 + `--doctor` 一键审计

在同一台主机上多开多个 Antigravity 订阅账号（如 Pro + Max）时，如果进程共用 `~/.gemini`、系统桌面 Keyring、`installation_id` 或出口 IP，极易发生凭据覆盖、串号或关联风险。自 `3.0.0` 起，每次 ACP 运行与 `--login` 都**强制启用四重不可绕过的隔离机制**：

| 隔离层级 | 强制执行机制 | 防范的风险 |
| --- | --- | --- |
| **1. 目录与遥测隔离** | 始终将 `GEMINI_HOME` 映射为 `--gemini-dir <abs>` + 经校验的相对单段 `--app-data-dir`（默认 `antigravity-cli`），并默认附加 `--disable-telemetry`。 | 杜绝多账号共享 `~/.gemini`、会话数据库、缓存或遥测关联。 |
| **2. 独立设备指纹与权限收紧** | 在 POSIX 上以 `0700` 权限初始化 `<GEMINI_HOME>` 与 `<GEMINI_HOME>/<appDataDir>`，绝不复制宿主机状态；启动时自动将已有 `mcp_config.json` 收紧为 `0600`。 | 确保每个账号独立生成各自的 `installation_id` / `installation_uuid`，保护 MCP 敏感配置。 |
| **3. 桌面 Keyring 隔离** | 在内核与 `--login` 子进程中彻底剥离 Linux 桌面 Keyring 环境变量（`DBUS_SESSION_BUS_ADDRESS`、`GNOME_KEYRING_CONTROL`、`GNOME_KEYRING_PID`、`KWALLET_FOLDER`）。 | 强制 OAuth 凭据严格落在 `<GEMINI_HOME>/<appDataDir>/antigravity-oauth-token`（`0600`），避免写入共享 SecretService / KWallet 导致多账号串号。 |
| **4. 独立出口代理** | 按 Provider 配置 `PASEO_AGY_ACP_PROXY_URL`，为内核与 `--login` 注入 `HTTP_PROXY` / `HTTPS_PROXY` 并保留 `localhost,127.0.0.1,::1` 直连本地 MCP，可用 `--check-egress` 核验出口 IP。 | 隔离各账号的外部网络出口，同时保证本机回环 MCP 通信不中断。 |

```mermaid
flowchart TB
  Paseo["Paseo Daemon"]

  subgraph HostShared["宿主机共享状态（完全不触碰）"]
    HostGemini["宿主机 ~/.gemini"]
    HostKeyring["Linux SecretService / KWallet"]
  end

  subgraph AccountA["实例 1：Antigravity Pro"]
    A1["L1 目录与遥测：--gemini-dir Pro, --app-data-dir, --disable-telemetry"]
    A2["L2 指纹与权限：0700 目录, 独立 installation_id, 0600 mcp_config.json"]
    A3["L3 Keyring 剥离：清除 DBUS/GNOME/KWALLET -> oauth-token 0600"]
    A4["L4 独立出口：代理 A + NO_PROXY 回环直连"]
    A1 --> A2 --> A3 --> A4
  end

  subgraph AccountB["实例 2：Antigravity Max"]
    B1["L1 目录与遥测：--gemini-dir Max, --app-data-dir, --disable-telemetry"]
    B2["L2 指纹与权限：0700 目录, 独立 installation_id, 0600 mcp_config.json"]
    B3["L3 Keyring 剥离：清除 DBUS/GNOME/KWALLET -> oauth-token 0600"]
    B4["L4 独立出口：代理 B + NO_PROXY 回环直连"]
    B1 --> B2 --> B3 --> B4
  end

  Doctor["paseo-agy-acp --doctor（SHA-256 + 四重隔离审计）"]
  Google["Google Antigravity 服务"]

  Paseo --> A1
  Paseo --> B1
  A4 --> Google
  B4 --> Google
  A3 -. "彻底隔离" .- HostKeyring
  B3 -. "彻底隔离" .- HostKeyring
  A1 -. "彻底隔离" .- HostGemini
  B1 -. "彻底隔离" .- HostGemini
  Doctor -. "按 GEMINI_HOME 逐账号审计" .-> AccountA
  Doctor -. "按 GEMINI_HOME 逐账号审计" .-> AccountB
```

随时运行 `GEMINI_HOME=<provider-dir> paseo-agy-acp --doctor` 即可完成**一键完整性与隔离审计**：核验托管 `1.6.2` 二进制 SHA-256 收据（`checksumVerified: true`）、确认四重隔离生效（`isolation.isolated: true`、`keyringIsolated: true`、`disableTelemetry: true`）、检查 `installation_id` 是否已生成，并审计非空 `config/mcp_config.json` 的 `0600` 权限（`mcpConfigPermissionsOk: true`）。

![Paseo 列表中 Antigravity Pro 与 Antigravity Max 分别注册为独立 Provider](./docs/images/paseo-antigravity-pro-max.png)

会话始终绑定启动时选定的账号，模型请求无需经过反向代理。各账号能力与额度限制仍由 Google 决定。配置方法见[双实例示例](#provider-instance-setup)。

<!-- readme:value -->
## v3.1.0 新增可用功能总览

`paseo-agy-acp` `3.1.0` 将锁定的官方单文件 Go 内核从 `1.5.29` 升级到 ACP Registry 最新 **`1.6.2`**（`antigravity acp --process-per-session`），继续保持零 `.par` 补丁与零协议改写，并支持旧托管 `1.5.29` 路径无缝自动升级：

- **全 6 平台锁定单文件 Go 内核（`1.6.2`）：** 支持 Linux（`x64`、`arm64`）、macOS（`x64`、`arm64`）、Windows（`x64`、`arm64`）托管安装至 `~/.local/opt/antigravity-cli-1.6.2/`，数秒完成准备，不受宿主机 `agy` 漂移影响，并包含 `1.6.1` 容器 PID 1 下 worker 提前退出的修复。
- **原生会话内 `/usage` 命令与 `usage_update` 透传：** `1.6.2` 通过 `available_commands_update` 原生提供 `/usage`（不消耗模型调用即可查看实时上下文用量、含 resume/fork 历史的累计 Token 及刷新后的账号额度），同时零改写透传 `usage_update` 通知至 Paseo 0.18.1+。
- **强制四重隔离、内核凭据硬保护与 `--doctor` 审计：** 目录/遥测隔离、`0700` 独立 `installation_id`、剥离 Linux 桌面 Keyring、独立代理出口、`1.6.0+` 内核无条件阻断 agent 工具/沙盒读取 OAuth 凭据文件、SHA-256 二进制收据核验及 `mcp_config.json` `0600` 强制权限。
- **64 MiB 多模态容量与媒体校验增强：** 个人 Google 账号的 Gemini 请求单次编码媒体上限由 `24 MiB` 提升至 **`64 MiB`**，前置拒绝零时长空 MP4/MOV、恢复 PDF 校验并将不可读旧媒体安全降级为文本描述。
- **更稳健的 `1.6.2` 会话、权限与默认推理强度：** 遵循 `settings.json` 中的 `allow`/`deny`/`ask`（`ask` 始终优先于 `allow`）、Auto 模式规则命中免审查与限流重试、切换非默认模型家族按服务端默认推理强度生效、个人 Gemini 子代理支持选用已启用任意 Gemini 模型、修复 `session/load`/`resume` 切换 `cwd` 与 `session/list` `cwd` 过滤，以及流无错关闭/认证重绑挂起问题。
- **长会话技能压缩提醒与精简 `read_file` 输出：** 上下文压缩时自动列出已读技能并提醒重读，内置技能不再占用 20,000 Token 用户定制预算，`read_file` 默认去除 `<line>:` 行号前缀减少 Token 开销。
- **开箱默认开启 `dangerouslySkipPermissions: true`：** 安装即自动附带 `--dangerously-skip-permissions` 并为执行模式呈现清晰 Turbo 标签与 `"paseo.dev/unattended": true`（同时保持 `plan` 为非无人值守）；如需为某账号开启人工确认，在 `<GEMINI_HOME>/paseo-agy-acp.json` 中设置 `{ "dangerouslySkipPermissions": false }` 即可。
- **原生 `session/fork`、系统提示词追加与急加载技能/MCP：** 完整支持会话分叉（继承父 `cwd` 与独立 `paseo_skills` 令牌）、默认 `_meta.antigravity.systemPrompt.append`、`antigravity/alwaysLoad: true` 急加载技能、HTTP/SSE MCP 桥接、声明式按账号 JSON 配置、无头 `--login` 与 POSIX 进程组清理。

### 能力对比

#### 能力表基线

- **Paseo 内置 Antigravity：** [Paseo `0.18.1`](https://github.com/getpaseo/paseo/releases/tag/v0.18.1) + 宿主机 `agy` CLI（`agy acp`）。
- **Antigravity Pro（`3.1.0`）：** Paseo `0.18.1` + [`paseo-agy-acp` `3.1.0`](https://github.com/tiezbro/paseo-agy-acp/releases/tag/v3.1.0) + 锁定的官方 ACP Registry 内核 `antigravity-cli` `1.6.2`（`antigravity acp --process-per-session`）。

下表列出 `3.1.0` 的**全部能力项**（包含自 `1.5.29` 升级至官方 `1.6.2` 内核带来的新能力），并把 **Paseo 内置 Antigravity 没有、Antigravity Pro 独有**的能力单独逐项列出：

| 类别 | 能力项 | Paseo 内置 Antigravity | Antigravity Pro（`paseo-agy-acp 3.1.0` / 内核 `1.6.2`） |
| --- | --- | --- | --- |
| **内核与生命周期** | 全 6 平台锁定托管 Go 单文件内核（`1.6.2`） | 调用宿主机 `PATH` 中的 `agy`，版本随宿主机更新漂移。 | 全 6 平台（Linux/macOS/Windows x64 & arm64）按 SHA-256 下载校验并运行锁定版 `1.6.2`（`~/.local/opt/antigravity-cli-1.6.2/`），自动升级旧 `1.5.29` / v2 托管路径，并包含 `1.6.1` 容器 PID 1 worker 退出修复。 |
| **内核与生命周期** | 预热安装与单飞锁（`--prepare-kernel`） | 内置无（依赖宿主机包管理器）。 | **Pro 独有：** 一键 `--prepare-kernel`，具备原子单飞锁、`install-receipt.json` 收据记录与默认 `0600` 配置文件自动初始化。 |
| **内核与生命周期** | 完整性与隔离健康自检（`--doctor`） | 内置无。 | **Pro 独有：** 一键输出 JSON 审计报告，核验 SHA-256 收据、配置摘要、四重隔离、`installation_id`、`0600` OAuth 凭据与 `mcp_config.json` 及旧版 v2 凭据提示。 |
| **内核与生命周期** | Provider 注册方式 | Paseo 核心内置。 | 标准 `~/.paseo/config.json` ACP 注册（`extends: "acp"`），零改动 Paseo 本体。 |
| **多账号隔离** | L1：强制按账号目录与遥测隔离 | 默认共用宿主机 `~/.gemini`。 | **Pro 独有：** 始终强制传入 `--gemini-dir <abs>`、校验后的单段 `--app-data-dir`，并默认附加 `--disable-telemetry`（配合 `1.6.0+` 非消费级账号遥测抑制）。 |
| **多账号隔离** | L2：独立设备指纹与 `0700`/`0600` 权限收紧 | 内置无（同机账号共用设备指纹）。 | **Pro 独有：** 不复制宿主机状态、以 `0700` 初始化独立目录让每账号生成独立 `installation_id`；启动自动将 `mcp_config.json` 收紧至 `0600`。 |
| **多账号隔离** | L3：桌面 Keyring 隔离与内核凭据硬保护 | 内置无（写入共享 SecretService / KWallet）。 | **Pro 独有 + `1.6.0+` 内核：** 剥离 Linux SecretService / KWallet 环境变量使 OAuth 凭据严格落在 `<GEMINI_HOME>/<appDataDir>/antigravity-oauth-token`（`0600`）；`1.6.0+` 内核同时无条件阻断 agent 文件工具与命令沙盒读取受管 OAuth 凭据。 |
| **多账号隔离** | L4：按 Provider 独立代理与出口 IP 核验（`--check-egress`） | 内置无（仅继承全局宿主机环境）。 | **Pro 独有：** `PASEO_AGY_ACP_PROXY_URL` 为内核与 `--login` 注入代理并保留 `localhost,127.0.0.1,::1` 直连本地 MCP，支持 `--check-egress` 核验出口 IP。 |
| **多账号隔离** | 无头主机友好隔离登录（`--login`） | 复用宿主机 CLI 登录态。 | 在四重隔离与独立代理内运行原生 `antigravity acp --login`（授权码粘贴流程），远程主机无需转发 localhost 端口；`1.6.1+` 抵御临时 keyring/刷新冲突误登出与 ADC 过期问题。 |
| **权限与配置** | 开箱默认无人值守权限（`dangerouslySkipPermissions`） | 需 Paseo Full access 或手动传参。 | **Pro 独有默认：** 安装即默认开启 `true`（`--dangerously-skip-permissions` + Turbo 标签 + `"paseo.dev/unattended": true`，同时保持 `plan` 非无人值守），可按账号设为 `false` 关闭。 |
| **权限与配置** | 原生 `1.6.2` 四模式、权限规则与 Auto 安全审查 | CLI 原生模式（`default`、`accept-edits`、`plan`、`auto`）。 | 原生 `default`、`accept-edits`、`plan`、`auto`（保留 `_meta.autoReview`）及旧 `auto_edit` / `yolo` 别名兼容；遵循 `settings.json` 的 `allow`/`deny`/`ask`（`ask` 优先于 `allow`），Auto 模式规则命中免 LLM 审查与限流重试，准确展示 `PreToolUse` 改写后的工具调用。 |
| **权限与配置** | 按 Provider 声明式配置文件（`paseo-agy-acp.json`） | 内置无（仅靠命令参数或环境变量）。 | **Pro 独有：** 自动初始化并严格校验 `<GEMINI_HOME>/paseo-agy-acp.json`（或 `PASEO_AGY_ACP_CONFIG`），未知字段或退役键快速失败报错。 |
| **权限与配置** | 按账号沙箱、附加工作区与自定义 Agent（`sandbox` / `addDirs` / `agent`） | 需手动配置 CLI 参数。 | 在 `paseo-agy-acp.json` 中按账号声明式配置（`--sandbox`、重复 `--add-dir`、`--agent`），并支持 `1.5.32+` MDM `admin_settings.json` 治理与 `useG1Credits`。 |
| **模型与会话** | 原生分组模型目录、默认思考档位与子代理模型 | 直接使用宿主机 `agy` 公布的目录。 | 零垫片透传 `1.6.2` 原生分组 `configOptions`，切换非默认模型家族按服务端默认推理强度生效（`1.5.31+`），并支持个人 Gemini 子代理选用模型选择器中任意已启用模型（`1.6.2`）。 |
| **模型与会话** | 会话生命周期（`new` / `load` / `resume` / `list` / `close`） | `session/new`、`session/load`、`session/list`。 | 完整转发 `session/new`、`session/load`、`session/resume`、`session/list` 与 `session/close`（自动回收技能令牌），含 `1.6.1` `load`/`resume` 切换 `cwd` 修复及 `1.5.32` `session/list` `cwd` 过滤。 |
| **模型与会话** | 原生 `session/fork` 会话分叉 | 依赖宿主机 `agy` 与 Paseo 转发。 | 完整支持 `session/fork`，自动继承父会话 `cwd` 并为分叉会话签发独立 `paseo_skills` 令牌。 |
| **模型与会话** | 多模态输入块（`image` / `audio` / `embeddedContext`） | 透传宿主机 `agy` 能力。 | 原生 `1.6.2` 多模态能力与消息块透传，个人 Gemini 账号单次编码媒体上限提升至 **64 MiB**（原 24 MiB），支持 PDF 校验、空 MP4/MOV 前置拦截与旧媒体降级。 |
| **模型与会话** | 原生上下文、Token 用量（`usage_update`）与会话内 `/usage` | Paseo 0.18.1 SDK 消费原生 `usage_update`；宿主机 `agy 1.5.31+` 支持 `/usage`。 | 零改写透传 `1.6.2` 原生 `usage_update` 至 Paseo 0.18.1+，**并原生支持会话内 `/usage` 斜杠命令**（实时上下文占用、含 resume/fork 历史的累计 Token 与刷新后的账号额度，不消耗模型调用），同时支持 `AGY_CLI_AUTO_COMPACT_OVERRIDE`。 |
| **指令、技能与 MCP** | 原生背景系统提示词追加（`systemPrompt.append`） | CLI 声明支持时启用。 | 默认启用 `_meta.antigravity.systemPrompt.append`，支持自动回退与显式关闭（`PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT=0` 或 `nativeSystemContext: false`）。 |
| **指令、技能与 MCP** | 多根目录本地技能发现、压缩提醒与斜杠命令合并 | 仅显示 CLI 自身公布的命令与技能。 | **Pro 独有 + `1.6.2` 内核：** 扫描工作区及 Paseo、Agents、Codex、Claude、Gemini 全局目录（工作区优先、支持 `user-invocable: false`）并合并到斜杠菜单（保留原生 `/usage`）；`1.6.2` 上下文压缩时自动提醒重读已读技能且内置技能不占 20k 用户预算。 |
| **指令、技能与 MCP** | 会话级只读急加载 `paseo_skills` MCP | 内置无。 | **Pro 独有：** 按会话启动本机回环只读 MCP（`list_skills`、`read_skill`，单文件上限 1 MiB，仅限已发现技能目录），标注 `antigravity/alwaysLoad: true`。 |
| **指令、技能与 MCP** | MCP 工具急加载（`eagerMcpServers` / `forceAllToolsEager`）与 Agent Plugins 1.1 Hooks | 内置无（`eagerMcpServers` 由适配器管理）。 | **Pro 独有 + `1.6.1` 内核：** 自动将 `paseo_skills` 与自定义 `eagerMcpServers` 及可选 `forceAllToolsEager` 注入 `_meta.antigravity`；`1.6.1+` 内核支持 Agent Plugins 1.1 可移植 `hooks.json`、MCP OAuth 重定向/超时加固及容错读取带注释/BOM 的 `mcp_config.json`。 |
| **指令、技能与 MCP** | HTTP / SSE MCP 服务桥接与协议规范化 | 依赖宿主机 `agy` 自身处理。 | **Pro 独有：** 自动改写并桥接 HTTP / SSE MCP 服务定义以兼容 `1.6.2`（配合 `1.5.30+` 官方本地 MCP 插件内置 Python 回退）。 |
| **可靠性与可观测性** | 未完成与空白结束保护 + 流/认证挂起修复 | 普通 ACP 轮次结束。 | **Pro 独有 + `1.6.2` 内核：** 将 `max_tokens`、`max_turn_requests`、`refusal` 与空白结束转为明确 ACP 错误；`1.5.31` / `1.6.2` 修复流无错关闭、认证重绑与 `session/close` 挂起，`1.6.1` `read_file` 默认去行号省 Token。 |
| **可靠性与可观测性** | 取消超时与独立 POSIX 进程组清理 | 普通子进程生命周期。 | **Pro 独有：** 支持 `AGY_ACP_CANCEL_TIMEOUT_MS`（默认 30 秒），退出时清理整个 POSIX 进程组，杜绝 `--process-per-session` worker 泄漏。 |
| **可靠性与可观测性** | 脱敏阶段耗时诊断（`AGY_ACP_DIAGNOSTICS=1`） | 内置无。 | **Pro 独有：** 向 stderr 输出各阶段延迟（不含提示词正文与任何凭据）。 |
| **退役的 v2 项** | 独立账号额度 CLI（`--usage`） | Paseo `0.17.6` 起已移除。 | 独立 CLI `paseo-agy-acp --usage` 自 `3.0.0` 起退役（退出 1）；请改用 `1.6.2` ACP 会话内原生 **`/usage`** 斜杠命令或 Paseo `usage_update`。 |

证据：[Paseo 内置 Provider 文档](https://github.com/getpaseo/paseo/blob/v0.18.1/public-docs/supported-providers/antigravity.md)、[Paseo ACP SDK](https://github.com/getpaseo/paseo/blob/v0.18.1/packages/plugin/src/server/acp-internal/connection.ts)、[Antigravity CLI 更新日志](https://github.com/google-antigravity/antigravity-cli/blob/main/CHANGELOG.md)、[v3.1.0 四重隔离模块](./ACP%20Connector/official-kernel/isolation.ts)、[v3.1.0 ACP 转发层](./ACP%20Connector/official-kernel/proxy.ts)和[额度移除说明](docs/operations/paseo-quota.md)。

<!-- readme:architecture -->
## 架构

```mermaid
flowchart LR
  Paseo["Paseo Daemon 与客户端"]

  subgraph Adapter["paseo-agy-acp v3.1.0（零运行时依赖）"]
    Router["ACP NDJSON 转发与结果保护"]
    Config["paseo-agy-acp.json 与模式规范化"]
    Iso["四重隔离与代理环境构建"]
    Skills["多根技能发现 + 只读 paseo_skills MCP"]
    McpBridge["HTTP / SSE MCP 协议桥接"]
    Sup["独立 POSIX 进程组监管"]
  end

  subgraph Kernel["锁定托管内核（~/.local/opt/antigravity-cli-1.6.2）"]
    Receipt["SHA-256 install-receipt.json"]
    Bin["antigravity 1.6.2 acp --process-per-session"]
    State["<GEMINI_HOME>/<appDataDir>（0700）+ oauth-token（0600）"]
  end

  Google["Google Antigravity 服务"]

  Paseo <-->|"ACP over NDJSON"| Router
  Config --> Router
  Iso --> Sup
  Router <--> Skills
  Router <--> McpBridge
  Router <-->|"ACP + _meta.antigravity"| Bin
  Sup -->|"启动与进程组回收"| Bin
  Receipt -. "启动前完整性核验" .-> Bin
  Bin <--> State
  Bin <-->|"HTTPS / 可选独立代理"| Google
```

每个适配器进程在独立的 POSIX 进程组中启动一个锁定版本 `1.6.2` 内核子进程，显式注入四重隔离参数、默认附加 `--dangerously-skip-permissions`，并剥离 Linux 桌面 Keyring 环境变量。托管安装会在运行前依据 `install-receipt.json` 校验官方 ACP Registry 下载包的 SHA-256 摘要。

会话历史由内核保存在 `<GEMINI_HOME>/<appDataDir>` 中；适配器零运行时 npm 依赖，也没有本地调度数据库。同一连接上的新会话按顺序建立，确保首批命令菜单绑定到正确工作区；不同会话的请求并发执行。

### 会话生命周期、急加载技能与 `session/fork` 流程

```mermaid
sequenceDiagram
  participant P as Paseo
  participant A as paseo-agy-acp
  participant S as paseo_skills MCP
  participant K as antigravity 1.6.2

  P->>A: initialize
  A->>K: initialize（四重隔离环境启动）
  K-->>A: 能力声明（systemPrompt.append / fork / 多模态）
  A-->>P: initialize 响应（原样透传能力）

  P->>A: session/new（cwd, mcpServers）
  A->>S: 签发会话级只读令牌并扫描本地技能
  A->>K: session/new（注入 systemPrompt.append、eagerMcpServers 与 MCP 桥）
  K-->>A: sessionId、原生 configOptions 与四模式
  A-->>P: session/new 响应（合并本地技能斜杠菜单）

  P->>A: session/prompt（跨会话并发执行）
  A->>K: session/prompt
  K-->>A: session/update（流式回复、messageId、usage_update）
  A-->>P: 零改写透传
  K-->>A: prompt 结束（stopReason）
  A-->>P: 返回结果（max_tokens / refusal / 空白结束转为明确错误）

  P->>A: session/fork（sessionId）
  A->>S: 为分叉会话签发独立只读令牌
  A->>K: session/fork（继承父会话 cwd 与急加载 MCP）
  K-->>A: 分叉后的新 sessionId
  A-->>P: session/fork 响应
```

<!-- readme:requirements -->
## 运行要求

- Node.js 22 或更高版本，以及支持自定义 ACP provider 的 Paseo（推荐 Paseo 0.18.1+ 以展示原生 `usage_update`）。
- 具备官方 Antigravity 服务权限的 Google 账号。
- 托管 `1.6.2` 官方下载支持平台：Linux（`x64`、`arm64`）、macOS（`x64`、`arm64`）与 Windows（`x64`、`arm64`）。

<!-- readme:quickstart -->
## 试用

在运行 Paseo daemon 的主机上安装发布包。如果要从源码构建同一个安装包，先切到对应发布 tag，再按「开发验证」步骤打包。

```bash
npm install --global ./paseo-agy-acp-3.2.0.tgz
paseo-agy-acp --prepare-kernel
paseo-agy-acp --doctor
paseo-agy-acp --login
```

`--prepare-kernel` 数秒内即可下载并按 SHA-256 校验锁定版 `antigravity-cli 1.6.2`，同时自动初始化默认的 `paseo-agy-acp.json` 与 `config/mcp_config.json`（`0600`，绝不覆盖已有配置）；`--doctor` 同步审计二进制收据、配置摘要、四重隔离状态、OAuth 凭据存在与权限及旧版 v2 凭据迁移提示；`--login` 在隔离目录中调用原生 `antigravity acp --login`（在任意浏览器打开输出的 Google 授权链接，将授权码或落地 URL 粘贴回终端即可）。

将以下示例合并到 `~/.paseo/config.json` 的 `agents.providers` 中。若 daemon 的 `PATH` 找不到可执行文件，请将 `command` 改为绝对路径。

```json
{
  "agents": {
    "providers": {
      "paseo-agy-acp": {
        "enabled": true,
        "extends": "acp",
        "label": "Antigravity Pro",
        "command": ["paseo-agy-acp"]
      }
    }
  }
}
```

配置仅对新启动的 agent 生效。在 Paseo 中新建会话时选择 **Antigravity Pro** 即可。

<!-- readme:configuration -->
## 配置

| 环境变量 | 用途 |
| --- | --- |
| `GEMINI_HOME` | 当前 Provider 的独立隔离主目录，强制映射为 `--gemini-dir <abs>`（默认 `~/.gemini`），存放 `<GEMINI_HOME>/paseo-agy-acp.json` 与 `<GEMINI_HOME>/<appDataDir>/`。 |
| `PASEO_AGY_ACP_CONFIG` | 可选显式配置文件路径（覆盖 `<GEMINI_HOME>/paseo-agy-acp.json`）。 |
| `PASEO_AGY_ACP_PROXY_URL` | 当前 Provider 的 ACP 内核与 `--login` 使用的可选静态代理，支持 `http://`、`https://`、`socks5://`、`socks5h://`。 |
| `PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT` | 在 `1.6.2` 支持时默认启用原生 `systemPrompt.append`；设为 `0` 或 `false` 时回退为消息前置说明。 |
| `MAACS_HOME` | MAACS daemon 数据目录（优先级高于 `PASEO_HOME`；未设但存在 `MAACS_AGENT_ID` 时推导为 `~/.maacs`），并自动启用 MAACS 严格技能隔断与 `maacs_skills`。 |
| `PASEO_HOME` | 旧版 Paseo daemon 数据目录（未设 `MAACS_HOME` 与 `MAACS_AGENT_ID` 时默认 `~/.paseo`）。 |
| `AGY_ACP_DIAGNOSTICS` | 设为 `1` 时向 stderr 输出各阶段耗时（不含提示正文与凭据）。 |
| `AGY_ACP_CANCEL_TIMEOUT_MS` | 等待内核确认取消的超时时间（毫秒，正整数，默认 `30000`）。 |
| `PASEO_AGY_ACP_OFFICIAL_BIN` | 显式非托管二进制路径（主要用于测试夹具）；留空以使用锁定托管版 `1.6.2`。 |

- **模式与权限：** 原生 `1.6.2` 模式 ID 为 `default`、`accept-edits`、`plan` 与 `auto`。旧配置中的 `auto_edit` / `accept_edits` 自动规范为 `accept-edits`，`maacs.dev/unattended` / `paseo.dev/unattended` 均映射为 `auto`。`dangerouslySkipPermissions` 默认为 **`true`**，为 `default` / `accept-edits` / `auto` 呈现明确的 Turbo 自动审批说明，同时在 `_meta` 中双写 `maacs.dev/unattended` 与 `paseo.dev/unattended`（保持 `plan` 为非无人值守 `false`）。
- **技能发现：** 扫描配置目录、工作区根目录、全局 Gemini/Agents/Codex 目录及按宿主严格分流的技能目录：MAACS 宿主（检测到 `MAACS_HOME` 或 `MAACS_AGENT_ID`）仅扫描 `.maacs/skills*` 与 `<maacsHome>/skills*`、严禁混扫 `~/.paseo/skills*`，内嵌服务名为 `maacs_skills`；旧版 Paseo 宿主保持 `.paseo/skills*` / `~/.paseo/skills*` 与 `paseo_skills`。同名时工作区技能优先于全局技能。设置 `user-invocable: false` 可在斜杠菜单中隐藏。会话级只读技能 MCP 默认急加载，仅读取已发现的技能目录，单文件上限 1 MiB。

<a name="provider-instance-setup"></a>

### 分别注册 Antigravity 实例

将以下示例合并到 Paseo 的 `~/.paseo/config.json`，并将 `/home/your-user` 替换为运行 Paseo daemon 的用户主目录：

- 为每个实例分配独立 Provider ID 和 `env.GEMINI_HOME`。
- 切勿将一个账号的目录复制到另一个账号；应由 `paseo-agy-acp` 以 `0700` 权限初始化空目录，让每个账号生成独立的 `installation_id`。

```json
{
  "agents": {
    "providers": {
      "paseo-agy-acp-pro": {
        "enabled": true,
        "extends": "acp",
        "label": "Antigravity Pro",
        "command": ["paseo-agy-acp"],
        "env": { "GEMINI_HOME": "/home/your-user/.paseo-agy-acp/Antigravity Pro" }
      },
      "paseo-agy-acp-max": {
        "enabled": true,
        "extends": "acp",
        "label": "Antigravity Max",
        "command": ["paseo-agy-acp"],
        "env": { "GEMINI_HOME": "/home/your-user/.paseo-agy-acp/Antigravity Max" }
      }
    }
  }
}
```

以 daemon 用户为每个账号分别运行 `--login` 与 `--doctor`（如配置了代理，请同时带上相同的 `PASEO_AGY_ACP_PROXY_URL`），确认无误后重载 Paseo：

```bash
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Pro" paseo-agy-acp --login
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Max" paseo-agy-acp --login
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Pro" paseo-agy-acp --doctor
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Max" paseo-agy-acp --doctor
paseo reload --json
```

### 按 Provider 使用 `paseo-agy-acp.json` 配置

首次初始化（`--prepare-kernel`、`--login` 或首次 ACP 启动）时，`paseo-agy-acp` 会在 `<GEMINI_HOME>`（单账号模式为 `~/.gemini`）下自动创建目录结构与默认配置文件（目录 `0700`、文件 `0600`，原子 `wx` 写入，绝不覆盖已有文件）：

```text
~/.paseo-agy-acp/<Provider Name>/       # 单账号模式为 ~/.gemini/
├── paseo-agy-acp.json                  # 自动创建的按 Provider 默认配置（0600）
├── config/mcp_config.json              # 自动创建的默认 {"mcpServers": {}}（0600），由 --doctor 审计
└── antigravity-cli/                    # 默认 --app-data-dir（权限 0700）
    ├── installation_id                 # 该账号独立的设备标识
    └── antigravity-oauth-token         # 该账号独立的 OAuth 凭据（0600，与桌面 Keyring 隔离）
```

`<GEMINI_HOME>/paseo-agy-acp.json` 支持的键（未知键将立即报错阻止启动）：

| 键名 | 类型 | 默认值 | 行为说明 |
| --- | --- | --- | --- |
| `dangerouslySkipPermissions` | 布尔值 | **`true`** | 安装即默认传入 `--dangerously-skip-permissions` 并标注执行模式为无人值守（Turbo）；若某账号需要手动审批，设为 `false` 即可关闭。 |
| `appDataDir` | 相对单段字符串 | `"antigravity-cli"` | 传给 `--app-data-dir`；拒绝绝对路径与 `..`。 |
| `disableTelemetry` | 布尔值 | **`true`** | 为 `true` 时传入 `--disable-telemetry`。 |
| `sandbox` | 布尔值 | `false` | 为 `true` 时向 `antigravity acp` 传入 `--sandbox`。 |
| `addDirs` | `string[]` | `[]` | 通过重复 `--add-dir` 传入的额外工作区目录。 |
| `agent` | 字符串 | 未设置 | 传入 `--agent <name>`。 |
| `eagerMcpServers` | `string[]` | `[]` | 与 `paseo_skills` 合并写入 `_meta.antigravity.eagerMcpServers`。 |
| `forceAllToolsEager` | 布尔值 | `false` | 在会话请求中写入 `_meta.antigravity.forceAllToolsEager: true`。 |
| `nativeSystemContext` | 布尔值 | **`true`** | 控制是否默认启用原生 `_meta.antigravity.systemPrompt.append`。 |

`<GEMINI_HOME>/paseo-agy-acp.json` 示例（例如为一个代码审查专用账号关闭自动跳过权限、开启沙箱、急加载 MCP 并附加工作区目录）：

```json
{
  "dangerouslySkipPermissions": false,
  "sandbox": true,
  "disableTelemetry": true,
  "eagerMcpServers": ["gitnexus"],
  "addDirs": ["/absolute/path/to/shared-docs"]
}
```

实现与校验细节参见[配置读取代码](./ACP%20Connector/official-kernel/protocol-config.ts)与[配置测试](./tests/provider-protocol-config.test.ts)。

### 从 v2.x 升级到 v3：操作变化与迁移指南

#### Paseo 内与日常操作的变化

- **权限模式与默认无人值守：** Paseo 界面中不再显示旧版 `Auto Edit` / `YOLO`，改为 `1.6.2` 原生模式（`Default`、`Accept Edits`、`Plan`）。v3 默认开启 `dangerouslySkipPermissions: true`，装上即以 Turbo 自动放行工具权限；如需恢复逐次确认，在对应账号的 `paseo-agy-acp.json` 中写入 `"dangerouslySkipPermissions": false`。
- **原生上下文用量与 `/usage`：** 会话上下文占用直接经 `usage_update` 透传到 Paseo 0.18.1+，`1.6.2` 同时在 ACP 会话内原生提供 `/usage` 斜杠命令。
- **更干净的输出流与原生模型目录：** 退役旧版 Linux x64 `.par` 补丁、固定档显示垫片、轮播/系统消息改写器以及适配器注入的重试/503 文本，直接向 Paseo 呈现 `1.6.2` 原生 `configOptions` 与带 `messageId` 的流式回复。
- **秒级内核准备与无头友好登录：** `--prepare-kernel` 直接拉取单文件 Go 二进制（告别旧版数分钟的 Python `.par` 补丁构建）；`--login` 改为 Google 授权码粘贴流程，远程主机无需折腾 `localhost` 回调转发。

#### 升级迁移操作清单（逐项核对）

1. **升级适配器并准备 `1.6.2` 内核：**
   - 执行 `paseo-agy-acp --prepare-kernel`，将经 SHA-256 校验的内核安装到 `~/.local/opt/antigravity-cli-1.6.2/antigravity`，并自动初始化默认配置文件（旧 `1.5.29` 托管路径会自动升级）。
   - 旧目录 `~/.local/opt/agy-acp-server-*`、`~/.local/opt/antigravity-cli-1.5.29` 与 `~/.local/opt/paseo-agy-acp-kernel-compat` 不再使用，待旧会话全部结束后可安全删除。
2. **为每个隔离账号重新登录一次（仅 v2 升级需要；v3.0.x 凭据直接沿用）：**
   - `1.6.2` 将隔离凭据保存在 `<GEMINI_HOME>/antigravity-cli/antigravity-oauth-token`（`0600`），**不再读取**旧版 `<GEMINI_HOME>/antigravity-acp/acp_token.json`（登录前 `--doctor` 会给出 `legacyTokenDetected: true` 迁移提示）。
   - 为每个已注册账号执行一次 `GEMINI_HOME=<provider-dir> paseo-agy-acp --login`（若该账号使用代理，保持同步设置 `PASEO_AGY_ACP_PROXY_URL`）。
3. **迁移按 Provider 配置（`disableSubagents` 已退役）：**
   - 旧版 `$GEMINI_HOME/antigravity-acp/config.json` 不再被读取；若把 `disableSubagents` 写入新的 `<GEMINI_HOME>/paseo-agy-acp.json`，适配器会快速失败并给出明确迁移报错——请改用自定义 `--agent` 或 `<GEMINI_HOME>/paseo-agy-acp.json` 的原生 `1.6.2` 选项。
4. **账号额度命令（独立 `--usage` CLI 已退役；改用会话内 `/usage`）：**
   - v3 调用 `paseo-agy-acp --usage` 会输出迁移提示并退出 1；请在 ACP 会话内直接使用 `1.6.2` 原生 `/usage` 命令、查看 Paseo 原生 `usage_update` 或访问 Google 官方界面。
5. **保留或迁移 v2 历史会话（可选）：**
   - 删除 `<GEMINI_HOME>/antigravity-acp/` 前，请先参考下文 **迁移 v2 历史会话**。
6. **用 `--doctor` 逐账号审计后再重载 Paseo：**
   - 为每个 Provider 运行 `GEMINI_HOME=<provider-dir> paseo-agy-acp --doctor`，确认 `ready: true`、`kernel.checksumVerified: true`、`isolation.isolated: true`、`isolation.keyringIsolated: true`、`isolation.oauthTokenPresent: true`、`isolation.oauthTokenPermissionsOk: true`、`isolation.mcpConfigPermissionsOk: true`，最后执行 `paseo reload --json`。

#### 迁移 v2 历史会话

v2 将历史会话存放在 `<GEMINI_HOME>/antigravity-acp/conversations/`（`.db` + `.meta`）与 `<GEMINI_HOME>/antigravity-acp/brain/`；v3（`antigravity-cli 1.6.2`）改存在 `<GEMINI_HOME>/antigravity-cli/conversations/`（`.db`）与 `<GEMINI_HOME>/antigravity-cli/brain/`，并统一通过 `<GEMINI_HOME>/antigravity-cli/conversation_summaries.db` 建立索引。

两者的单会话 SQLite 7 张表结构完全一致（`steps`、`gen_metadata`、`trajectory_meta` 等），因此对话历史与每次请求的模型生成 / Token 消耗元数据（`gen_metadata`）均可直接兼容。可按需二选一：

- **方案 A — 按需自动导入（推荐）：**
  - 原位保留 `<GEMINI_HOME>/antigravity-acp/conversations/`（`.db` 与 `.meta`）以及 `<GEMINI_HOME>/antigravity-acp/brain/`。
  - 当 Paseo 通过 `session/load` 恢复任意一条旧会话时，`1.6.2` 内核会自动将其导入 `<GEMINI_HOME>/antigravity-cli/conversations/` 并更新 `conversation_summaries.db`。
- **方案 B — 一次性全量迁入（适合准备清理 `<GEMINI_HOME>/antigravity-acp/` 时）：**
  - 先关闭该账号所有仍在运行的 v2 会话。
  - 运行下方无损脚本（需 Node 24+）：先对旧库执行 `PRAGMA wal_checkpoint(TRUNCATE)` 将 `.db-wal` 中的最近轮次落盘并做 `PRAGMA quick_check` 完整性校验，再拷贝目标目录尚不存在的 `.db` 并合并 `brain/` 目录：

```bash
GEMINI_HOME="$HOME/.paseo-agy-acp/my-account" node -e '
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const home = process.env.GEMINI_HOME;
const oldConv = path.join(home, "antigravity-acp", "conversations");
const newConv = path.join(home, "antigravity-cli", "conversations");
const oldBrain = path.join(home, "antigravity-acp", "brain");
const newBrain = path.join(home, "antigravity-cli", "brain");

fs.mkdirSync(newConv, { recursive: true });
fs.mkdirSync(newBrain, { recursive: true });

for (const file of fs.readdirSync(oldConv).filter(f => f.endsWith(".db"))) {
  const src = path.join(oldConv, file);
  const dst = path.join(newConv, file);
  if (fs.existsSync(dst)) continue;
  const db = new DatabaseSync(src);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  if (db.prepare("PRAGMA quick_check;").get().quick_check !== "ok") {
    db.close();
    throw new Error(`Integrity check failed: ${src}`);
  }
  db.close();
  const tmp = `${dst}.migrating`;
  fs.copyFileSync(src, tmp);
  fs.renameSync(tmp, dst);
}

if (fs.existsSync(oldBrain)) {
  for (const entry of fs.readdirSync(oldBrain, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const srcDir = path.join(oldBrain, entry.name);
    const dstDir = path.join(newBrain, entry.name);
    if (!fs.existsSync(dstDir)) {
      fs.cpSync(srcDir, dstDir, { recursive: true });
      continue;
    }
    for (const child of fs.readdirSync(srcDir)) {
      const dstChild = path.join(dstDir, child);
      if (!fs.existsSync(dstChild)) {
        fs.cpSync(path.join(srcDir, child), dstChild, { recursive: true });
      }
    }
  }
}
console.log("Migration complete.");
'
```

  - 随后启动一次任意 v3 会话（或执行 `paseo provider diagnostic <provider-id>`），`1.6.2` 会自动重建 `conversation_summaries.db` 索引。手动迁入的旧会话不再读取旧 `.meta` 模式字段，恢复时将使用当前 v3 Provider 的权限模式；确认无误后即可安全删除 `<GEMINI_HOME>/antigravity-acp/`。

### 给 Pro 和 Max 分别设置代理

在 `agents.providers` 中为两个 Provider 各自的 `env` 添加 `PASEO_AGY_ACP_PROXY_URL`：

| Provider | 各自的 `env` 字段 | 示例值 |
| --- | --- | --- |
| Antigravity Pro | `PASEO_AGY_ACP_PROXY_URL` | `http://pro-proxy.example:8080` |
| Antigravity Max | `PASEO_AGY_ACP_PROXY_URL` | `socks5h://max-proxy.example:1080` |

设置后，适配器会为内核和 `--login` 注入大小写两套 `HTTP_PROXY` / `HTTPS_PROXY`，合并原有 `NO_PROXY` / `no_proxy`，并保留 `localhost`、`127.0.0.1`、`::1` 让本地 MCP 直连。

在 daemon 主机上，用与每个 Provider 相同的环境运行 `paseo-agy-acp --check-egress`（需要 `curl`）即可核对可见出口 IP。

<!-- readme:operations -->
## 运维与验收

升级或重构建后，请先在终端执行 `paseo-agy-acp --prepare-kernel`，避免首次下载超出 Paseo 的 20 秒诊断超时；随后带上各 Provider 的 `GEMINI_HOME` 运行 `paseo-agy-acp --doctor`，确认 `checksumVerified: true`、`config`、`isolation.isolated: true`、`isolation.oauthTokenPresent: true` 以及凭据与 `mcp_config.json` 的 `0600` 权限审计。

- [旧排队配置迁移](docs/operations/admission.md)
- [轻量适配器验收](docs/operations/lightweight-adapter.md)
- [内核包装器运维（v2 历史参考）](docs/operations/official-kernel-compat-runbook.md)
- [Paseo 客户端验收](docs/operations/paseo-adapter-verification.md)
- [分组模型的真实账号验收](docs/operations/2026-11-22-grouped-model-acceptance.md)
- [跨主机验收](docs/operations/paseo-cross-host-e2e.md)
- [npm 发布](docs/operations/npm-publishing.md)

<!-- readme:development -->
## 开发验证

在源码根目录安装开发依赖、构建并打包试用所需的 npm 安装包：

```bash
npm ci
npm run build
npm pack
```

```bash
npm run validate
npm run test:paseo-provider
npm run test:paseo-client
```

客户端测试基于锁定的 Paseo 夹具与模拟 ACP 内核。历史研究与设计记录存放在 `docs/research/` 与 `docs/design/`。

<!-- readme:license -->
## License

[Apache-2.0](./LICENSE)
