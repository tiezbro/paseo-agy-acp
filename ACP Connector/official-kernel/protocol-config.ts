import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { isRecord } from "./json-rpc.js";

const OFFICIAL_SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SUBAGENT_TOOL = "start_subagent";

async function readOptionalJson(file: string, description: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as unknown;
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return undefined;
    throw new Error(`Cannot read ${description} at ${file}`);
  }
}

/** A configured provider opts in via its own GEMINI_HOME; never read the shared default. */
export async function readProtocolConfig(
  env: NodeJS.ProcessEnv,
  kernelDirectory: string
): Promise<{ subagentFilterDirectory?: string }> {
  let geminiHome = env.GEMINI_HOME;
  if (!geminiHome) return {};
  const homePrefix = process.platform === "win32" ? /^~(?:[\\/]|$)/ : /^~(?:\/|$)/;
  if (homePrefix.test(geminiHome)) {
    const home = (process.platform === "win32" ? env.USERPROFILE : env.HOME) || homedir();
    geminiHome = path.join(home, geminiHome.slice(1));
  } else if (geminiHome.startsWith("~")) {
    // Named-user expansion is kernel/platform specific; use an absolute path for that provider.
    return {};
  }
  const directory = path.resolve(kernelDirectory, geminiHome, "antigravity-acp");
  const file = path.join(directory, "config.json");
  const config = await readOptionalJson(file, "ACP protocol config");
  if (config === undefined) return {};
  if (!isRecord(config) || Object.keys(config).some(key => key !== "disableSubagents") ||
      ("disableSubagents" in config && typeof config.disableSubagents !== "boolean")) {
    throw new Error(`Invalid ACP protocol config at ${file}: expected an object with optional boolean disableSubagents`);
  }
  return config.disableSubagents === true ? { subagentFilterDirectory: directory } : {};
}

function toolNames(value: unknown): string[] | undefined {
  if (typeof value === "string") return value.split(",").map(name => name.trim()).filter(Boolean);
  if (Array.isArray(value)) return value.filter((name): name is string => typeof name === "string").map(name => name.trim());
  return undefined;
}

export async function disableSubagents(params: unknown, directory: string, restoring: boolean): Promise<unknown> {
  if (!isRecord(params)) return params;
  const meta = isRecord(params._meta) ? params._meta : {};
  const antigravity = isRecord(meta.antigravity) ? meta.antigravity : {};
  const legacy = isRecord(meta.agy) ? meta.agy : {};
  const enabled = toolNames("enabledTools" in antigravity ? antigravity.enabledTools : legacy.enabledTools);
  let disabled = toolNames("disabledTools" in antigravity ? antigravity.disabledTools : legacy.disabledTools);
  let savedEnabled: string[] | undefined;
  if (restoring) {
    const { sessionId } = params;
    if (typeof sessionId !== "string" || !OFFICIAL_SESSION_ID.test(sessionId)) {
      throw new Error("Cannot apply disableSubagents: expected an official Antigravity session ID");
    }
    // On restore the kernel replaces the entire saved filter if either client list is present.
    if (enabled === undefined && disabled === undefined) {
      const file = path.join(directory, "conversations", `${sessionId}.meta`);
      const saved = await readOptionalJson(file, "saved tool filter");
      if (saved !== undefined && (!isRecord(saved) || ("tool_filter" in saved && !isRecord(saved.tool_filter)))) {
        throw new Error(`Invalid saved tool filter at ${file}`);
      }
      if (isRecord(saved) && isRecord(saved.tool_filter)) {
        savedEnabled = toolNames(saved.tool_filter.enabledTools);
        disabled = toolNames(saved.tool_filter.disabledTools);
        if (("enabledTools" in saved.tool_filter && savedEnabled === undefined) ||
            ("disabledTools" in saved.tool_filter && disabled === undefined)) {
          throw new Error(`Invalid saved tool filter at ${file}`);
        }
      }
    }
  }
  return {
    ...params,
    _meta: {
      ...meta,
      antigravity: {
        ...antigravity,
        ...(savedEnabled === undefined ? {} : { enabledTools: savedEnabled }),
        disabledTools: [...new Set([...(disabled ?? []), SUBAGENT_TOOL])]
      }
    }
  };
}
