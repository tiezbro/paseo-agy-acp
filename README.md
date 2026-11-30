# paseo-agy-acp

[![License](https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square)](./LICENSE)
[![Version](https://img.shields.io/github/v/release/tiezbro/paseo-agy-acp?label=version&style=flat-square)](https://github.com/tiezbro/paseo-agy-acp/releases/latest)
[![npm](https://img.shields.io/npm/v/paseo-agy-acp?style=flat-square)](https://www.npmjs.com/package/paseo-agy-acp)
[![Node](https://img.shields.io/badge/node-%3E%3D22-brightgreen?style=flat-square)](./package.json)
[![ACP](https://img.shields.io/badge/ACP-NDJSON%20v1-8A2BE2?style=flat-square)](https://agentclientprotocol.com)
[![Paseo: Multi-account](https://img.shields.io/badge/Paseo-Multi--account-2ea44f?style=flat-square)](#provider-instance-setup)

[English](./README.md) | [中文](./README.zh-CN.md) | [Changelog](./CHANGELOG.md)

`paseo-agy-acp` connects Paseo to Google's standalone Antigravity ACP kernel with no changes to Paseo itself. The [latest stable release (`2.13.0`)](https://github.com/tiezbro/paseo-agy-acp/releases/tag/v2.13.0) pins [Google's `agy_acp_server` `1.5.2`](https://github.com/tiezbro/paseo-agy-acp/blob/v2.13.0/ACP%20Connector/official-kernel/ensure-managed-kernel.ts#L18), and managed installs on Linux x86_64 add a compatibility layer.

<!-- readme:positioning -->
<a name="purpose"></a>

## How it fits into Paseo

Select **Antigravity Pro** in Paseo to run `paseo-agy-acp`. It works alongside Paseo's built-in **Antigravity** provider (`antigravity`), which drives the host's `agy` CLI; `paseo-agy-acp` instead runs the standalone `agy_acp_server` kernel directly.

Google's kernel handles authentication, models, tools, retries, and conversation history. The adapter passes Paseo's working directory, background instructions, and skills to the kernel, then relays replies, permission prompts, and errors. This is a community project; Google's kernel is downloaded separately.

<a name="run-multiple-antigravity-instances-in-paseo"></a>

### Run multiple Antigravity accounts in one Paseo

If you have more than one Antigravity subscription account, you can run simultaneous sessions in the same Paseo instance—for example, coding in a Pro session while running reviews in a Max session. Pick the account's provider when starting a session instead of signing out and back in.

Install the adapter and Google kernel once, then register a separate provider for each account. Paseo launches each agent with that provider's own `GEMINI_HOME`, keeping login credentials, settings, and conversation history isolated.

![Antigravity Pro and Antigravity Max listed as separate Providers in Paseo](./docs/images/paseo-antigravity-pro-max.png)

Each instance signs in through Google's standalone ACP kernel. A session stays with the account you chose when you started it, and model requests do not require a reverse proxy. Separate directories help keep credentials and conversation history from getting mixed up. Google still determines each account's capabilities and limits. See the [two-provider example](#provider-instance-setup) to set this up.

<!-- readme:value -->
## Why use paseo-agy-acp?

The adapter uses the official 1.5.2 kernel's modes, retries, and cancellation while keeping the real client identity. Rule files, path policies, enterprise quota display, and license locations stay inside the kernel. On managed Linux x86_64 installs, the compatibility layer also restores supported models offered by the account, exposes skills through tools, and observes kernel events.

What stands out in daily use:

- Connects directly to Google's standalone ACP kernel independently of any local `agy` CLI installation.
- On managed Linux x86_64, can show a kernel-scheduled retry or an observed HTTP 503 while the turn keeps running.
- Reports `max_tokens`, `max_turn_requests`, and `refusal` as failures instead of silently marking the turn complete.
- Preserves concrete model choices. The managed compatibility layer exposes built-in skills through tools without writing skill files into your workspace automatically.

### Capability comparison

#### Comparison baseline

- **Built-in Antigravity:** [Paseo `0.18.1`](https://github.com/getpaseo/paseo/releases/tag/v0.18.1) + [Google Antigravity CLI (`agy`) `1.5.18`](https://github.com/google-antigravity/antigravity-cli/releases/tag/1.5.18), launched as `agy acp`.
- **Antigravity Pro:** the same Paseo `0.18.1` + [`paseo-agy-acp` `2.11.1`](https://github.com/tiezbro/paseo-agy-acp/releases/tag/v2.11.1) and its `2.11.1` companion plugin + Google's standalone ACP kernel `1.5.2` (`agy_acp_server`).

`agy` and `agy_acp_server` are separate Google distributions with independent version numbers. Linux x86_64 managed compatibility features are marked separately. The comparison is based on the released code, documentation and linked checks; it is not a full live comparison on the same account.

| Capability | Paseo built-in Antigravity | Antigravity Pro (paseo-agy-acp) |
| --- | --- | --- |
| Startup and installation | The provider ships with Paseo and starts the separately installed official `agy acp`; Paseo 0.18.1 requires CLI 1.5.1 or later. | Paseo starts the adapter, which starts the standalone `agy_acp_server`. The adapter supports `--doctor`, managed preparation, and an explicit kernel path. The adapter, plugin and kernel have separate lifecycles. |
| Google sign-in and storage | Uses the CLI's sign-in; SSH and non-SSH runs may read different credentials. | `--login` handles personal OAuth for the standalone kernel. It has a separate credential and session store, normally under `~/.gemini/antigravity-acp`. |
| Unattended authentication | Paseo documents API-key or Agent Platform authentication for unattended or scheduled runs. | The bundled `--login` handles personal OAuth only. An equivalent API-key or Agent Platform setup is not verified here. Permission settings do not change Google's account rules. |
| Model catalog | Uses the models that `agy` advertises over ACP for the signed-in account. | Uses the standalone kernel's catalog. On managed Linux x86_64, the compatibility layer restores supported Claude/GPT entries the account offers and keeps upstream disabled-model checks. The two catalogs were not compared on the same account. |
| Model cache and refresh | On 0.18.1, Paseo caches the catalog across restarts and refreshes on demand instead of polling in the background. | The bundled plugin uses the same on-demand ACP SDK catalog policy on 0.18.1. |
| Thinking levels | Discovers each model's own advertised levels; it does not apply the default model's levels to every model. | Forwards native levels, including Extra High where offered. The bundled plugin does not opt into the built-in provider's per-model catalog probing. |
| Grouped model display and fixed effort | Uses the SDK's model and thinking controls. A model with no advertised thinking levels need not offer a selector. | Preserves grouped `configOptions` on the wire, but the 0.18.1 plugin SDK flattens its select options. The fixed-effort display shim checks for `Paseo`; the 0.18.1 plugin host sends `paseo`, so the shim does not activate on this path. It never changes native effort. |
| Permission modes | Exposes CLI modes including Default, Accept edits and Plan, plus Paseo's default Full access, which can auto-select Allow once on eligible requests. CLI policy still applies. | The kernel supplies Default, Auto Edit and YOLO. YOLO is a kernel mode; `/plan` is a command. Neither is the built-in provider's Full access mode. |
| Approval and cancellation of questions | Relays tool approvals to Paseo. Stopping a turn cleans up outstanding approvals. | Relays the kernel's permission options. The 1.5.2 kernel handles cancellation of unanswered requests; YOLO does not by itself answer a choice that still reaches the client. Native question-form parity is not verified. |
| Workspace trust and hooks | Has a general ACP permission interface; the workspace-trust and hook flows were not verified separately. | Kernel trust prompts can travel through the regular permission channel. Equivalent presentation in Paseo 0.18.1 was not verified separately. |
| Session list and import | Lists and imports saved CLI conversations; the upstream migration tested import using the real CLI. | Forwards `session/list`; the plugin SDK can list and import when the kernel advertises it. CLI and standalone histories are separate; cross-provider import was not verified. |
| Cold reopen and history | Loads saved sessions with `session/load`; includes compatibility for saved conversation IDs from the old provider and a 200 ms quiet window for late replay events. | The plugin SDK uses `session/load`, without the built-in provider's extra replay window. The adapter can relay a client's resume request, but that is not a separate restore path in this SDK. |
| Stop and recovery | Sends ACP cancellation, with special handling for tools that keep running after the CLI's response. | Sends ACP cancellation, normalizes a locally cancelled `end_turn` to `cancelled`, and closes the connection after 30 seconds by default if an already dispatched prompt does not acknowledge cancellation. |
| Follow-ups and concurrency | Has a dedicated follow-up path around deferred turns with running tools and recurring schedules. | The adapter rejects overlapping prompts within one session and does not impose a global queue between sessions. The plugin does not opt into the built-in provider's deferred-turn handling. |
| Working directory and extra roots | The SDK sends `cwd`; its standard session request does not send `additionalDirectories`. | Falls back to `PASEO_AGENT_CWD` when no working directory is supplied. Can relay `additionalDirectories` received over ACP; the bundled plugin still uses the same SDK. |
| Background instructions | Uses a native session-open append when the CLI advertises that capability. | Defaults to prepending the daemon note to each prompt. With `PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT=1` and kernel support, it appends at session open instead. |
| Slash commands and skills | Shows CLI-advertised commands and skills, classifies them for the menu, and waits for the initial list. | Keeps kernel-advertised commands and adds discoverable local skills, including configured Paseo, Agents, Codex, Claude and Gemini roots. Kernel names win on collision. Provides session tools to list and read skills; managed Linux x86_64 also exposes built-in skills through tools without automatically writing their files into the workspace. |
| Pictures and other attachments | The SDK sends images as ACP image blocks. Other input block types are converted to text by this SDK. | Same Paseo SDK limit. A direct ACP client can send native resource blocks for the adapter to relay; an uploaded file is not proof of native PDF or audio support in Paseo. |
| MCP | Passes the agent's configured MCP servers to `agy`; upstream tested a real stdio tool and its approval. | Accepts configured MCP servers, preserves stdio, normalizes headers and routes HTTP/SSE URLs through a local protocol bridge. Remote-server parity was not verified. |
| Streaming and tool cards | Separates replies and reported thoughts, and has CLI-specific mappings for shell output, exit codes, files, search and MCP. | Relays replies, reported thoughts and tool events. The bundled plugin uses generic ACP tool cards rather than the built-in provider's CLI-specific mappings. |
| Context and token counts | The shared SDK reads reported token counts and context-window usage when supplied. | The same SDK consumes the kernel's usage fields. These are per-session metrics, separate from remaining account quota. |
| Paseo Usage quota card | Removed in Paseo 0.17.6; absent in the 0.18.1 baseline. | Removed from the bundled plugin in 2.11.1. Upgrading only the CLI does not remove a previously installed 2.11.0 plugin's background source. |
| Manual account commands | The official `agy` terminal has its own `/usage` and sign-in controls. The ACP menu only shows commands advertised by `agy`. | The standalone kernel's `/usage` and `/logout` are separate from the removed card; a prepended daemon note can keep them from being recognized as standalone commands. The adapter's `--usage` remains for compatibility; consumer OAuth users should use Google's official quota interface. |
| Incomplete turn reasons | In the shared SDK's ordinary prompt path, a successful response with `max_tokens`, `max_turn_requests` or `refusal` is marked complete; an ACP error is marked failed. | Turns those reasons into ACP errors and keeps the original value in `error.data.stopReason`. |
| Empty completion | No equivalent blank-success check was found in the built-in provider or its ordinary prompt path. | Rejects a successful end when no visible reply or tool activity was observed. |
| Retries, HTTP 503 and terminal failures | Uses the status and errors `agy` sends through ACP; no equivalent kernel-event observer is configured. | Managed Linux x86_64 can show a kernel-scheduled retry or an observed HTTP error such as 503 without ending the turn. An HTTP error alone is not a retry. The observer can also correct some failures reported as `end_turn`. |
| System envelopes and carousel text | No equivalent envelope or carousel conversion was found in the built-in adapter. | Converts `SYSTEM_MESSAGE` envelopes and carousel formatting into readable ACP text. A dedicated system card is not verified in the bundled plugin's Paseo path. |
| Rules and path policy | The provider does not implement Google rule or path policy itself; equivalent behavior for `GEMINI.md`, `AGENTS.md`, `.aiexclude` and administrator rules was not verified. | The standalone 1.5.2 kernel owns rule discovery and path enforcement; the adapter forwards resulting tool errors. |
| Enterprise policy and license locations | Provider documentation describes Agent Platform authentication; license-region fallback and full enterprise policy behavior were not verified. | The standalone kernel owns enterprise policy and license locations where available; the bundled sign-in command is still personal OAuth only. |

Sources: [Paseo provider documentation](https://github.com/getpaseo/paseo/blob/v0.18.1/public-docs/supported-providers/antigravity.md), [built-in ACP migration and live checks](https://github.com/getpaseo/paseo/pull/10193), [Paseo ACP SDK](https://github.com/getpaseo/paseo/blob/v0.18.1/packages/plugin/src/server/acp-internal/connection.ts), [Paseo plugin client identity](https://github.com/getpaseo/paseo/blob/v0.18.1/packages/server/src/server/agent/plugin-provider.ts#L94-L104), [Pro plugin registration](https://github.com/tiezbro/paseo-agy-acp/blob/v2.11.1/plugins/paseo-agy-acp/index.server.ts), [Pro fixed-effort implementation](https://github.com/tiezbro/paseo-agy-acp/blob/v2.11.1/ACP%20Connector/official-kernel/fixed-model-effort.ts), [Pro ACP relay and turn outcomes](https://github.com/tiezbro/paseo-agy-acp/blob/v2.11.1/ACP%20Connector/official-kernel/proxy.ts), and [quota removal and upgrade notes](docs/operations/paseo-quota.md). The [official 1.5.0 capability catalog](docs/research/2026-11-19-official-capability-catalog.md) is historical evidence for the older standalone kernel.

<!-- readme:architecture -->
## Architecture

```text
Paseo → ACP / NDJSON → paseo-agy-acp → agy_acp_server 1.5.2 → Google
```

Each adapter process spawns one kernel child process. Managed installation verifies Google's original download and, on Linux x86_64, attaches a kernel event observer in a separate compatibility runtime. You can also connect directly to an unmodified official executable, in which case retry, HTTP, and terminal-failure notices depend on the signals that executable supplies.

Session history is stored by the kernel; the adapter has no scheduling database or runtime npm dependencies. New sessions on a connection open sequentially so early command menus bind to the right workspace, while prompts across different sessions run concurrently.

<!-- readme:requirements -->
## Requirements

- Node.js 22 or later, and Paseo with custom ACP provider support.
- A Google account authorized for the official Antigravity service.
- A non-root user to run the managed Linux x86_64 wrapper.

<!-- readme:quickstart -->
## Try it

Install the published package on the host running the Paseo daemon. To build the same tarball from source, check out the matching release tag first, then follow the Development section.

```bash
npm install --global ./paseo-agy-acp-2.13.0.tgz
paseo-agy-acp --doctor
paseo-agy-acp --prepare-kernel
paseo-agy-acp --login
```

`--doctor` checks the local installation, `--prepare-kernel` downloads the pinned kernel when needed, and `--login` signs in via personal Google OAuth. On a headless host, authorize in a browser on another device and paste the localhost callback URL back into the login terminal on the daemon host.

Merge the example below into `agents.providers` in `~/.paseo/config.json`. If the daemon cannot find the executable on its `PATH`, use its absolute path in `command`.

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

Changes apply to newly launched agents. Select **Antigravity Pro** when creating a session in Paseo.

### Register the provider with the optional Paseo plugin

On Paseo 0.17.4 or later, the companion plugin can register the `paseo-agy-acp` provider.

1. On the Paseo daemon host, install the adapter and prepare the kernel if needed. Reuse your existing ACP sign-in or run `paseo-agy-acp --login` for a new account.

   ```bash
   npm install --global paseo-agy-acp@2.13.0
   paseo-agy-acp --prepare-kernel
   ```

2. If you want the companion plugin to register the provider, turn on **Enable plugins** under **Settings → Plugins** for the target daemon, then install the plugin from the same npm release.

   ```bash
   paseo plugin install npm:paseo-agy-acp@2.13.0:plugins/paseo-agy-acp
   ```

3. If you already have an `agents.providers["paseo-agy-acp"]` entry in `~/.paseo/config.json`, remove its `extends` and `kind` fields so the plugin registers the provider. Keep any existing `command`, `env`, and other overrides. Here is a minimal example for overriding the plugin's provider settings. If your daemon cannot find `paseo-agy-acp` on its `PATH`, set `command` to the absolute path of the installed executable.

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

   If the daemon can find the adapter on its `PATH` and you have no overrides, the plugin's defaults are enough.

4. Reload the configuration and check that the plugin is `running`.

   ```bash
   paseo reload --json
   paseo plugin ls paseo-agy-acp --json
   ```

Upgrade the adapter and plugin together.

<!-- readme:configuration -->
## Configuration

| Environment variable | Purpose |
| --- | --- |
| `PASEO_AGY_ACP_OFFICIAL_BIN` | Absolute path to an existing kernel or wrapper. Leave unset for managed installation. |
| `GEMINI_HOME` | Provider-specific home directory holding the adapter's ACP protocol config and Google's kernel settings and state. |
| `PASEO_HOME` | Paseo daemon data directory (default: `~/.paseo`). |
| `PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT` | Set to `1` to use session-level background instructions when advertised by the kernel. |
| `AGY_ACP_DIAGNOSTICS` | Set to `1` to log stage timings to stderr (omits prompt text and credentials). |
| `AGY_ACP_CANCEL_TIMEOUT_MS` | Cancellation acknowledgement timeout in milliseconds; positive integer (default: `30000`). |
| `PASEO_AGY_ACP_PROXY_URL` | Optional static proxy for this provider's ACP kernel: `http://`, `https://`, `socks5://`, or `socks5h://`. |

- **Modes and permissions:** Supported mode IDs are `default`, `auto_edit`, and `yolo`. Existing configs using `accept-edits` (`auto_edit`) or `dangerously-skip-permissions` (`yolo`) continue to work; unknown modes are validated by the kernel. Use `/plan` in chat to request a plan. Permission prompts remain open until answered or cancelled.
- **Skill discovery:** Scans configured directories, workspace roots, global Gemini/Agents/Codex roots, and Paseo compatibility directories, with workspace skills overriding global skills of the same name. Setting `user-invocable: false` hides a skill from the slash menu. The session's read-only `paseo_skills` MCP server only reads discovered skill directories, up to 1 MiB per file.

<a name="provider-instance-setup"></a>

### Register separate Antigravity instances

Merge the snippet below into Paseo's `~/.paseo/config.json`, replacing `/home/your-user` with the home directory of the user running the Paseo daemon:

- Give each instance its own provider ID and `env.GEMINI_HOME`. If you already have a provider entry, update its `env.GEMINI_HOME` in place and keep its existing ID, `command`, and other settings instead of registering a duplicate.
- Point `GEMINI_HOME` at the provider directory itself—both the adapter and the kernel append `antigravity-acp/` automatically.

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

For new accounts, run the commands below as the daemon user—completing each Google sign-in with the matching account—and reload Paseo. If you have an existing login or conversation history to keep, follow the migration steps below before changing `GEMINI_HOME`.

```bash
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Pro" paseo-agy-acp --login
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Max" paseo-agy-acp --login
paseo reload --json
```

### Configure the ACP protocol for each instance

> **Version requirement:** Per-provider `config.json` support starts in `2.13.0`.

Each provider's `antigravity-acp/` directory separates files by owner:

```text
~/.paseo-agy-acp/<Provider Name>/antigravity-acp/
├── config.json       # Protocol settings read by paseo-agy-acp
├── settings.json     # Settings read by Google's ACP kernel
└── acp_token.json    # Personal OAuth credentials managed by Google's ACP kernel
```

**Example: keep an orchestrated session single-agent.** When an outer orchestrator already splits and delegates work, you may want Antigravity Pro to stay in its main session instead of spawning nested subagents. Create `~/.paseo-agy-acp/Antigravity Pro/antigravity-acp/config.json` with:

```json
{ "disableSubagents": true }
```

How it behaves:

- **Effect:** Picked up when a new agent process starts. On `session/new`, `session/load`, and `session/resume`, the adapter adds Google's built-in `start_subagent` tool to the blocklist—which also disables the built-in browser subagent—while preserving any other tool restrictions.
- **Scope:** Applies only to that provider. It leaves other providers (for instance, omit Max's file to keep its default tools), the outer orchestrator, and the standalone Antigravity CLI's Swarm settings untouched (CLI Swarm is managed separately).
- **Schema and validation:** `disableSubagents` is the **only** supported key, and its value must be a JSON boolean (`true` or `false`). Unknown keys or invalid JSON fail fast and prevent the adapter from starting.
- **Defaults and turning it off:** Unset `GEMINI_HOME`, a missing file, or `false` leaves the kernel's tool policy unchanged. After turning the switch off, start a fresh session to get default behavior—older sessions can retain the tool restriction they previously saved.

See the [config reader](./ACP%20Connector/official-kernel/protocol-config.ts) and [isolation tests](./tests/provider-protocol-config.test.ts) for details.

#### Other options supported by Google's ACP kernel

The five Antigravity-specific session fields below travel under `params._meta.antigravity` on `session/new`, `session/load`, or `session/resume`. **They must be sent by an ACP client and cannot be written into `config.json` or Paseo's provider registration.**

| Session field | Value and behavior |
| --- | --- |
| `enabledTools` | Built-in tool names as an array or comma-separated string. Tools outside this allowlist are disabled; `[]` disables all built-in tools. |
| `disabledTools` | Built-in tool names as an array or comma-separated string. Removes listed tools even if they also appear in `enabledTools`; does not filter MCP tools. |
| `eagerMcpServers` | MCP server names as an array or comma-separated string. Loads tools from the named servers eagerly; does not register those servers. |
| `mcpMaxOutputBytes` | Positive integer (bytes) capping MCP tool output passed to the harness; omit to use the harness default. |
| `systemPrompt.append` | Nonempty string inside the `systemPrompt` object. Appends background instructions without replacing the kernel's own system prompt. |

Key rules when sending these fields:

- Use exact built-in tool names such as `run_command` and `start_subagent`. The kernel still accepts the two tool lists under the legacy `_meta.agy` namespace, with matching `_meta.antigravity` keys taking precedence.
- On `session/load` or `session/resume`, omit both tool lists to keep the saved filter; sending either list—including an empty list—replaces the saved filter.
- Resend any desired MCP options and appended system instructions on load or resume.

For example, a custom ACP client can disable the built-in command tool for a review session, cap MCP output size, and append reporting instructions in a single request:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "session/new",
  "params": {
    "cwd": "/absolute/path/to/project",
    "mcpServers": [],
    "_meta": {
      "antigravity": {
        "disabledTools": ["run_command"],
        "mcpMaxOutputBytes": 8192,
        "systemPrompt": { "append": "Report changed files and the checks you ran." }
      }
    }
  }
}
```

Other settings use their own protocol fields outside `_meta.antigravity`:

| Where | What it controls |
| --- | --- |
| Session request: `cwd`, `additionalDirectories`, `mcpServers` | Primary working directory, extra workspace roots, and MCP connections. On load or resume, send the full list of extra roots you want active. |
| Single `mcpServers` entry: `_meta.antigravity.forceAllToolsEager: true` | Eager tool loading for that server when the client can attach metadata to an MCP entry; ACP v1 clients can use session-level `eagerMcpServers` instead. |
| Active session: `session/set_config_option` | Selects `model`, `thinking_level`, or `mode` from the choices the kernel advertises in `configOptions`. Available models and thinking levels depend on the account and chosen model. |

Context window size is determined by the selected model and is not a writable session option in this kernel. Client capabilities and sign-in are negotiated through their own ACP flows, and Google's own settings remain in `settings.json`.

Source: [Google's unmodified ACP kernel 1.5.2](https://dl.google.com/agy-extensions/releases/linux/agy-acp-server-1.5.2-linux-x86_64.zip), package `acp_server`: `request_meta.py`, `tool_filter.py`, `mcp_servers.py`, `system_prompt.py`, `config_options.py`, and the `new_session`, `_restore_session`, and `set_config_option` handlers in `server.py`. These tables describe what custom clients can send; Paseo's UI may not expose every option.

### Migrate an existing installation

Upgrading never moves files automatically. If you only want to add `config.json`, you do not need to reinstall or sign in again. Pick whichever approach fits your setup:

#### Option 1: Keep your current directory

Keep the provider's existing `GEMINI_HOME` and create `antigravity-acp/config.json` inside it.

If the provider previously relied on the implicit default directory (without `GEMINI_HOME` set), set its `GEMINI_HOME` explicitly to the daemon user's absolute `~/.gemini` path so the adapter reads the file.

#### Option 2: Move manually to the standard layout

1. Stop active sessions for the provider you are moving, and back up both its Paseo provider entry and its current state directory.
2. On the daemon host, create a private `~/.paseo-agy-acp/<Provider Name>/` directory and copy the entire existing `antigravity-acp/` directory into it (settings, credentials, and conversation files). Keep permissions private and leave the old directory intact. If that provider also relies on root-level `settings.json` or skills under `config/` in the old home, copy those separately.
3. Update the provider's `env.GEMINI_HOME` to the new parent directory, reload Paseo, and open a fresh session to check the account, available models, and settings (plus existing history if you copied it).
4. Repeat one provider at a time using each provider's own source directory. If two providers previously shared one home, copying it twice duplicates the same login and history—create an empty directory and sign in separately for the second account. To roll back, switch `GEMINI_HOME` back to the old path.

### Set a separate proxy for Pro and Max

In `agents.providers`, find the two existing provider entries by their actual IDs. Keep each provider's existing command and login directory, and add this field to its own `env`:

| Provider | Field in its own `env` | Example |
| --- | --- | --- |
| Antigravity Pro | `PASEO_AGY_ACP_PROXY_URL` | `http://pro-proxy.example:8080` |
| Antigravity Max | `PASEO_AGY_ACP_PROXY_URL` | `socks5h://max-proxy.example:1080` |

With this setting, the adapter sets both cases of `HTTP_PROXY` and `HTTPS_PROXY` for the kernel. It combines existing `NO_PROXY` and `no_proxy` entries and adds `localhost`, `127.0.0.1`, and `::1` for local MCP. Remove `*` or a destination hostname from the bypass list if you want that destination to use the proxy. When unset, the adapter passes the existing environment through unchanged. Reload Paseo's configuration and start a new agent to apply the change.

For manual login on the daemon host, set the same proxy and the provider's existing login directory (for example, `GEMINI_HOME` if that's how it is configured) in the terminal, then run `paseo-agy-acp --login`. This setting also applies to the kernel used by `--usage`. The browser's Google authorization page, kernel preparation downloads, and other applications use their own network settings. Use `socks5h://` for proxy-side DNS on clients that distinguish it from `socks5://`.

From each provider's matching environment on the daemon host, run `paseo-agy-acp --check-egress` (requires curl). It sends one HTTPS request to `https://api.ipify.org/` and prints only the observed IPv4 or IPv6 address. To use your own service that returns a plain IP, pass its HTTPS URL after the flag. The check respects the bypass list and verifies the route to that service. To verify model traffic, start one new session per provider and match each request against the intended proxy's connection logs. Keep proxy credentials in private configuration and out of command arguments, shared logs, and screenshots.

<!-- readme:operations -->
## Operations and verification

When migrating from a version with global queueing, remove `AGY_ACP_ADMISSION_*` and `AGY_ACP_STATE_DIR`. Existing ledger files remain on disk unread, and the `agy-acp-prepare-state` command has been removed. Account quota, upstream 429/502/503 responses, and generation latency remain controlled by the upstream service.

Upgrading from 2.9.2 to 2.10.0 replaces managed kernel 1.5.0 with 1.5.2; 1.5.0 compatibility receipts cannot be reused. After upgrading or rebuilding, run `paseo-agy-acp --prepare-kernel` in a terminal and wait for completion before running provider diagnostics (from a source checkout, run `node "dist/ACP Connector/main.js" --prepare-kernel`). Initial preparation can take several minutes and exceed Paseo's 20-second diagnostic initialization timeout. Already running sessions continue using their loaded kernel.

The adapter sends grouped `configOptions` and omits the legacy flat `models` catalog. This describes the ACP response; Paseo 0.18.1’s plugin SDK flattens the choices. Models with native tiers, including Gemini and Claude 5.5 when offered by the account, use the levels reported by the kernel. Gemini 4 Neon and Hydrogen’s Extra High is passed through unchanged. The fixed-effort shim was tested with an older client path; see the comparison above for its behavior with the 0.18.1 plugin. Managed Linux x86_64 also restores supported third-party entries from the upstream account catalog without changing client identity. Cached kernels are reused only when both the compatibility module and patch recipe match. Model availability still follows the upstream account catalog.

- [Migrate from the old queue](docs/operations/admission.md)
- [Verify the lightweight adapter](docs/operations/lightweight-adapter.md)
- [Operate the kernel wrapper](docs/operations/official-kernel-compat-runbook.md)
- [Verify with a Paseo client](docs/operations/paseo-adapter-verification.md)
- [Verify grouped models with a live account](docs/operations/2026-11-22-grouped-model-acceptance.md)
- [Verify across hosts](docs/operations/paseo-cross-host-e2e.md)
- [Publish to npm](docs/operations/npm-publishing.md)
- [Release, install and update the companion plugin](docs/operations/plugin-releases.md)

Version 2.11.1 removed the Antigravity ACP card from Paseo **Usage**. If you installed the 2.11.0 plugin, update the plugin as well as the adapter to remove the old usage source. [Upgrade guide](docs/operations/paseo-quota.md#已安装-2110-用户的升级步骤)

<!-- readme:development -->
## Development

From the source root, install development dependencies, build the adapter, and pack the npm tarball used in the quickstart:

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

Client tests run against the locked Paseo fixtures from the verification guide and a simulated kernel. To compare the official kernel and adapter using a real account, run the standalone probe:

```bash
node scripts/compare-kernel.mjs --run --kernel /absolute/path/agy_acp_server.par --concurrency 4 --groups native,adapter
```

Both groups use the same model and consume quota from the active account. The probe denies tool permissions, stops on unexpected results, and cleans up its processes. Reports record timings and status only, omitting model output and raw errors. Historical evidence is in `docs/research/` and `docs/design/`.

<!-- readme:license -->
## License

[Apache-2.0](./LICENSE)
