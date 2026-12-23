import { chmod, mkdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { providerProxyEnvironment } from "./egress.js";
import { isRecord } from "./json-rpc.js";

export const DEFAULT_APP_DATA_DIR = "antigravity-cli";
const DEFAULT_MCP_CONFIG_CONTENT = `${JSON.stringify({ mcpServers: {} }, null, 2)}\n`;
const SAFE_APP_DATA_DIR = /^[A-Za-z0-9._-]+$/;

/**
 * Linux desktop keyring environment variables stripped from spawned kernel
 * subprocesses so zalando/go_keyring falls back to per-directory file storage
 * (`<geminiDir>/<appDataDir>/antigravity-oauth-token`) instead of colliding on
 * the host SecretService / KWallet across multiple accounts.
 */
export const LINUX_KEYRING_ENV_KEYS = Object.freeze([
  "DBUS_SESSION_BUS_ADDRESS",
  "GNOME_KEYRING_CONTROL",
  "GNOME_KEYRING_PID",
  "KWALLET_FOLDER"
]);

export interface IsolationProfile {
  readonly geminiDir: string;
  readonly appDataDir: string;
  readonly dataDir: string;
  readonly isolated: boolean;
  readonly disableTelemetry: boolean;
  readonly keyringIsolated: boolean;
  readonly proxyConfigured: boolean;
}

export interface IsolationOptions {
  readonly appDataDir?: string;
  readonly disableTelemetry?: boolean;
  readonly platform?: NodeJS.Platform;
}

export interface IsolationHealthReport {
  readonly isolated: boolean;
  readonly geminiDir: string;
  readonly appDataDir: string;
  readonly dataDir: string;
  readonly disableTelemetry: boolean;
  readonly keyringIsolated: boolean;
  readonly proxyConfigured: boolean;
  readonly installationIdPresent: boolean;
  readonly oauthTokenPresent: boolean;
  readonly oauthTokenPermissionsOk: boolean;
  readonly legacyTokenDetected: boolean;
  readonly mcpConfigPermissionsOk: boolean;
  readonly issues: readonly string[];
}

export function validateAppDataDirName(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed === "." ||
    trimmed === ".." ||
    path.isAbsolute(trimmed) ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    !SAFE_APP_DATA_DIR.test(trimmed)
  ) {
    throw new Error(
      `Invalid appDataDir "${value}": must be a single relative directory name matching /^[A-Za-z0-9._-]+$/`
    );
  }
  return trimmed;
}

export function expandGeminiHomePath(
  rawValue: string,
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): string {
  const trimmed = rawValue.trim();
  const homePrefix = platform === "win32" ? /^~(?:[\\/]|$)/ : /^~(?:\/|$)/;
  if (homePrefix.test(trimmed)) {
    const home = (platform === "win32" ? environment.USERPROFILE : environment.HOME)?.trim() || homedir();
    return path.resolve(path.join(home, trimmed.slice(1)));
  }
  if (trimmed.startsWith("~")) {
    throw new Error(
      `Unsupported named-user path in GEMINI_HOME ("${trimmed}"); use an absolute path or ~/...`
    );
  }
  return path.resolve(trimmed);
}

export function resolveIsolationProfile(
  environment: NodeJS.ProcessEnv = process.env,
  options: IsolationOptions = {}
): IsolationProfile {
  const platform = options.platform ?? process.platform;
  const home = (platform === "win32" ? environment.USERPROFILE : environment.HOME)?.trim() || homedir();
  const rawGeminiHome = environment.GEMINI_HOME?.trim();
  const geminiDir = rawGeminiHome
    ? expandGeminiHomePath(rawGeminiHome, environment, platform)
    : path.resolve(path.join(home, ".gemini"));

  const rawAppDataDir =
    environment.PASEO_AGY_ACP_APP_DATA_DIR?.trim() ||
    options.appDataDir?.trim() ||
    DEFAULT_APP_DATA_DIR;
  const appDataDir = validateAppDataDirName(rawAppDataDir);
  const dataDir = path.join(geminiDir, appDataDir);
  const isolated = Boolean(rawGeminiHome) || appDataDir !== DEFAULT_APP_DATA_DIR;
  const disableTelemetry = options.disableTelemetry ?? true;
  const keyringIsolated = platform === "linux";
  const proxyConfigured = Boolean(
    environment.PASEO_AGY_ACP_PROXY_URL?.trim() ||
    environment.HTTPS_PROXY?.trim() ||
    environment.https_proxy?.trim()
  );

  return Object.freeze({
    geminiDir,
    appDataDir,
    dataDir,
    isolated,
    disableTelemetry,
    keyringIsolated,
    proxyConfigured
  });
}

/**
 * Ensures the account profile directory tree (`<geminiDir>`, `<dataDir>`,
 * `<geminiDir>/config`, and default `config/mcp_config.json`) exists with
 * owner-only permissions on POSIX without copying any state from host defaults
 * or overwriting existing files.
 */
export async function prepareIsolatedDirectory(
  profile: IsolationProfile,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  const dirMode = platform === "win32" ? undefined : 0o700;
  const fileMode = platform === "win32" ? undefined : 0o600;
  const configDir = path.join(profile.geminiDir, "config");
  const mcpConfigPath = path.join(configDir, "mcp_config.json");

  await mkdir(profile.geminiDir, { recursive: true, mode: dirMode });
  await mkdir(profile.dataDir, { recursive: true, mode: dirMode });
  await mkdir(configDir, { recursive: true, mode: dirMode });

  try {
    await writeFile(mcpConfigPath, DEFAULT_MCP_CONFIG_CONTENT, {
      encoding: "utf8",
      flag: "wx",
      mode: fileMode
    });
  } catch (error) {
    if (!isRecord(error) || error.code !== "EEXIST") throw error;
  }

  if (platform !== "win32") {
    try {
      const info = await stat(mcpConfigPath);
      if (info.isFile() && (info.mode & 0o077) !== 0) {
        await chmod(mcpConfigPath, 0o600);
      }
    } catch {
      // File not accessible; nothing to tighten.
    }
  }
}

/**
 * Builds the 4-layer isolated child environment:
 * - Applies per-provider proxy egress (`PASEO_AGY_ACP_PROXY_URL`)
 * - Strips Linux desktop keyring env vars so OAuth tokens are stored inside
 *   the account's own `<geminiDir>/<appDataDir>` directory
 */
export function isolatedKernelEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...providerProxyEnvironment(environment) };
  if (platform === "linux") {
    for (const key of LINUX_KEYRING_ENV_KEYS) {
      delete next[key];
    }
  }
  return next;
}

export function isolationSpawnArgs(profile: IsolationProfile): string[] {
  const args = [
    "--gemini-dir",
    profile.geminiDir,
    "--app-data-dir",
    profile.appDataDir
  ];
  if (profile.disableTelemetry) {
    args.push("--disable-telemetry");
  }
  return args;
}

/** Read-only 4-layer isolation audit used by `--doctor` (never reads token contents). */
export async function inspectIsolationHealth(
  profile: IsolationProfile,
  platform: NodeJS.Platform = process.platform
): Promise<IsolationHealthReport> {
  const issues: string[] = [];
  let installationIdPresent = false;
  let oauthTokenPresent = false;
  let oauthTokenPermissionsOk = true;
  let legacyTokenDetected = false;
  let mcpConfigPermissionsOk = true;

  try {
    const idStat = await stat(path.join(profile.dataDir, "installation_id"));
    installationIdPresent = idStat.isFile() && idStat.size > 0;
  } catch {
    installationIdPresent = false;
  }

  const oauthTokenPath = path.join(profile.dataDir, "antigravity-oauth-token");
  try {
    const tokenStat = await stat(oauthTokenPath);
    oauthTokenPresent = tokenStat.isFile() && tokenStat.size > 0;
    if (platform !== "win32" && oauthTokenPresent && (tokenStat.mode & 0o077) !== 0) {
      oauthTokenPermissionsOk = false;
      issues.push(`antigravity-oauth-token 权限过宽（${oauthTokenPath}），建议设为 0600。`);
    }
  } catch {
    oauthTokenPresent = false;
  }

  if (!oauthTokenPresent) {
    try {
      const legacyStat = await stat(path.join(profile.geminiDir, "antigravity-acp", "acp_token.json"));
      legacyTokenDetected = legacyStat.isFile() && legacyStat.size > 0;
    } catch {
      legacyTokenDetected = false;
    }
  }

  if (platform !== "win32") {
    const mcpConfigPath = path.join(profile.geminiDir, "config", "mcp_config.json");
    try {
      const info = await stat(mcpConfigPath);
      // antigravity-cli may touch an empty 0-byte placeholder on first migration under default umask;
      // only non-empty mcp_config.json files can contain credentials/endpoints to protect.
      if (info.isFile() && info.size > 0 && (info.mode & 0o077) !== 0) {
        mcpConfigPermissionsOk = false;
        issues.push(`mcp_config.json 权限过宽（${mcpConfigPath}），建议设为 0600。`);
      }
    } catch {
      // File not created yet; nothing to warn about.
    }
  }

  return Object.freeze({
    isolated: profile.isolated,
    geminiDir: profile.geminiDir,
    appDataDir: profile.appDataDir,
    dataDir: profile.dataDir,
    disableTelemetry: profile.disableTelemetry,
    keyringIsolated: profile.keyringIsolated,
    proxyConfigured: profile.proxyConfigured,
    installationIdPresent,
    oauthTokenPresent,
    oauthTokenPermissionsOk,
    legacyTokenDetected,
    mcpConfigPermissionsOk,
    issues
  });
}
