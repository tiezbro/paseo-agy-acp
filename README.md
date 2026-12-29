# paseo-agy-acp

[![License](https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square)](./LICENSE)
[![Version](https://img.shields.io/github/v/release/tiezbro/paseo-agy-acp?label=version&style=flat-square)](https://github.com/tiezbro/paseo-agy-acp/releases/latest)
[![npm](https://img.shields.io/npm/v/paseo-agy-acp?style=flat-square)](https://www.npmjs.com/package/paseo-agy-acp)
[![Node](https://img.shields.io/badge/node-%3E%3D22-brightgreen?style=flat-square)](./package.json)
[![ACP](https://img.shields.io/badge/ACP-NDJSON%20v1-8A2BE2?style=flat-square)](https://agentclientprotocol.com)
[![Paseo: Multi-account](https://img.shields.io/badge/Paseo-Multi--account-2ea44f?style=flat-square)](#provider-instance-setup)

[English](./README.md) | [中文](./README.zh-CN.md) | [Changelog](./CHANGELOG.md)

`paseo-agy-acp` connects Paseo and MAACS (`v2.15.0+`) to Google's official Antigravity ACP kernel (`antigravity-cli`) with **mandatory 4-layer multi-account anti-correlation isolation**, **`--doctor` integrity & isolation auditing**, **MAACS/Paseo dual-read & strict skill isolation**, and **zero changes to Paseo itself**. The [latest release (`3.2.0`)](https://github.com/tiezbro/paseo-agy-acp/releases/tag/v3.2.0) pins [ACP Registry `antigravity-acp` `1.6.2`](https://github.com/tiezbro/paseo-agy-acp/blob/v3.2.0/ACP%20Connector/official-kernel/ensure-managed-kernel.ts#L9) as a SHA-256 verified single Go binary across 6 platforms—no Python runtime, no `.par` patching, and zero runtime npm dependencies.

<!-- readme:positioning -->
<a name="purpose"></a>

## How it fits into Paseo

Select **Antigravity Pro** in Paseo to run `paseo-agy-acp`. It runs side by side with Paseo's built-in **Antigravity** provider (`antigravity`), which drives the host's `agy` CLI; `paseo-agy-acp` always downloads, SHA-256 verifies, and launches its own pinned managed `1.6.2` binary under `~/.local/opt/antigravity-cli-1.6.2/` with strict per-account isolation.

Google's `1.6.2` kernel handles authentication, models, server-configured default thinking levels, tools, sandboxing, retries, `usage_update` metrics, in-session `/usage`, and conversation history. The adapter enforces 4-layer multi-account isolation, defaults to unattended `--dangerously-skip-permissions` out of the box (overridable per provider), forwards Paseo's working directory, native system instructions, eager local skills, and MCP bridges, and relays replies, `session/fork`, and errors cleanly. This is a community project; Google's official binary is downloaded separately on demand.

<a name="run-multiple-antigravity-instances-in-paseo"></a>

### Highlight: Mandatory 4-Layer Multi-Account Anti-Correlation Isolation + `--doctor` Audit

Running multiple Antigravity subscription accounts (such as Pro + Max) on one host fails or cross-contaminates easily when processes share `~/.gemini`, desktop keyrings, `installation_id`, or egress IPs. In `3.0.0`, every `paseo-agy-acp` runtime and `--login` invocation enforces **4 non-bypassable isolation layers**:

| Layer | What it enforces | Risk prevented |
| --- | --- | --- |
| **1. Directory & telemetry isolation** | Always translates `GEMINI_HOME` into `--gemini-dir <abs>` + validated single-segment `--app-data-dir` (default `antigravity-cli`) and passes `--disable-telemetry` by default. | Prevents multiple accounts from sharing `~/.gemini`, conversation DBs, caches, or telemetry correlation. |
| **2. Independent device identity** | Pre-creates `<GEMINI_HOME>` and `<GEMINI_HOME>/<appDataDir>` with owner-only `0700` permissions on POSIX without copying host state, and proactively tightens existing `mcp_config.json` to `0600`. | Ensures every account mints its own independent `installation_id` / `installation_uuid` and protects MCP secrets. |
| **3. Desktop keyring isolation** | Strips Linux desktop keyring env vars (`DBUS_SESSION_BUS_ADDRESS`, `GNOME_KEYRING_CONTROL`, `GNOME_KEYRING_PID`, `KWALLET_FOLDER`) from both kernel and `--login` processes. | Forces OAuth tokens strictly into `<GEMINI_HOME>/<appDataDir>/antigravity-oauth-token` (`0600`) instead of colliding in a shared system SecretService / KWallet. |
| **4. Independent proxy egress** | Per-provider `PASEO_AGY_ACP_PROXY_URL` injects `HTTP_PROXY` / `HTTPS_PROXY` into kernel and `--login` while preserving `localhost,127.0.0.1,::1` in `NO_PROXY`, verified by `--check-egress`. | Separates outbound network egress per account without breaking local loopback MCP servers. |

```mermaid
flowchart TB
  Paseo["Paseo Daemon"]

  subgraph HostShared["Host Shared State (Never Touched)"]
    HostGemini["Host ~/.gemini"]
    HostKeyring["Linux SecretService / KWallet"]
  end

  subgraph AccountA["Provider 1: Antigravity Pro"]
    A1["L1 Dir & Telemetry: --gemini-dir Pro, --app-data-dir, --disable-telemetry"]
    A2["L2 Identity & Perms: 0700 dir, own installation_id, 0600 mcp_config.json"]
    A3["L3 Keyring Strip: DBUS / GNOME / KWALLET removed -> oauth-token 0600"]
    A4["L4 Proxy Egress: Proxy A + NO_PROXY loopback"]
    A1 --> A2 --> A3 --> A4
  end

  subgraph AccountB["Provider 2: Antigravity Max"]
    B1["L1 Dir & Telemetry: --gemini-dir Max, --app-data-dir, --disable-telemetry"]
    B2["L2 Identity & Perms: 0700 dir, own installation_id, 0600 mcp_config.json"]
    B3["L3 Keyring Strip: DBUS / GNOME / KWALLET removed -> oauth-token 0600"]
    B4["L4 Proxy Egress: Proxy B + NO_PROXY loopback"]
    B1 --> B2 --> B3 --> B4
  end

  Doctor["paseo-agy-acp --doctor (SHA-256 + 4-Layer Audit)"]
  Google["Google Antigravity API"]

  Paseo --> A1
  Paseo --> B1
  A4 --> Google
  B4 --> Google
  A3 -. "Isolated from" .- HostKeyring
  B3 -. "Isolated from" .- HostKeyring
  A1 -. "Isolated from" .- HostGemini
  B1 -. "Isolated from" .- HostGemini
  Doctor -. "Audits per GEMINI_HOME" .-> AccountA
  Doctor -. "Audits per GEMINI_HOME" .-> AccountB
```

Run `GEMINI_HOME=<provider-dir> paseo-agy-acp --doctor` for a one-command **integrity & isolation audit**: it verifies the pinned `1.6.2` binary SHA-256 receipt (`checksumVerified: true`), confirms active 4-layer isolation (`isolation.isolated: true`, `keyringIsolated: true`, `disableTelemetry: true`), checks whether `installation_id` has been minted, and audits non-empty `config/mcp_config.json` for `0600` permissions (`mcpConfigPermissionsOk: true`).

![Antigravity Pro and Antigravity Max listed as separate Providers in Paseo](./docs/images/paseo-antigravity-pro-max.png)

A session stays bound to the account you chose when you started it, and model requests do not require a reverse proxy. Google still determines each account's capabilities and limits. See the [two-provider example](#provider-instance-setup) to set this up.

<!-- readme:value -->
## What's new in v3.1.0

`paseo-agy-acp` `3.1.0` upgrades the pinned official Go single-binary kernel from `1.5.29` to ACP Registry **`1.6.2`** (`antigravity acp --process-per-session`) with zero `.par` patching, zero payload mutation, and seamless auto-upgrade from previous managed `1.5.29` installs:

- **Pinned 6-platform Go binary (`1.6.2`):** Managed downloads for Linux (`x64`, `arm64`), macOS (`x64`, `arm64`), and Windows (`x64`, `arm64`) under `~/.local/opt/antigravity-cli-1.6.2/`—seconds to prepare, immune to host `agy` drift, with PID 1 container worker-exit fixes (`1.6.1`).
- **Native in-session `/usage` command & `usage_update` metrics:** `1.6.2` advertises `/usage` over `available_commands_update` (returning live session context usage, cumulative tokens including resumed/forked history, and refreshed account quota without a model call) alongside zero-mutation `usage_update` pass-through into Paseo 0.18.1+.
- **Mandatory 4-layer multi-account isolation, kernel credential blocks & `--doctor` audit:** Directory/telemetry isolation, `0700` fresh `installation_id`, Linux desktop keyring stripping, per-provider proxy egress, `1.6.0+` unconditional kernel blocks preventing agent tools/sandboxes from reading OAuth credentials, SHA-256 binary receipt verification, and `mcp_config.json` `0600` enforcement.
- **64 MiB multimodal media & stronger media validation:** Personal Google Account Gemini turns now hold up to **64 MiB** of encoded media (up from `24 MiB`), reject zero-duration MP4/MOV attachments up front, restore PDF validation, and degrade unreadable legacy media references cleanly.
- **Smarter `1.6.2` sessions, permissions & thinking defaults:** Respects `settings.json` `allow`/`deny`/`ask` rules (`ask` always wins over `allow`), retries transient Auto-mode safety reviews and skips review when explicit rules/sandboxes already decide, honors server-configured default reasoning effort per model family, lets personal Gemini subagents run on any enabled Gemini model, fixes `session/load`/`resume` `cwd` switching and `session/list` `cwd` filtering, and prevents hangs on clean stream close or auth rebinds.
- **Skill compaction retention & leaner `read_file` output:** Context compaction reminds the agent to re-read already-loaded skills in long sessions, built-in skills no longer consume the 20k-token user customization budget, and `read_file` omits `<line>:` prefixes by default to save tokens.
- **Unattended ready out of the box (`dangerouslySkipPermissions: true` by default):** Immediately passes `--dangerously-skip-permissions` and marks execution modes `"paseo.dev/unattended": true` with clear Turbo labels while keeping `plan` non-unattended; opt out per account by setting `{ "dangerouslySkipPermissions": false }` in `<GEMINI_HOME>/paseo-agy-acp.json`.
- **Native `session/fork`, system prompt append & eager skills/MCP:** Full ACP session forking with parent `cwd` fallback and per-fork `paseo_skills` tokens, default `_meta.antigravity.systemPrompt.append`, `antigravity/alwaysLoad: true` eager skills, HTTP/SSE MCP bridging, declarative per-provider JSON config, headless `--login`, and POSIX process-group cleanup.

### Capability comparison

#### Comparison baseline

- **Built-in Antigravity:** [Paseo `0.18.1`](https://github.com/getpaseo/paseo/releases/tag/v0.18.1) + host `agy` CLI (`agy acp`).
- **Antigravity Pro (`3.1.0`):** Paseo `0.18.1` + [`paseo-agy-acp` `3.1.0`](https://github.com/tiezbro/paseo-agy-acp/releases/tag/v3.1.0) + pinned official ACP Registry kernel `antigravity-cli` `1.6.2` (`antigravity acp --process-per-session`).

The table below lists **every capability** in `3.1.0` (including the official `1.6.2` kernel capabilities gained since `1.5.29`), with dedicated rows for **Antigravity Pro-only** capabilities not present in Paseo's built-in Antigravity provider:

| Area | Capability | Paseo built-in Antigravity | Antigravity Pro (`paseo-agy-acp 3.1.0` / kernel `1.6.2`) |
| --- | --- | --- | --- |
| **Kernel & lifecycle** | Pinned 6-platform managed Go binary (`1.6.2`) | Uses host-installed `agy` on `PATH`; version drifts with host updates. | Downloads, SHA-256 verifies, and runs pinned `1.6.2` under `~/.local/opt/antigravity-cli-1.6.2/` (Linux/macOS/Windows x64 & arm64), auto-upgrading legacy `1.5.29` / v2 managed paths and fixing PID 1 container worker exits. |
| **Kernel & lifecycle** | Pre-warm install & single-flight lock (`--prepare-kernel`) | Not built-in (depends on host package manager). | **Pro only:** One-command `--prepare-kernel` with atomic single-flight lock, `install-receipt.json`, and automatic `0600` default config initialization. |
| **Kernel & lifecycle** | Integrity & isolation self-audit (`--doctor`) | Not built-in. | **Pro only:** One-command JSON audit checking SHA-256 receipt, config summary, 4-layer isolation, `installation_id`, `0600` OAuth token & `mcp_config.json`, and legacy v2 token hints. |
| **Kernel & lifecycle** | Provider registration | Built into Paseo core. | Standard `~/.paseo/config.json` ACP provider (`extends: "acp"`), zero changes to Paseo required. |
| **Multi-account isolation** | L1: Forced per-account directory & telemetry isolation | Shares host `~/.gemini` by default. | **Pro only:** Always enforces `--gemini-dir <abs>`, validated single-segment `--app-data-dir`, and `--disable-telemetry` by default (complementing `1.6.0+` non-consumer telemetry suppression). |
| **Multi-account isolation** | L2: Independent `installation_id` & `0700`/`0600` hardening | Not built-in (host accounts share one device identity). | **Pro only:** Pre-creates `0700` dirs without copying host state so each account mints an independent `installation_id`; tightens `mcp_config.json` to `0600` on startup. |
| **Multi-account isolation** | L3: Desktop keyring isolation & kernel credential protection | Not built-in (writes into shared SecretService / KWallet). | **Pro only + `1.6.0+` kernel:** Strips Linux SecretService / KWallet env vars so OAuth tokens stay strictly in `<GEMINI_HOME>/<appDataDir>/antigravity-oauth-token` (`0600`); `1.6.0+` kernel also unconditionally blocks agent file tools and sandboxes from reading managed OAuth credentials. |
| **Multi-account isolation** | L4: Per-provider proxy egress & IP verification (`--check-egress`) | Not built-in (inherits global host env only). | **Pro only:** Per-provider `PASEO_AGY_ACP_PROXY_URL` injects `HTTP_PROXY`/`HTTPS_PROXY` into kernel & `--login`, keeps `localhost,127.0.0.1,::1` in `NO_PROXY`, verified by `--check-egress`. |
| **Multi-account isolation** | Headless-friendly isolated Google sign-in (`--login`) | Host CLI sign-in. | Runs native `antigravity acp --login` (auth-code paste flow) inside all 4 isolation layers—no localhost port forwarding required on remote hosts; `1.6.1+` resists transient keyring/token-refresh sign-outs and ADC expiry. |
| **Permissions & config** | Out-of-the-box unattended permissions (`dangerouslySkipPermissions`) | Requires Paseo Full access or manual CLI flags. | **Pro only default:** Enabled (`true`) immediately on install (`--dangerously-skip-permissions` + Turbo mode labels + `"paseo.dev/unattended": true`, while keeping `plan` non-unattended); opt out per account with `false`. |
| **Permissions & config** | Native `1.6.2` modes, permission rules & Auto-mode safety review | Native CLI modes (`default`, `accept-edits`, `plan`, `auto`). | Native `default`, `accept-edits`, `plan`, and `auto` preserving `_meta.autoReview` plus legacy `auto_edit` / `yolo` alias compatibility; honors saved `settings.json` `allow`/`deny`/`ask` rules (`ask` wins over `allow`), skips redundant Auto safety-gate LLM calls, retries transient rate-limit reviews, and shows `PreToolUse`-rewritten tool calls accurately. |
| **Permissions & config** | Declarative per-provider JSON config (`paseo-agy-acp.json`) | Not built-in (command args / env only). | **Pro only:** Auto-initialized strict fail-fast `<GEMINI_HOME>/paseo-agy-acp.json` (or `PASEO_AGY_ACP_CONFIG`) with schema validation and migration errors on retired keys. |
| **Permissions & config** | Per-provider `sandbox`, `addDirs`, and `agent` profile | Manual CLI flags only. | Declaratively configured per account in `paseo-agy-acp.json` (`--sandbox`, repeated `--add-dir`, `--agent`), plus `1.5.32+` MDM `admin_settings.json` governance and `useG1Credits` support. |
| **Models & sessions** | Native grouped model catalog, default thinking levels & subagent models | Advertised directly by `agy` over ACP. | Zero-shim pass-through of native `1.6.2` grouped `configOptions` honoring server-configured default reasoning effort per model family (`1.5.31+`), plus personal Gemini subagent selection across enabled picker models (`1.6.2`). |
| **Models & sessions** | Session lifecycle (`new`, `load`, `resume`, `list`, `close`) | `session/new`, `session/load`, `session/list`. | Full relay of `session/new`, `session/load`, `session/resume`, `session/list`, and `session/close` (with skill-token cleanup), including `1.6.1` `load`/`resume` `cwd` switching fixes and `1.5.32` `session/list` `cwd` filtering. |
| **Models & sessions** | Native `session/fork` conversation branching | Depends on host `agy` / Paseo forwarding. | Full `session/fork` relay with parent `cwd` fallback and independent per-fork `paseo_skills` MCP token. |
| **Models & sessions** | Multimodal prompt blocks (`image`, `audio`, `embeddedContext`) | Pass-through from host `agy`. | Native `1.6.2` prompt capability and multimodal pass-through with **64 MiB** encoded media capacity on personal Gemini accounts (up from 24 MiB), PDF validation, zero-duration MP4/MOV rejection, and legacy media degradation. |
| **Models & sessions** | Native context, token usage (`usage_update`) & in-session `/usage` | Paseo 0.18.1 SDK consumes native `usage_update` notifications; host `agy 1.5.31+` adds `/usage`. | Zero-mutation pass-through of `1.6.2` `usage_update` notifications into Paseo 0.18.1+, **plus native in-session `/usage` slash command** (live context usage, cumulative tokens including resume/fork, and refreshed account quota without a model call) and `AGY_CLI_AUTO_COMPACT_OVERRIDE` support. |
| **Instructions, skills & MCP** | Native background system prompt (`systemPrompt.append`) | Native `systemPrompt.append` when advertised. | Enabled by default via `_meta.antigravity.systemPrompt.append` with automatic fallback & opt-out (`PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT=0` or `nativeSystemContext: false`). |
| **Instructions, skills & MCP** | Multi-root local skill discovery, compaction retention & slash-command merging | Host CLI commands and skills only. | **Pro only + `1.6.2` kernel:** Scans workspace + Paseo, Agents, Codex, Claude, and Gemini skill roots (workspace overrides global, respects `user-invocable: false`), merges into slash commands while preserving native `/usage`; `1.6.2` also reminds the agent to re-read loaded skills after context compaction and keeps built-in skills outside the 20k-token user budget. |
| **Instructions, skills & MCP** | Read-only eager `paseo_skills` MCP server | Not built-in. | **Pro only:** Per-session loopback read-only MCP (`list_skills`, `read_skill`, 1 MiB cap, scoped to discovered roots) tagged `antigravity/alwaysLoad: true`. |
| **Instructions, skills & MCP** | Eager MCP tool loading (`eagerMcpServers`, `forceAllToolsEager`) & Agent Plugins 1.1 hooks | Not built-in (`eagerMcpServers` is adapter-managed). | **Pro only + `1.6.1` kernel:** Auto-merges `paseo_skills` + configured `eagerMcpServers` and optional `forceAllToolsEager` into `_meta.antigravity`; `1.6.1+` kernel supports Agent Plugins 1.1 portable `hooks.json`, MCP OAuth redirect/timeout hardening, and comment/BOM-tolerant `mcp_config.json`. |
| **Instructions, skills & MCP** | HTTP / SSE MCP server bridging & protocol normalization | Relies directly on host `agy` MCP handling. | **Pro only:** Transparently rewrites and bridges HTTP/SSE MCP server definitions for `1.6.2` (with `1.5.30+` bundled Python fallback for official local MCP plugins). |
| **Reliability & observability** | Incomplete & blank turn error guards + stream/auth hang fixes | Ordinary ACP prompt completion. | **Pro only + `1.6.2` kernel:** Converts `max_tokens`, `max_turn_requests`, `refusal`, and blank completions into explicit ACP errors; `1.5.31` / `1.6.2` fix hangs on clean stream close, auth rebinds, and `session/close` plus leaner line-number-free `read_file` output (`1.6.1`). |
| **Reliability & observability** | Cancellation timeout & detached POSIX process-group cleanup | Ordinary child process lifecycle. | **Pro only:** Enforces `AGY_ACP_CANCEL_TIMEOUT_MS` (default 30s) and tears down the entire POSIX process group so `--process-per-session` workers never leak. |
| **Reliability & observability** | Sanitized stage-timing diagnostics (`AGY_ACP_DIAGNOSTICS=1`) | Not built-in. | **Pro only:** Emits stage latency metrics to stderr while omitting prompt text and credentials. |
| **Retired v2 features** | Standalone account quota CLI (`--usage`) | Removed from Paseo in `0.17.6`. | Standalone `paseo-agy-acp --usage` CLI remains retired since `3.0.0` (exits 1); use the native **`/usage`** slash command inside an ACP session (`1.6.2`) or Paseo's `usage_update`. |

Sources: [Paseo provider documentation](https://github.com/getpaseo/paseo/blob/v0.18.1/public-docs/supported-providers/antigravity.md), [Paseo ACP SDK](https://github.com/getpaseo/paseo/blob/v0.18.1/packages/plugin/src/server/acp-internal/connection.ts), [Antigravity CLI changelog](https://github.com/google-antigravity/antigravity-cli/blob/main/CHANGELOG.md), [v3.1.0 isolation module](./ACP%20Connector/official-kernel/isolation.ts), [v3.1.0 ACP proxy](./ACP%20Connector/official-kernel/proxy.ts), and [quota removal notes](docs/operations/paseo-quota.md).

<!-- readme:architecture -->
## Architecture

```mermaid
flowchart LR
  Paseo["Paseo Daemon & UI"]

  subgraph Adapter["paseo-agy-acp v3.1.0 (Zero Runtime Dependencies)"]
    Router["ACP NDJSON Proxy & Outcome Guards"]
    Config["paseo-agy-acp.json & Mode Normalizer"]
    Iso["4-Layer Isolation & Proxy Env Builder"]
    Skills["Multi-Root Skill Scanner + Read-Only paseo_skills MCP"]
    McpBridge["HTTP / SSE MCP Protocol Bridge"]
    Sup["Detached POSIX Process-Group Supervisor"]
  end

  subgraph Kernel["Managed Pinned Kernel (~/.local/opt/antigravity-cli-1.6.2)"]
    Receipt["SHA-256 install-receipt.json"]
    Bin["antigravity 1.6.2 acp --process-per-session"]
    State["<GEMINI_HOME>/<appDataDir> (0700) + oauth-token (0600)"]
  end

  Google["Google Antigravity Service"]

  Paseo <-->|"ACP over NDJSON"| Router
  Config --> Router
  Iso --> Sup
  Router <--> Skills
  Router <--> McpBridge
  Router <-->|"ACP + _meta.antigravity"| Bin
  Sup -->|"Spawn & PGID Teardown"| Bin
  Receipt -. "Verified before launch" .-> Bin
  Bin <--> State
  Bin <-->|"HTTPS / Optional Proxy"| Google
```

Each adapter process spawns one pinned `1.6.2` kernel process inside a dedicated POSIX process group with explicit isolation flags, default `--dangerously-skip-permissions`, and stripped Linux desktop keyring environment variables. Managed installation verifies the official ACP Registry archive checksum against `install-receipt.json` before execution.

Session history is stored by the kernel inside `<GEMINI_HOME>/<appDataDir>`; the adapter has zero runtime npm dependencies and no local scheduling database. New sessions open sequentially so initial command menus bind to the right workspace, while prompts across different sessions run concurrently.

### Session lifecycle, eager skills & `session/fork` flow

```mermaid
sequenceDiagram
  participant P as Paseo
  participant A as paseo-agy-acp
  participant S as paseo_skills MCP
  participant K as antigravity 1.6.2

  P->>A: initialize
  A->>K: initialize (spawned under 4-layer isolation)
  K-->>A: capabilities (systemPrompt.append, fork, multimodal)
  A-->>P: initialize result (native capabilities)

  P->>A: session/new (cwd, mcpServers)
  A->>S: issue per-session token & scan local skills
  A->>K: session/new (+ systemPrompt.append, eagerMcpServers, HTTP/SSE bridge)
  K-->>A: sessionId, native configOptions, modes
  A-->>P: session/new result (+ merged local skill slash commands)

  P->>A: session/prompt (concurrent across sessions)
  A->>K: session/prompt
  K-->>A: session/update (chunks, messageId, usage_update)
  A-->>P: zero-mutation relay
  K-->>A: prompt result (stopReason)
  A-->>P: result (or explicit error on max_tokens / refusal / blank turn)

  P->>A: session/fork (sessionId)
  A->>S: issue independent token for forked session
  A->>K: session/fork (inherits parent cwd + eager MCP)
  K-->>A: forked sessionId
  A-->>P: session/fork result
```

<!-- readme:requirements -->
## Requirements

- Node.js 22 or later, and Paseo with custom ACP provider support (Paseo 0.18.1+ recommended for native `usage_update` display).
- A Google account authorized for the official Antigravity service.
- Supported platforms for managed `1.6.2` downloads: Linux (`x64`, `arm64`), macOS (`x64`, `arm64`), and Windows (`x64`, `arm64`).

<!-- readme:quickstart -->
## Try it

Install the published package on the host running the Paseo daemon. To build the same tarball from source, check out the matching release tag first, then follow the Development section.

```bash
npm install --global ./paseo-agy-acp-3.2.0.tgz
paseo-agy-acp --prepare-kernel
paseo-agy-acp --doctor
paseo-agy-acp --login
```

`--prepare-kernel` downloads and SHA-256 verifies pinned `antigravity-cli 1.6.2` in seconds and auto-creates default `paseo-agy-acp.json` and `config/mcp_config.json` (`0600`, never overwriting existing files). `--doctor` audits the binary receipt, config summary, 4-layer isolation health, OAuth token presence/permissions, and legacy v2 token migration hints. `--login` runs native `antigravity acp --login` inside the isolated directory (open the printed Google link in any browser, then paste the authorization code or landing URL back into the terminal).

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

<!-- readme:configuration -->
## Configuration

| Environment variable | Purpose |
| --- | --- |
| `GEMINI_HOME` | Provider-specific isolated home directory mapped to `--gemini-dir <abs>` (default: `~/.gemini`). Holds `<GEMINI_HOME>/paseo-agy-acp.json` and `<GEMINI_HOME>/<appDataDir>/`. |
| `PASEO_AGY_ACP_CONFIG` | Optional explicit path to the provider's JSON config file (overrides `<GEMINI_HOME>/paseo-agy-acp.json`). |
| `PASEO_AGY_ACP_PROXY_URL` | Optional static proxy for this provider's ACP kernel and `--login`: `http://`, `https://`, `socks5://`, or `socks5h://`. |
| `PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT` | Defaults to native `systemPrompt.append` when supported by `1.6.2`. Set to `0` or `false` to fall back to prompt prefixing. |
| `MAACS_HOME` | MAACS daemon data directory (takes precedence over `PASEO_HOME`; defaults to `~/.maacs` when `MAACS_AGENT_ID` is set). Activates strict MAACS skill isolation and `maacs_skills`. |
| `PASEO_HOME` | Legacy Paseo daemon data directory (default: `~/.paseo` when neither `MAACS_HOME` nor `MAACS_AGENT_ID` is set). |
| `AGY_ACP_DIAGNOSTICS` | Set to `1` to log stage timings to stderr (omits prompt text and credentials). |
| `AGY_ACP_CANCEL_TIMEOUT_MS` | Cancellation acknowledgement timeout in milliseconds; positive integer (default: `30000`). |
| `PASEO_AGY_ACP_OFFICIAL_BIN` | Explicit non-managed binary path (primarily for test fixtures). Leave unset to use the pinned managed `1.6.2` binary. |

- **Modes and permissions:** Native `1.6.2` mode IDs are `default`, `accept-edits`, `plan`, and `auto`. Legacy `auto_edit` / `accept_edits` normalize to `accept-edits`, and `maacs.dev/unattended` / `paseo.dev/unattended` normalize to `auto`. By default, `dangerouslySkipPermissions` is **`true`**, which presents `default` / `accept-edits` / `auto` with clear Turbo auto-approved descriptions while dual-writing `maacs.dev/unattended` and `paseo.dev/unattended` in `_meta` (keeping `plan` non-unattended: `false`).
- **Skill discovery:** Scans configured directories, workspace roots, global Gemini/Agents/Codex roots, and host-specific skill directories with strict host partitioning: MAACS hosts (`MAACS_HOME` or `MAACS_AGENT_ID`) scan `.maacs/skills*` and `<maacsHome>/skills*` without ever mixing `~/.paseo/skills*` and expose `maacs_skills`; legacy Paseo hosts scan `.paseo/skills*` / `~/.paseo/skills*` and expose `paseo_skills`. Workspace skills override global skills of the same name. Setting `user-invocable: false` hides a skill from the slash menu. The session's read-only skill MCP server is loaded eagerly and reads only discovered skill directories, up to 1 MiB per file.

<a name="provider-instance-setup"></a>

### Register separate Antigravity instances

Merge the snippet below into Paseo's `~/.paseo/config.json`, replacing `/home/your-user` with the home directory of the user running the Paseo daemon:

- Give each instance its own provider ID and `env.GEMINI_HOME`.
- Never copy one account's directory into another; let `paseo-agy-acp` initialize each empty directory with `0700` permissions so each account mints an independent `installation_id`.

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

Run `--login` and `--doctor` per account as the daemon user (including the same `PASEO_AGY_ACP_PROXY_URL` if configured), then reload Paseo:

```bash
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Pro" paseo-agy-acp --login
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Max" paseo-agy-acp --login
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Pro" paseo-agy-acp --doctor
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Max" paseo-agy-acp --doctor
paseo reload --json
```

### Configure each provider with `paseo-agy-acp.json`

On first initialization (`--prepare-kernel`, `--login`, or first ACP startup), `paseo-agy-acp` automatically creates the directory tree and default config files (`0700` directories, `0600` files, atomic `wx` create without overwriting existing files) under `<GEMINI_HOME>` (or `~/.gemini` in single-account mode):

```text
~/.paseo-agy-acp/<Provider Name>/       # Or ~/.gemini/ in single-account mode
├── paseo-agy-acp.json                  # Auto-created default per-provider config (0600)
├── config/mcp_config.json              # Auto-created default {"mcpServers": {}} (0600), audited by --doctor
└── antigravity-cli/                    # Default --app-data-dir (0700)
    ├── installation_id                 # Unique per-account device identifier
    └── antigravity-oauth-token         # Per-account OAuth token (0600, isolated from desktop keyring)
```

Supported keys in `<GEMINI_HOME>/paseo-agy-acp.json` (unknown keys fail fast):

| Key | Type | Default | Behavior |
| --- | --- | --- | --- |
| `dangerouslySkipPermissions` | boolean | **`true`** | Passes `--dangerously-skip-permissions` and marks execution modes unattended (Turbo) out of the box. Set to `false` to require interactive approval prompts for a specific account. |
| `appDataDir` | relative single-segment string | `"antigravity-cli"` | Passed to `--app-data-dir`; rejects absolute paths and `..`. |
| `disableTelemetry` | boolean | **`true`** | Passes `--disable-telemetry` when `true`. |
| `sandbox` | boolean | `false` | Passes `--sandbox` to `antigravity acp`. |
| `addDirs` | `string[]` | `[]` | Extra workspace roots passed via repeated `--add-dir`. |
| `agent` | string | unset | Passes `--agent <name>`. |
| `eagerMcpServers` | `string[]` | `[]` | Merged with `paseo_skills` into `_meta.antigravity.eagerMcpServers`. |
| `forceAllToolsEager` | boolean | `false` | Sets `_meta.antigravity.forceAllToolsEager: true` on session requests. |
| `nativeSystemContext` | boolean | **`true`** | Controls default native `_meta.antigravity.systemPrompt.append`. |

Example `<GEMINI_HOME>/paseo-agy-acp.json` (enabling sandbox, eager MCP servers, extra roots, and opting into manual approval prompts for a review account):

```json
{
  "dangerouslySkipPermissions": false,
  "sandbox": true,
  "disableTelemetry": true,
  "eagerMcpServers": ["gitnexus"],
  "addDirs": ["/absolute/path/to/shared-docs"]
}
```

See the [config reader](./ACP%20Connector/official-kernel/protocol-config.ts) and [config tests](./tests/provider-protocol-config.test.ts) for schema details.

### Upgrading from v2.x to v3: Behavioral Changes & Migration Guide

#### What changes in Paseo & daily operation

- **Permission modes & unattended default:** Paseo now shows `1.6.2` native modes (`Default`, `Accept Edits`, `Plan`) instead of legacy `Auto Edit` / `YOLO`. Because `dangerouslySkipPermissions` defaults to **`true`** in v3, execution modes are auto-approved (Turbo) out of the box unless you explicitly set `"dangerouslySkipPermissions": false` in that provider's `paseo-agy-acp.json`.
- **Context, token metrics & `/usage`:** Session context window usage flows natively via `usage_update` into Paseo 0.18.1+, and `1.6.2` provides the native `/usage` slash command inside ACP sessions.
- **Cleaner streaming & native model catalog:** Legacy Linux x64 `.par` patches, fixed-effort shims, carousel/system-message rewriters, and adapter-injected HTTP 503/retry text are retired; Paseo receives native `1.6.2` `configOptions` and unmodified streaming chunks with `messageId`.
- **Faster kernel setup & headless login:** `--prepare-kernel` downloads a single Go binary in seconds (replacing multi-minute Python `.par` patching), and `--login` uses Google's authorization-code paste flow without needing localhost callback port forwarding.

#### Step-by-step migration checklist

1. **Upgrade the adapter and prepare `1.6.2`:**
   - Run `paseo-agy-acp --prepare-kernel` to install and SHA-256 verify `~/.local/opt/antigravity-cli-1.6.2/antigravity` and initialize default config files (existing `1.5.29` managed paths auto-upgrade).
   - Legacy `~/.local/opt/agy-acp-server-*`, `~/.local/opt/antigravity-cli-1.5.29`, and `~/.local/opt/paseo-agy-acp-kernel-compat` caches are no longer used and can be removed once all old sessions have closed.
2. **Re-login once per isolated account (from v2 only; v3.0.x tokens carry over):**
   - `1.6.2` stores isolated credentials at `<GEMINI_HOME>/antigravity-cli/antigravity-oauth-token` (`0600`) and does **not** read legacy `<GEMINI_HOME>/antigravity-acp/acp_token.json` (`--doctor` reports `legacyTokenDetected: true` with a migration hint until you log in).
   - Run `GEMINI_HOME=<provider-dir> paseo-agy-acp --login` once for every registered account (keeping `PASEO_AGY_ACP_PROXY_URL` set if that provider uses a proxy).
3. **Migrate per-provider configuration (`disableSubagents` retired):**
   - Legacy `$GEMINI_HOME/antigravity-acp/config.json` is no longer read. Writing `disableSubagents` into `<GEMINI_HOME>/paseo-agy-acp.json` fails fast with an explicit migration error—use a custom `--agent` profile or `<GEMINI_HOME>/paseo-agy-acp.json` native `1.6.2` options instead.
4. **Account quota (`--usage` CLI retired; use in-session `/usage`):**
   - `paseo-agy-acp --usage` exits with code 1 and migration guidance in v3. Use the native `/usage` slash command inside an ACP session (`1.6.2`), Paseo's native `usage_update` display, or Google's official interface.
5. **Preserve or migrate legacy v2 conversation history (optional):**
   - See **Migrating legacy v2 conversation history** below before removing `<GEMINI_HOME>/antigravity-acp/`.
6. **Verify every account with `--doctor` before reloading Paseo:**
   - Run `GEMINI_HOME=<provider-dir> paseo-agy-acp --doctor` for each provider and confirm `ready: true`, `kernel.checksumVerified: true`, `isolation.isolated: true`, `isolation.keyringIsolated: true`, `isolation.oauthTokenPresent: true`, `isolation.oauthTokenPermissionsOk: true`, and `isolation.mcpConfigPermissionsOk: true`, then run `paseo reload --json`.

#### Migrating legacy v2 conversation history

v2 stored sessions under `<GEMINI_HOME>/antigravity-acp/conversations/` (`.db` + `.meta`) and `<GEMINI_HOME>/antigravity-acp/brain/`. v3 (`antigravity-cli 1.6.2`) stores them under `<GEMINI_HOME>/antigravity-cli/conversations/` (`.db`), `<GEMINI_HOME>/antigravity-cli/brain/`, and indexes them in `<GEMINI_HOME>/antigravity-cli/conversation_summaries.db`.

Both versions use the same 7-table SQLite schema (`steps`, `gen_metadata`, `trajectory_meta`, etc.), so conversation steps and historical per-request generation/token metadata (`gen_metadata`) remain compatible. Choose either approach:

- **Option A — On-demand automatic import (recommended):**
  - Keep `<GEMINI_HOME>/antigravity-acp/conversations/` (both `.db` and `.meta`) and `<GEMINI_HOME>/antigravity-acp/brain/` in place.
  - Whenever Paseo resumes a legacy session via `session/load`, `1.6.2` automatically imports that session into `<GEMINI_HOME>/antigravity-cli/conversations/` and updates `conversation_summaries.db`.
- **Option B — One-shot full migration (before removing `<GEMINI_HOME>/antigravity-acp/`):**
  - Close all active v2 sessions for the account first.
  - Run the non-destructive Node 24+ script below to flush any SQLite WAL journals (`PRAGMA wal_checkpoint(TRUNCATE)`) so recent turns in `.db-wal` are preserved, verify integrity (`PRAGMA quick_check`), copy missing `.db` files, and merge `brain/` artifacts into `antigravity-cli/`:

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

  - Start any v3 session (or run `paseo provider diagnostic <provider-id>`) so `1.6.2` reconciles `conversation_summaries.db`. Manually migrated sessions use the v3 provider's active permission mode instead of legacy `.meta` mode hints. Once verified, you can safely delete `<GEMINI_HOME>/antigravity-acp/`.

### Set a separate proxy for Pro and Max

In `agents.providers`, add `PASEO_AGY_ACP_PROXY_URL` to each provider's `env`:

| Provider | Field in its own `env` | Example |
| --- | --- | --- |
| Antigravity Pro | `PASEO_AGY_ACP_PROXY_URL` | `http://pro-proxy.example:8080` |
| Antigravity Max | `PASEO_AGY_ACP_PROXY_URL` | `socks5h://max-proxy.example:1080` |

With this setting, the adapter sets both cases of `HTTP_PROXY` and `HTTPS_PROXY` for the kernel and `--login`, combines existing `NO_PROXY` / `no_proxy`, and preserves `localhost`, `127.0.0.1`, and `::1` for local MCP.

From each provider's environment on the daemon host, run `paseo-agy-acp --check-egress` (requires `curl`) to confirm the visible egress IP before starting live sessions.

<!-- readme:operations -->
## Operations and verification

Run `paseo-agy-acp --prepare-kernel` in a terminal after upgrading so the `1.6.2` binary download completes outside Paseo's 20-second diagnostic initialization timeout. Then run `paseo-agy-acp --doctor` with each provider's `GEMINI_HOME` to verify `checksumVerified: true`, `config`, `isolation.isolated: true`, `isolation.oauthTokenPresent: true`, and `0600` permissions on credentials and `mcp_config.json`.

- [Migrate from the old queue](docs/operations/admission.md)
- [Verify the lightweight adapter](docs/operations/lightweight-adapter.md)
- [Operate the kernel wrapper (historical v2 reference)](docs/operations/official-kernel-compat-runbook.md)
- [Verify with a Paseo client](docs/operations/paseo-adapter-verification.md)
- [Verify grouped models with a live account](docs/operations/2026-11-22-grouped-model-acceptance.md)
- [Verify across hosts](docs/operations/paseo-cross-host-e2e.md)
- [Publish to npm](docs/operations/npm-publishing.md)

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

Client tests run against the locked Paseo fixtures and simulated ACP kernels. Historical evidence is stored in `docs/research/` and `docs/design/`.

<!-- readme:license -->
## License

[Apache-2.0](./LICENSE)
