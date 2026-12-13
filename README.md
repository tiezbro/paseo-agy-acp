# paseo-agy-acp

[![License](https://img.shields.io/badge/license-Apache%202.0-blue?style=flat-square)](./LICENSE)
[![Version](https://img.shields.io/github/v/release/tiezbro/paseo-agy-acp?label=version&style=flat-square)](https://github.com/tiezbro/paseo-agy-acp/releases/latest)
[![npm](https://img.shields.io/npm/v/paseo-agy-acp?style=flat-square)](https://www.npmjs.com/package/paseo-agy-acp)
[![Node](https://img.shields.io/badge/node-%3E%3D22-brightgreen?style=flat-square)](./package.json)
[![ACP](https://img.shields.io/badge/ACP-NDJSON%20v1-8A2BE2?style=flat-square)](https://agentclientprotocol.com)
[![Paseo: Multi-account](https://img.shields.io/badge/Paseo-Multi--account-2ea44f?style=flat-square)](#provider-instance-setup)

[English](./README.md) | [中文](./README.zh-CN.md) | [Changelog](./CHANGELOG.md)

`paseo-agy-acp` connects Paseo to Google's official Antigravity ACP kernel (`antigravity-cli`) with mandatory 4-layer multi-account isolation and zero changes to Paseo itself. The [latest major release (`3.0.0`)](https://github.com/tiezbro/paseo-agy-acp/releases/tag/v3.0.0) pins [ACP Registry `antigravity-acp` `1.5.29`](https://github.com/tiezbro/paseo-agy-acp/blob/v3.0.0/ACP%20Connector/official-kernel/ensure-managed-kernel.ts#L16) as a verified single Go binary—no Python runtime, no `.par` patching, and no runtime npm dependencies.

<!-- readme:positioning -->
<a name="purpose"></a>

## How it fits into Paseo

Select **Antigravity Pro** in Paseo to run `paseo-agy-acp`. It runs alongside Paseo's built-in **Antigravity** provider (`antigravity`), which drives the host's `agy` CLI; `paseo-agy-acp` always downloads, SHA-256 verifies, and runs its own pinned managed `1.5.29` binary under `~/.local/opt/antigravity-cli-1.5.29/` with strict per-account isolation.

Google's `1.5.29` kernel handles authentication, models, thinking levels, tools, sandboxing, retries, `usage_update` metrics, and conversation history. The adapter enforces 4-layer multi-account isolation, forwards Paseo's working directory, native system instructions, skills, and MCP bridges, and relays replies, permission prompts, `session/fork`, and errors cleanly. This is a community project; Google's binary is downloaded separately on demand.

<a name="run-multiple-antigravity-instances-in-paseo"></a>

### Run multiple Antigravity accounts in one Paseo

If you have more than one Antigravity subscription account, you can run simultaneous sessions in the same Paseo instance—for example, coding in a Pro session while running reviews in a Max session. Pick the account's provider when starting a session instead of signing out and back in.

Install the adapter and managed kernel once, then register a separate provider for each account. Every provider process enforces **4-layer isolation**:

1. **Directory & telemetry isolation:** Always translates `GEMINI_HOME` into `--gemini-dir <abs>` + relative `--app-data-dir` (default `antigravity-cli`) and passes `--disable-telemetry` by default.
2. **Independent device identity:** Pre-creates isolated directories with `0700` permissions on POSIX without copying host state, so each account generates its own `installation_id` / `installation_uuid`.
3. **Keyring isolation:** Strips Linux desktop keyring environment variables (`DBUS_SESSION_BUS_ADDRESS`, `GNOME_KEYRING_CONTROL`, `GNOME_KEYRING_PID`, `KWALLET_FOLDER`) from spawned kernel and `--login` processes so OAuth credentials stay strictly inside `<GEMINI_HOME>/<appDataDir>/antigravity-oauth-token` instead of colliding in a shared system keyring.
4. **Independent proxy egress:** Optional per-provider `PASEO_AGY_ACP_PROXY_URL` sets `HTTP_PROXY` / `HTTPS_PROXY` while preserving `localhost,127.0.0.1,::1` in `NO_PROXY`, verifiable with `--check-egress`.

![Antigravity Pro and Antigravity Max listed as separate Providers in Paseo](./docs/images/paseo-antigravity-pro-max.png)

A session stays with the account you chose when you started it, and model requests do not require a reverse proxy. Google still determines each account's capabilities and limits. See the [two-provider example](#provider-instance-setup) to set this up.

<!-- readme:value -->
## Why use paseo-agy-acp?

Starting with `3.0.0`, the adapter targets the official `1.5.29` Go single-binary CLI (`antigravity acp --process-per-session`) directly without patching or mutating upstream payloads.

What stands out in daily use:

- **Pinned, verified managed kernel:** Always runs SHA-256 verified `1.5.29` independently of host `agy` upgrades or desktop login state.
- **Mandatory 4-layer multi-account isolation:** Prevents credential, keyring, `installation_id`, and proxy cross-contamination across concurrent Pro/Max accounts, audited by `--doctor`.
- **Native 1.5.29 ACP capabilities:** Native `default` / `accept-edits` / `plan` / `auto` modes, `session/fork`, native `_meta.antigravity.systemPrompt.append` by default, eager `paseo_skills` loading, and zero-mutation relay of `usage_update`, `messageId`, and `_meta.autoReview`.
- **Strict outcome & cancellation guards:** Reports `max_tokens`, `max_turn_requests`, `refusal`, and blank completions as explicit ACP errors, and cleans up the entire POSIX process group on shutdown or cancellation timeout.

### Capability comparison

#### Comparison baseline

- **Built-in Antigravity:** [Paseo `0.18.1`](https://github.com/getpaseo/paseo/releases/tag/v0.18.1) + host `agy` CLI (`agy acp`).
- **Antigravity Pro (`3.0.0`):** Paseo `0.18.1` + [`paseo-agy-acp` `3.0.0`](https://github.com/tiezbro/paseo-agy-acp/releases/tag/v3.0.0) + pinned official ACP Registry kernel `antigravity-cli` `1.5.29` (`antigravity acp --process-per-session`).

| Capability | Paseo built-in Antigravity | Antigravity Pro (paseo-agy-acp 3.0.0) |
| --- | --- | --- |
| Startup and binary lifecycle | Uses host-installed `agy` on `PATH`; version drifts with host updates. | Downloads, SHA-256 verifies, and runs pinned `1.5.29` under `~/.local/opt/antigravity-cli-1.5.29/`. Supports `--doctor` and `--prepare-kernel`. |
| Multi-account isolation | Shares host `agy` config directory and desktop keyring by default. | Enforces 4-layer isolation (`--gemini-dir`, `--app-data-dir`, `0700` fresh `installation_id`, Linux keyring env strip, optional `PASEO_AGY_ACP_PROXY_URL`). |
| Google sign-in | Uses host CLI sign-in. | Runs native `antigravity acp --login` inside the provider's isolated directory, stripped keyring env, and configured proxy. |
| Model catalog and thinking levels | Advertised directly by `agy` over ACP. | Relays native `1.5.29` grouped `configOptions` (models, thinking levels, modes) directly with zero client-identity or effort shims. |
| Permission modes | CLI modes (`default`, `accept-edits`, `plan`, `auto`) plus Paseo Full access. | Native `1.5.29` modes (`default`, `accept-edits`, `plan`, `auto`), preserving `_meta.autoReview`; maps legacy `auto_edit` → `accept-edits` and supports `dangerouslySkipPermissions` via per-provider config. |
| Session lifecycle & fork | `session/new`, `session/load`, `session/list`. | Relays `session/new`, `session/load`, `session/resume`, `session/list`, and native `session/fork` (with independent per-fork `paseo_skills` token). |
| Background instructions | Native `systemPrompt.append` when advertised. | Native `_meta.antigravity.systemPrompt.append` by default when advertised by `1.5.29`; opt out via `PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT=0` or `nativeSystemContext: false`. |
| Slash commands and skills | CLI-advertised commands and skills. | Merges kernel commands with discovered local skills (Paseo, Agents, Codex, Claude, Gemini) and exposes read-only `paseo_skills` MCP with eager tool loading (`antigravity/alwaysLoad`). |
| Context and token usage | Paseo 0.18.1 SDK consumes native `usage_update` notifications. | Zero-mutation pass-through of native `1.5.29` `usage_update` notifications into Paseo 0.18.1+. |
| Account quota CLI / card | Removed from Paseo in 0.17.6. | Retired in `3.0.0` (`--usage` exits with migration guidance); consumer OAuth users check account quota in Google's official interface. |
| Incomplete / empty turns & cancellation | Ordinary ACP prompt path. | Turns `max_tokens`, `max_turn_requests`, `refusal`, and blank completions into explicit errors; enforces cancellation timeout and full POSIX process-group cleanup. |
| Per-provider CLI options | Configured via command args / env. | Declarative `<GEMINI_HOME>/paseo-agy-acp.json` supporting `sandbox`, `dangerouslySkipPermissions`, `addDirs`, `agent`, `eagerMcpServers`, `forceAllToolsEager`, `appDataDir`, `disableTelemetry`, and `nativeSystemContext`. |

Sources: [Paseo provider documentation](https://github.com/getpaseo/paseo/blob/v0.18.1/public-docs/supported-providers/antigravity.md), [Paseo ACP SDK](https://github.com/getpaseo/paseo/blob/v0.18.1/packages/plugin/src/server/acp-internal/connection.ts), [v3.0.0 isolation module](./ACP%20Connector/official-kernel/isolation.ts), [v3.0.0 ACP proxy](./ACP%20Connector/official-kernel/proxy.ts), and [quota removal notes](docs/operations/paseo-quota.md).

<!-- readme:architecture -->
## Architecture

```text
Paseo → ACP / NDJSON → paseo-agy-acp (4-layer isolation + skills/MCP bridge) → antigravity 1.5.29 acp --process-per-session → Google
```

Each adapter process spawns one pinned `1.5.29` kernel process inside a dedicated POSIX process group with explicit isolation flags and stripped desktop keyring environment variables. Managed installation verifies the official ACP Registry archive checksum against `install-receipt.json` before execution.

Session history is stored by the kernel inside `<GEMINI_HOME>/<appDataDir>`; the adapter has zero runtime npm dependencies and no local scheduling database. New sessions open sequentially so initial command menus bind to the right workspace, while prompts across different sessions run concurrently.

<!-- readme:requirements -->
## Requirements

- Node.js 22 or later, and Paseo with custom ACP provider support (Paseo 0.18.1+ recommended for native `usage_update` display).
- A Google account authorized for the official Antigravity service.
- Supported platforms for managed `1.5.29` downloads: Linux (`x64`, `arm64`), macOS (`x64`, `arm64`), and Windows (`x64`, `arm64`).

<!-- readme:quickstart -->
## Try it

Install the published package on the host running the Paseo daemon. To build the same tarball from source, check out the matching release tag first, then follow the Development section.

```bash
npm install --global ./paseo-agy-acp-3.0.0.tgz
paseo-agy-acp --prepare-kernel
paseo-agy-acp --doctor
paseo-agy-acp --login
```

`--prepare-kernel` downloads and SHA-256 verifies pinned `antigravity-cli 1.5.29`, `--doctor` audits both the binary receipt and 4-layer isolation health, and `--login` runs native `antigravity acp --login` inside the isolated directory. On a headless host, complete browser authorization on another device and paste the localhost callback URL back into the login terminal.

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

1. On the Paseo daemon host, install the adapter, prepare the `1.5.29` kernel, and sign in.

   ```bash
   npm install --global paseo-agy-acp@3.0.0
   paseo-agy-acp --prepare-kernel
   ```

2. If you want the companion plugin to register the provider, turn on **Enable plugins** under **Settings → Plugins** for the target daemon, then install the plugin from the same npm release.

   ```bash
   paseo plugin install npm:paseo-agy-acp@3.0.0:plugins/paseo-agy-acp
   ```

3. If you already have an `agents.providers["paseo-agy-acp"]` entry in `~/.paseo/config.json`, remove its `extends` and `kind` fields so the plugin registers the provider. Keep any existing `command`, `env`, and other overrides.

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
| `GEMINI_HOME` | Provider-specific isolated home directory mapped to `--gemini-dir <abs>` (default: `~/.gemini`). Holds `<GEMINI_HOME>/paseo-agy-acp.json` and `<GEMINI_HOME>/<appDataDir>/`. |
| `PASEO_AGY_ACP_CONFIG` | Optional explicit path to the provider's JSON config file (overrides `<GEMINI_HOME>/paseo-agy-acp.json`). |
| `PASEO_AGY_ACP_PROXY_URL` | Optional static proxy for this provider's ACP kernel and `--login`: `http://`, `https://`, `socks5://`, or `socks5h://`. |
| `PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT` | Defaults to native `systemPrompt.append` when supported by `1.5.29`. Set to `0` or `false` to fall back to prompt prefixing. |
| `PASEO_HOME` | Paseo daemon data directory (default: `~/.paseo`). |
| `AGY_ACP_DIAGNOSTICS` | Set to `1` to log stage timings to stderr (omits prompt text and credentials). |
| `AGY_ACP_CANCEL_TIMEOUT_MS` | Cancellation acknowledgement timeout in milliseconds; positive integer (default: `30000`). |
| `PASEO_AGY_ACP_OFFICIAL_BIN` | Explicit non-managed binary path (primarily for test fixtures). Leave unset to use the pinned managed `1.5.29` binary. |

- **Modes and permissions:** Native `1.5.29` mode IDs are `default`, `accept-edits`, `plan`, and `auto`. Legacy `auto_edit` / `accept_edits` normalize to `accept-edits`, and `yolo` / `dangerously-skip-permissions` normalize to `auto`.
- **Skill discovery:** Scans configured directories, workspace roots, global Gemini/Agents/Codex roots, and Paseo compatibility directories, with workspace skills overriding global skills of the same name. Setting `user-invocable: false` hides a skill from the slash menu. The session's read-only `paseo_skills` MCP server is loaded eagerly and reads only discovered skill directories, up to 1 MiB per file.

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

Run `--login` per account as the daemon user (with the same `PASEO_AGY_ACP_PROXY_URL` if configured), verify with `--doctor`, and reload Paseo:

```bash
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Pro" paseo-agy-acp --login
GEMINI_HOME="$HOME/.paseo-agy-acp/Antigravity Max" paseo-agy-acp --login
paseo reload --json
```

### Configure each provider with `paseo-agy-acp.json`

Each provider's isolated `GEMINI_HOME` separates adapter configuration from Google kernel state:

```text
~/.paseo-agy-acp/<Provider Name>/
├── paseo-agy-acp.json                  # Optional per-provider config read by paseo-agy-acp
├── config/mcp_config.json              # Audited by --doctor to enforce 0600 permissions
└── antigravity-cli/                    # Default --app-data-dir (0700)
    ├── installation_id                 # Unique per-account device identifier
    └── antigravity-oauth-token         # Per-account OAuth token (isolated from desktop keyring)
```

Supported keys in `<GEMINI_HOME>/paseo-agy-acp.json` (unknown keys fail fast):

| Key | Type | Default | Behavior |
| --- | --- | --- | --- |
| `appDataDir` | relative single-segment string | `"antigravity-cli"` | Passed to `--app-data-dir`; rejects absolute paths and `..`. |
| `sandbox` | boolean | `false` | Passes `--sandbox` to `antigravity acp`. |
| `dangerouslySkipPermissions` | boolean | `false` | Passes `--dangerously-skip-permissions` and marks `auto` as unattended. |
| `disableTelemetry` | boolean | `true` | Passes `--disable-telemetry` when `true`. |
| `addDirs` | `string[]` | `[]` | Extra workspace roots passed via repeated `--add-dir`. |
| `agent` | string | unset | Passes `--agent <name>`. |
| `eagerMcpServers` | `string[]` | `[]` | Merged with `paseo_skills` into `_meta.antigravity.eagerMcpServers`. |
| `forceAllToolsEager` | boolean | `false` | Sets `_meta.antigravity.forceAllToolsEager: true` on session requests. |
| `nativeSystemContext` | boolean | `true` | Controls default native `_meta.antigravity.systemPrompt.append`. |

Example `<GEMINI_HOME>/paseo-agy-acp.json`:

```json
{
  "sandbox": true,
  "disableTelemetry": true,
  "eagerMcpServers": ["gitnexus"],
  "addDirs": ["/absolute/path/to/shared-docs"]
}
```

See the [config reader](./ACP%20Connector/official-kernel/protocol-config.ts) and [config tests](./tests/provider-protocol-config.test.ts) for schema details.

### Migrating from v2.x to v3.0.0

- **Managed kernel upgrade:** Run `paseo-agy-acp --prepare-kernel` to install pinned `1.5.29` under `~/.local/opt/antigravity-cli-1.5.29/`. Legacy `~/.local/opt/agy-acp-server-*` caches are no longer used.
- **Re-login per isolated account:** `1.5.29` stores isolated credentials under `<GEMINI_HOME>/antigravity-cli/antigravity-oauth-token` instead of legacy `antigravity-acp/acp_token.json`. Run `GEMINI_HOME=... paseo-agy-acp --login` once per account.
- **Removed `disableSubagents`:** If `<GEMINI_HOME>/antigravity-acp/config.json` still exists with `disableSubagents`, v3.0.0 exits with an explicit migration error—remove the legacy file and move any desired `1.5.29` options to `<GEMINI_HOME>/paseo-agy-acp.json`.
- **Removed `--usage`:** `--usage` is retired in `3.0.0`. Per-session token and context metrics flow natively via `usage_update`; account quota remains in Google's official UI.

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

Run `paseo-agy-acp --prepare-kernel` in a terminal after upgrading so the `1.5.29` binary download completes outside Paseo's 20-second diagnostic initialization timeout. Then run `paseo-agy-acp --doctor` with each provider's `GEMINI_HOME` to verify `checksumVerified: true` and `isolation.isolated: true` (including `0600` checks on `mcp_config.json`).

- [Migrate from the old queue](docs/operations/admission.md)
- [Verify the lightweight adapter](docs/operations/lightweight-adapter.md)
- [Operate the kernel wrapper (historical v2 reference)](docs/operations/official-kernel-compat-runbook.md)
- [Verify with a Paseo client](docs/operations/paseo-adapter-verification.md)
- [Verify grouped models with a live account](docs/operations/2026-11-22-grouped-model-acceptance.md)
- [Verify across hosts](docs/operations/paseo-cross-host-e2e.md)
- [Publish to npm](docs/operations/npm-publishing.md)
- [Release, install and update the companion plugin](docs/operations/plugin-releases.md)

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
