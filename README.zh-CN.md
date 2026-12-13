# paseo-agy-acp

[![License](https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square)](./LICENSE)
[![Version](https://img.shields.io/github/v/release/tiezbro/paseo-agy-acp?label=version&style=flat-square)](https://github.com/tiezbro/paseo-agy-acp/releases/latest)
[![npm](https://img.shields.io/npm/v/paseo-agy-acp?style=flat-square)](https://www.npmjs.com/package/paseo-agy-acp)
[![Node](https://img.shields.io/badge/node-%3E%3D22-brightgreen?style=flat-square)](./package.json)
[![ACP](https://img.shields.io/badge/ACP-NDJSON%20v1-8A2BE2?style=flat-square)](https://agentclientprotocol.com)
[![Paseo: Multi-account](https://img.shields.io/badge/Paseo-Multi--account-2ea44f?style=flat-square)](#provider-instance-setup)

[English](./README.md) | [中文](./README.zh-CN.md) | [Changelog](./CHANGELOG.md)

`paseo-agy-acp` 将 Google 官方 Antigravity ACP 内核（`antigravity-cli`）接入 Paseo，提供强制四重多账号隔离，无需改动 Paseo 本体。[最新大版本（`3.0.0`）](https://github.com/tiezbro/paseo-agy-acp/releases/tag/v3.0.0)锁定 [ACP Registry 官方 `antigravity-acp` `1.5.29`](https://github.com/tiezbro/paseo-agy-acp/blob/v3.0.0/ACP%20Connector/official-kernel/ensure-managed-kernel.ts#L16) 单文件 Go 二进制——无 Python 运行时、无 `.par` 热补丁、零运行时 npm 依赖。

<!-- readme:positioning -->
<a name="产品定位"></a>

## 定位与职责

在 Paseo 中选择 **Antigravity Pro** 即可启动 `paseo-agy-acp`，它与 Paseo 内置的 **Antigravity**（`antigravity`）互不冲突。内置 Provider 调用宿主机 `PATH` 上的 `agy` CLI；`paseo-agy-acp` 始终按 SHA-256 校验下载并运行独立托管的锁定版本 `1.5.29`（`~/.local/opt/antigravity-cli-1.5.29/`），并强制执行按账号隔离。

Google 官方 `1.5.29` 内核负责认证、模型目录、思考档位、工具、沙箱、重试、`usage_update` 上下文统计及会话历史。适配器负责强制四重多账号隔离，传递工作目录、原生系统背景说明、本地技能与 MCP 桥接，并透传回复、权限审批、`session/fork` 与错误。本项目由社区维护，Google 官方二进制按需单独下载。

### 在 Paseo 里多开 Antigravity

如果你有多个 Antigravity 订阅账号，可以在同一个 Paseo 里同时开会话（例如用 Pro 账号写代码、用 Max 账号做评审），新建会话时选择对应 Provider 即可，无需退出重登。

适配器和托管内核只需安装一次，按账号分别注册为独立 Provider。每个 Provider 进程强制启用**四重隔离**：

1. **目录与遥测隔离：** 始终将 `GEMINI_HOME` 翻译为 `--gemini-dir <abs>` + 相对单段 `--app-data-dir`（默认 `antigravity-cli`），并默认附加 `--disable-telemetry`。
2. **独立设备指纹：** 在 POSIX 上以 `0700` 权限初始化独立空目录，绝不复制宿主机状态，确保每个账号独立生成各自的 `installation_id` / `installation_uuid`。
3. **系统 Keyring 隔离：** 在内核与 `--login` 子进程中剔除 Linux 桌面 Keyring 环境变量（`DBUS_SESSION_BUS_ADDRESS`、`GNOME_KEYRING_CONTROL`、`GNOME_KEYRING_PID`、`KWALLET_FOLDER`），确保 OAuth 凭据严格落在 `<GEMINI_HOME>/<appDataDir>/antigravity-oauth-token`，避免写入共享桌面钥匙串引发串号。
4. **独立出口代理：** 支持按 Provider 配置 `PASEO_AGY_ACP_PROXY_URL` 设置 `HTTP_PROXY` / `HTTPS_PROXY`（同时保留 `localhost,127.0.0.1,::1` 直连本地 MCP），并可用 `--check-egress` 核验出口 IP。

![Paseo 列表中 Antigravity Pro 与 Antigravity Max 分别注册为独立 Provider](./docs/images/paseo-antigravity-pro-max.png)

会话始终绑定启动时选定的账号，模型请求无需经过反向代理。各账号能力与额度限制仍由 Google 决定。配置方法见[双实例示例](#provider-instance-setup)。

<!-- readme:value -->
## 为什么用 paseo-agy-acp

从 `3.0.0` 起，适配器直接驱动官方 `1.5.29` 单文件 Go CLI（`antigravity acp --process-per-session`），不再对上游产物打补丁或改写协议载荷。

日常使用中的核心价值：

- **锁定校验的托管内核：** 始终运行经 SHA-256 校验的 `1.5.29`，不受宿主机 `agy` 升级或桌面登录态漂移影响。
- **强制四重多账号隔离：** 从目录、设备指纹、Linux Keyring 到出口代理彻底杜绝 Pro/Max 多开串号，并可通过 `--doctor` 一键审计。
- **完整接入 1.5.29 原生 ACP 能力：** 原生支持 `default` / `accept-edits` / `plan` / `auto` 模式、`session/fork`、默认原生 `_meta.antigravity.systemPrompt.append`、`paseo_skills` 提前加载，以及 `usage_update`、`messageId`、`_meta.autoReview` 零改写透传。
- **严格的结果与取消保护：** 将 `max_tokens`、`max_turn_requests`、`refusal` 与空白结束转为明确 ACP 错误，并在取消超时或退出时清理整个 POSIX 进程组。

### 能力对比

#### 能力表基线

- **Paseo 内置 Antigravity：** [Paseo `0.18.1`](https://github.com/getpaseo/paseo/releases/tag/v0.18.1) + 宿主机 `agy` CLI（`agy acp`）。
- **Antigravity Pro（`3.0.0`）：** Paseo `0.18.1` + [`paseo-agy-acp` `3.0.0`](https://github.com/tiezbro/paseo-agy-acp/releases/tag/v3.0.0) + 锁定的官方 ACP Registry 内核 `antigravity-cli` `1.5.29`（`antigravity acp --process-per-session`）。

| 能力点 | Paseo 内置 Antigravity | Antigravity Pro（paseo-agy-acp 3.0.0） |
| --- | --- | --- |
| 启动与二进制生命周期 | 调用宿主机 `PATH` 中的 `agy`，版本随宿主机更新漂移。 | 按 SHA-256 下载校验并运行锁定版 `1.5.29`（`~/.local/opt/antigravity-cli-1.5.29/`），支持 `--doctor` 与 `--prepare-kernel`。 |
| 多账号隔离 | 默认共用宿主机 `agy` 配置目录与系统 Keyring。 | 强制四重隔离（`--gemini-dir`、`--app-data-dir`、`0700` 独立 `installation_id`、剔除 Linux Keyring 环境变量、可选 `PASEO_AGY_ACP_PROXY_URL`）。 |
| Google 登录 | 复用宿主机 CLI 登录态。 | 在隔离目录、剥离 Keyring 环境与独立代理下直接调用原生 `antigravity acp --login`。 |
| 模型目录与思考档位 | 直接使用 `agy` 公布的 ACP 目录。 | 零垫片直接透传 `1.5.29` 原生分组 `configOptions`（模型、思考档位、模式）。 |
| 权限模式 | CLI 模式（`default`、`accept-edits`、`plan`、`auto`）加 Paseo Full access。 | 原生 `1.5.29` 四模式（`default`、`accept-edits`、`plan`、`auto`），保留 `_meta.autoReview`；旧 `auto_edit` 自动映射为 `accept-edits`，并通过配置文件支持 `dangerouslySkipPermissions`。 |
| 会话生命周期与分叉 | `session/new`、`session/load`、`session/list`。 | 完整转发 `session/new`、`session/load`、`session/resume`、`session/list` 及原生 `session/fork`（分叉会话拥有独立 `paseo_skills` 令牌）。 |
| 会话背景指令 | CLI 声明支持时使用原生 `systemPrompt.append`。 | 默认启用原生 `_meta.antigravity.systemPrompt.append`（内核支持时）；可通过 `PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT=0` 或 `nativeSystemContext: false` 关闭。 |
| 斜杠命令与技能 | 显示 CLI 公布的命令和技能。 | 保留内核命令并合并本地技能（Paseo、Agents、Codex、Claude、Gemini），通过只读 `paseo_skills` MCP 并声明 `antigravity/alwaysLoad` 提前加载。 |
| 上下文与 token 用量 | Paseo 0.18.1 SDK 消费原生 `usage_update` 通知。 | 零改写透传 `1.5.29` 原生 `usage_update` 通知至 Paseo 0.18.1+。 |
| 账号额度 CLI / 卡片 | Paseo 0.17.6 起已移除。 | `3.0.0` 正式退役 `--usage`（调用时给出迁移提示并退出 1）；个人 OAuth 账号额度请以 Google 官方界面为准。 |
| 未完成 / 空白结束与取消 | 普通 ACP 轮次路径。 | 将 `max_tokens`、`max_turn_requests`、`refusal` 和空白结束转为明确错误；提供取消超时与完整 POSIX 进程组清理。 |
| 按 Provider 定制 CLI 参数 | 通过命令行参数或环境变量配置。 | 声明式 `<GEMINI_HOME>/paseo-agy-acp.json`，支持 `sandbox`、`dangerouslySkipPermissions`、`addDirs`、`agent`、`eagerMcpServers`、`forceAllToolsEager`、`appDataDir`、`disableTelemetry` 与 `nativeSystemContext`。 |

证据：[Paseo 内置 Provider 文档](https://github.com/getpaseo/paseo/blob/v0.18.1/public-docs/supported-providers/antigravity.md)、[Paseo ACP SDK](https://github.com/getpaseo/paseo/blob/v0.18.1/packages/plugin/src/server/acp-internal/connection.ts)、[v3.0.0 四重隔离模块](./ACP%20Connector/official-kernel/isolation.ts)、[v3.0.0 ACP 转发层](./ACP%20Connector/official-kernel/proxy.ts)和[额度移除说明](docs/operations/paseo-quota.md)。

<!-- readme:architecture -->
## 架构

```text
Paseo → ACP / NDJSON → paseo-agy-acp (4-layer isolation + skills/MCP bridge) → antigravity 1.5.29 acp --process-per-session → Google
```

每个适配器进程在独立的 POSIX 进程组中启动一个锁定版本 `1.5.29` 内核子进程，并显式注入四重隔离参数、剥离桌面 Keyring 环境变量。托管安装会在运行前依据 `install-receipt.json` 校验官方 ACP Registry 下载包的 SHA-256 摘要。

会话历史由内核保存在 `<GEMINI_HOME>/<appDataDir>` 中；适配器零运行时 npm 依赖，也没有本地调度数据库。同一连接上的新会话按顺序建立，确保首批命令菜单绑定到正确工作区；不同会话的请求并发执行。

<!-- readme:requirements -->
## 运行要求

- Node.js 22 或更高版本，以及支持自定义 ACP provider 的 Paseo（推荐 Paseo 0.18.1+ 以展示原生 `usage_update`）。
- 具备官方 Antigravity 服务权限的 Google 账号。
- 托管 `1.5.29` 官方下载支持平台：Linux（`x64`、`arm64`）、macOS（`x64`、`arm64`）与 Windows（`x64`、`arm64`）。

<!-- readme:quickstart -->
## 试用

在运行 Paseo daemon 的主机上安装发布包。如果要从源码构建同一个安装包，先切到对应发布 tag，再按「开发验证」步骤打包。

```bash
npm install --global ./paseo-agy-acp-3.0.0.tgz
paseo-agy-acp --prepare-kernel
paseo-agy-acp --doctor
paseo-agy-acp --login
```

`--prepare-kernel` 下载并按 SHA-256 校验锁定版 `antigravity-cli 1.5.29`，`--doctor` 同时审计内核收据与四重隔离健康状态，`--login` 在隔离目录中调用原生 `antigravity acp --login`。无桌面主机可在其他设备的浏览器中完成授权，再把 localhost 回调地址粘贴回登录终端。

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

### 使用可选 Paseo 插件注册 provider

在 Paseo 0.17.4 或更新版本中，可以通过配套插件注册 `paseo-agy-acp` provider。

1. 在运行 Paseo daemon 的主机上安装适配器、准备 `1.5.29` 内核并完成登录。

   ```bash
   npm install --global paseo-agy-acp@3.0.0
   paseo-agy-acp --prepare-kernel
   ```

2. 在目标 daemon 的「设置 → 插件」中开启「启用插件」，再安装同一 npm 版本中的配套插件。

   ```bash
   paseo plugin install npm:paseo-agy-acp@3.0.0:plugins/paseo-agy-acp
   ```

3. 若 `~/.paseo/config.json` 已有 `agents.providers["paseo-agy-acp"]`，请删除其 `extends` 与 `kind` 字段以交由插件注册，并保留已有的 `command`、`env` 等覆盖项。

   ```json
   {
     "agents": {
       "providers": {
         "paseo-agy-acp": {
           "enabled": true,
           "label": "Antigravity Pro",
           "command": ["paseo-agy-acp"]
         }
       }
     }
   }
   ```

   如果 daemon 的 `PATH` 能找到适配器且无需自定义设置，使用插件默认配置即可。

4. 重载配置并确认插件处于 `running` 状态。

   ```bash
   paseo reload --json
   paseo plugin ls paseo-agy-acp --json
   ```

升级时请同步升级适配器和插件。

<!-- readme:configuration -->
## 配置

| 环境变量 | 用途 |
| --- | --- |
| `GEMINI_HOME` | 当前 Provider 的独立隔离主目录，强制映射为 `--gemini-dir <abs>`（默认 `~/.gemini`），存放 `<GEMINI_HOME>/paseo-agy-acp.json` 与 `<GEMINI_HOME>/<appDataDir>/`。 |
| `PASEO_AGY_ACP_CONFIG` | 可选显式配置文件路径（覆盖 `<GEMINI_HOME>/paseo-agy-acp.json`）。 |
| `PASEO_AGY_ACP_PROXY_URL` | 当前 Provider 的 ACP 内核与 `--login` 使用的可选静态代理，支持 `http://`、`https://`、`socks5://`、`socks5h://`。 |
| `PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT` | 在 `1.5.29` 支持时默认启用原生 `systemPrompt.append`；设为 `0` 或 `false` 时回退为消息前置说明。 |
| `PASEO_HOME` | Paseo daemon 数据目录（默认 `~/.paseo`）。 |
| `AGY_ACP_DIAGNOSTICS` | 设为 `1` 时向 stderr 输出各阶段耗时（不含提示正文与凭据）。 |
| `AGY_ACP_CANCEL_TIMEOUT_MS` | 等待内核确认取消的超时时间（毫秒，正整数，默认 `30000`）。 |
| `PASEO_AGY_ACP_OFFICIAL_BIN` | 显式非托管二进制路径（主要用于测试夹具）；留空以使用锁定托管版 `1.5.29`。 |

- **模式与权限：** 原生 `1.5.29` 模式 ID 为 `default`、`accept-edits`、`plan` 与 `auto`。旧配置中的 `auto_edit` / `accept_edits` 自动规范为 `accept-edits`，`yolo` / `dangerously-skip-permissions` 自动规范为 `auto`。
- **技能发现：** 扫描配置目录、工作区根目录、全局 Gemini/Agents/Codex 目录及 Paseo 兼容目录，同名时工作区技能优先于全局技能。设置 `user-invocable: false` 可在斜杠菜单中隐藏。会话级只读 MCP `paseo_skills` 默认提前加载，仅读取已发现的技能目录，单文件上限 1 MiB。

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

以 daemon 用户为每个账号分别运行 `--login`（如配置了代理，请同时带上相同的 `PASEO_AGY_ACP_PROXY_URL`），用 `--doctor` 核验后重载 Paseo：

```bash
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Pro" paseo-agy-acp --login
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Max" paseo-agy-acp --login
paseo reload --json
```

### 按 Provider 使用 `paseo-agy-acp.json` 配置

每个 Provider 的独立 `GEMINI_HOME` 目录划分如下：

```text
~/.paseo-agy-acp/<Provider Name>/
├── paseo-agy-acp.json                  # 可选：paseo-agy-acp 读取的按 Provider 协议与启动配置
├── config/mcp_config.json              # --doctor 审计该文件权限须为 0600
└── antigravity-cli/                    # 默认 --app-data-dir（权限 0700）
    ├── installation_id                 # 该账号独立的设备标识
    └── antigravity-oauth-token         # 该账号独立的 OAuth 凭据（与桌面 Keyring 隔离）
```

`<GEMINI_HOME>/paseo-agy-acp.json` 支持的键（未知键将立即报错阻止启动）：

| 键名 | 类型 | 默认值 | 行为说明 |
| --- | --- | --- | --- |
| `appDataDir` | 相对单段字符串 | `"antigravity-cli"` | 传给 `--app-data-dir`；拒绝绝对路径与 `..`。 |
| `sandbox` | 布尔值 | `false` | 为 `true` 时向 `antigravity acp` 传入 `--sandbox`。 |
| `dangerouslySkipPermissions` | 布尔值 | `false` | 传入 `--dangerously-skip-permissions`，并将 `auto` 标记为无人值守模式。 |
| `disableTelemetry` | 布尔值 | `true` | 为 `true` 时传入 `--disable-telemetry`。 |
| `addDirs` | `string[]` | `[]` | 通过重复 `--add-dir` 传入的额外工作区目录。 |
| `agent` | 字符串 | 未设置 | 传入 `--agent <name>`。 |
| `eagerMcpServers` | `string[]` | `[]` | 与 `paseo_skills` 合并写入 `_meta.antigravity.eagerMcpServers`。 |
| `forceAllToolsEager` | 布尔值 | `false` | 在会话请求中写入 `_meta.antigravity.forceAllToolsEager: true`。 |
| `nativeSystemContext` | 布尔值 | `true` | 控制是否默认启用原生 `_meta.antigravity.systemPrompt.append`。 |

`<GEMINI_HOME>/paseo-agy-acp.json` 示例：

```json
{
  "sandbox": true,
  "disableTelemetry": true,
  "eagerMcpServers": ["gitnexus"],
  "addDirs": ["/absolute/path/to/shared-docs"]
}
```

实现与校验细节参见[配置读取代码](./ACP%20Connector/official-kernel/protocol-config.ts)与[配置测试](./tests/provider-protocol-config.test.ts)。

### 从 v2.x 升级到 v3.0.0

- **托管内核切换：** 升级后请执行 `paseo-agy-acp --prepare-kernel`，将锁定版 `1.5.29` 安装到 `~/.local/opt/antigravity-cli-1.5.29/`。旧目录 `~/.local/opt/agy-acp-server-*` 不再使用。
- **各隔离账号重新登录：** `1.5.29` 将隔离凭据存放在 `<GEMINI_HOME>/antigravity-cli/antigravity-oauth-token`，不再读取旧版 `antigravity-acp/acp_token.json`。请为每个账号重新运行一次 `GEMINI_HOME=... paseo-agy-acp --login`。
- **移除 `disableSubagents`：** 若旧目录中仍存在含 `disableSubagents` 的 `<GEMINI_HOME>/antigravity-acp/config.json`，v3.0.0 会明确报错并提示迁移——请删除该旧文件，并按需将 `1.5.29` 选项写入 `<GEMINI_HOME>/paseo-agy-acp.json`。
- **退役 `--usage`：** `--usage` 命令已在 `3.0.0` 退役。会话内上下文/token 统计改由 `usage_update` 原生透传至 Paseo；账号剩余额度请以 Google 官方界面为准。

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

升级或重构建后，请先在终端执行 `paseo-agy-acp --prepare-kernel`，避免首次下载超出 Paseo 的 20 秒诊断超时；随后带上各 Provider 的 `GEMINI_HOME` 运行 `paseo-agy-acp --doctor`，确认 `checksumVerified: true` 与 `isolation.isolated: true`（包含 `mcp_config.json` 的 `0600` 权限审计）。

- [旧排队配置迁移](docs/operations/admission.md)
- [轻量适配器验收](docs/operations/lightweight-adapter.md)
- [内核包装器运维（v2 历史参考）](docs/operations/official-kernel-compat-runbook.md)
- [Paseo 客户端验收](docs/operations/paseo-adapter-verification.md)
- [分组模型的真实账号验收](docs/operations/2026-11-22-grouped-model-acceptance.md)
- [跨主机验收](docs/operations/paseo-cross-host-e2e.md)
- [npm 发布](docs/operations/npm-publishing.md)
- [插件随 Release 发布、安装与升级](docs/operations/plugin-releases.md)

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
