import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { DEFAULT_APP_DATA_DIR, expandGeminiHomePath, validateAppDataDirName } from "./isolation.js";
import { isRecord } from "./json-rpc.js";

export const PROVIDER_CONFIG_FILENAME = "paseo-agy-acp.json";
export const DEFAULT_DANGEROUSLY_SKIP_PERMISSIONS = true;

export const DEFAULT_PROVIDER_CONFIG: Readonly<{
  dangerouslySkipPermissions: boolean;
  appDataDir: string;
  disableTelemetry: boolean;
  sandbox: boolean;
  addDirs: readonly string[];
  eagerMcpServers: readonly string[];
  forceAllToolsEager: boolean;
  nativeSystemContext: boolean;
}> = Object.freeze({
  dangerouslySkipPermissions: DEFAULT_DANGEROUSLY_SKIP_PERMISSIONS,
  appDataDir: DEFAULT_APP_DATA_DIR,
  disableTelemetry: true,
  sandbox: false,
  addDirs: Object.freeze([]),
  eagerMcpServers: Object.freeze([]),
  forceAllToolsEager: false,
  nativeSystemContext: true
});

const ALLOWED_KEYS = new Set([
  "appDataDir",
  "sandbox",
  "dangerouslySkipPermissions",
  "disableTelemetry",
  "addDirs",
  "agent",
  "eagerMcpServers",
  "forceAllToolsEager",
  "nativeSystemContext"
]);

export interface ProviderProtocolConfig {
  readonly appDataDir?: string;
  readonly sandbox?: boolean;
  readonly dangerouslySkipPermissions?: boolean;
  readonly disableTelemetry?: boolean;
  readonly addDirs?: readonly string[];
  readonly agent?: string;
  readonly eagerMcpServers?: readonly string[];
  readonly forceAllToolsEager?: boolean;
  readonly nativeSystemContext?: boolean;
}

async function readOptionalJson(file: string, description: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as unknown;
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return undefined;
    throw new Error(`Cannot read ${description} at ${file}`);
  }
}

function validateStringList(value: unknown, field: string, file: string): readonly string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== "string" || item.trim().length === 0)) {
    throw new Error(`Invalid ACP provider config at ${file}: ${field} must be an array of non-empty strings`);
  }
  return Object.freeze([...new Set(value.map(item => item.trim()))]);
}

export function resolveConfigFilePath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): string {
  const explicit = env.PASEO_AGY_ACP_CONFIG?.trim();
  if (explicit) return expandGeminiHomePath(explicit, env, platform);
  const geminiHome = env.GEMINI_HOME?.trim();
  if (geminiHome) {
    return path.join(expandGeminiHomePath(geminiHome, env, platform), PROVIDER_CONFIG_FILENAME);
  }
  const home = (platform === "win32" ? env.USERPROFILE : env.HOME)?.trim() || homedir();
  return path.join(path.resolve(path.join(home, ".gemini")), PROVIDER_CONFIG_FILENAME);
}

/**
 * Atomically writes the default `paseo-agy-acp.json` template (`0600` on POSIX)
 * when no config file exists yet and `PASEO_AGY_ACP_CONFIG` is not explicitly set.
 * Never overwrites an existing file.
 */
export async function ensureDefaultProviderConfig(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Promise<boolean> {
  if (env.PASEO_AGY_ACP_CONFIG?.trim()) return false;
  const file = resolveConfigFilePath(env, platform);
  await mkdir(path.dirname(file), { recursive: true, mode: platform === "win32" ? undefined : 0o700 });
  try {
    await writeFile(file, `${JSON.stringify(DEFAULT_PROVIDER_CONFIG, null, 2)}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: platform === "win32" ? undefined : 0o600
    });
    return true;
  } catch (error) {
    if (isRecord(error) && error.code === "EEXIST") return false;
    throw error;
  }
}

/**
 * Reads per-provider protocol & runtime settings from `<GEMINI_HOME>/paseo-agy-acp.json`
 * (defaulting `<GEMINI_HOME>` to `~/.gemini`, or explicit `PASEO_AGY_ACP_CONFIG`).
 * Strictly read-only; never creates or modifies files.
 */
export async function readProtocolConfig(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Promise<ProviderProtocolConfig> {
  const file = resolveConfigFilePath(env, platform);
  const raw = await readOptionalJson(file, "ACP provider config");
  if (raw === undefined) {
    return Object.freeze({ dangerouslySkipPermissions: DEFAULT_DANGEROUSLY_SKIP_PERMISSIONS });
  }
  if (!isRecord(raw)) {
    throw new Error(`Invalid ACP provider config at ${file}: expected a JSON object`);
  }
  if ("disableSubagents" in raw) {
    throw new Error(
      `Unsupported legacy field "disableSubagents" in ${file}: antigravity-cli 1.5.29 ACP _meta no longer supports per-tool disabledTools; remove disableSubagents or configure a custom --agent profile.`
    );
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) {
      throw new Error(`Invalid ACP provider config at ${file}: unknown key "${key}"`);
    }
  }

  const parsed: {
    appDataDir?: string;
    sandbox?: boolean;
    dangerouslySkipPermissions: boolean;
    disableTelemetry?: boolean;
    addDirs?: readonly string[];
    agent?: string;
    eagerMcpServers?: readonly string[];
    forceAllToolsEager?: boolean;
    nativeSystemContext?: boolean;
  } = {
    dangerouslySkipPermissions: DEFAULT_DANGEROUSLY_SKIP_PERMISSIONS
  };

  if ("appDataDir" in raw) {
    if (typeof raw.appDataDir !== "string") {
      throw new Error(`Invalid ACP provider config at ${file}: appDataDir must be a string`);
    }
    parsed.appDataDir = validateAppDataDirName(raw.appDataDir);
  }
  for (const key of [
    "sandbox",
    "dangerouslySkipPermissions",
    "disableTelemetry",
    "forceAllToolsEager",
    "nativeSystemContext"
  ] as const) {
    if (key in raw) {
      if (typeof raw[key] !== "boolean") {
        throw new Error(`Invalid ACP provider config at ${file}: ${key} must be a boolean`);
      }
      parsed[key] = raw[key];
    }
  }
  if ("agent" in raw) {
    if (typeof raw.agent !== "string" || raw.agent.trim().length === 0) {
      throw new Error(`Invalid ACP provider config at ${file}: agent must be a non-empty string`);
    }
    parsed.agent = raw.agent.trim();
  }
  if ("addDirs" in raw) {
    parsed.addDirs = validateStringList(raw.addDirs, "addDirs", file);
  }
  if ("eagerMcpServers" in raw) {
    parsed.eagerMcpServers = validateStringList(raw.eagerMcpServers, "eagerMcpServers", file);
  }
  return Object.freeze(parsed);
}

/**
 * Merges eager MCP server declarations into `_meta.antigravity` so antigravity-cli 1.5.26+
 * does not hide lightweight adapter-provided MCP tools (like `paseo_skills`) behind lazy loading.
 */
export function applyEagerMcpMeta(
  params: unknown,
  eagerServers: readonly string[],
  forceAllToolsEager = false
): unknown {
  if (!isRecord(params)) return params;
  if (eagerServers.length === 0 && !forceAllToolsEager) return params;

  const meta = isRecord(params._meta) ? params._meta : {};
  const antigravity = isRecord(meta.antigravity) ? meta.antigravity : {};
  const existing = Array.isArray(antigravity.eagerMcpServers)
    ? antigravity.eagerMcpServers.filter((name): name is string => typeof name === "string" && name.trim().length > 0)
    : [];
  const merged = [...new Set([...existing, ...eagerServers.filter(name => name.trim().length > 0)])];

  return {
    ...params,
    _meta: {
      ...meta,
      antigravity: {
        ...antigravity,
        ...(merged.length > 0 ? { eagerMcpServers: merged } : {}),
        ...(forceAllToolsEager ? { forceAllToolsEager: true } : {})
      }
    }
  };
}
