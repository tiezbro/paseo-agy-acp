import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { managedOfficialBinaryPath } from "./ensure-managed-kernel.js";
import {
  isolatedKernelEnvironment,
  isolationSpawnArgs,
  resolveIsolationProfile,
  type IsolationProfile
} from "./isolation.js";
import type { ProviderProtocolConfig } from "./protocol-config.js";

export const DEFAULT_OFFICIAL_BIN = managedOfficialBinaryPath(homedir());

export interface OfficialSpawnOptions {
  readonly mode?: "acp" | "login";
  readonly isolation?: IsolationProfile;
  readonly config?: ProviderProtocolConfig;
  readonly platform?: NodeJS.Platform;
  readonly detached?: boolean;
}

export function resolveOfficialBinary(environment: NodeJS.ProcessEnv = process.env): string {
  const configured = environment.PASEO_AGY_ACP_OFFICIAL_BIN?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_OFFICIAL_BIN;
}

export function officialSpawnArgs(
  _binary: string,
  options: OfficialSpawnOptions = {}
): string[] {
  const mode = options.mode ?? "acp";
  const args = mode === "login"
    ? ["acp", "--login"]
    : ["acp", "--process-per-session"];

  if (options.isolation) {
    args.push(...isolationSpawnArgs(options.isolation));
  }
  const config = options.config;
  if (mode === "acp") {
    if (config?.sandbox) args.push("--sandbox");
    if (config?.dangerouslySkipPermissions !== false) args.push("--dangerously-skip-permissions");
    if (config?.agent) args.push("--agent", config.agent);
    if (config?.addDirs) {
      for (const dir of config.addDirs) {
        args.push("--add-dir", dir);
      }
    }
  }
  return args;
}

/**
 * Terminates the spawned kernel child (and its process group on POSIX when
 * spawned detached) so `--process-per-session` worker children do not outlive
 * the adapter.
 */
export function terminateKernelProcess(
  child: Pick<ChildProcessWithoutNullStreams, "pid" | "kill">,
  signal: NodeJS.Signals = "SIGTERM",
  platform: NodeJS.Platform = process.platform
): void {
  if (platform !== "win32" && typeof child.pid === "number" && child.pid > 0) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Fall back to direct child kill if process group no longer exists or is not detached.
    }
  }
  try {
    child.kill?.(signal);
  } catch {
    // Process already exited.
  }
}

export function spawnOfficialKernel(
  environment: NodeJS.ProcessEnv = process.env,
  options: OfficialSpawnOptions = {}
): ChildProcessWithoutNullStreams {
  const platform = options.platform ?? process.platform;
  const binary = resolveOfficialBinary(environment);
  if (!existsSync(binary)) {
    throw new Error(
      `official Antigravity ACP kernel is missing at ${binary}; run --prepare-kernel or set PASEO_AGY_ACP_OFFICIAL_BIN`
    );
  }
  const isolation = options.isolation ?? resolveIsolationProfile(environment, {
    appDataDir: options.config?.appDataDir,
    disableTelemetry: options.config?.disableTelemetry,
    platform
  });
  const env = isolatedKernelEnvironment(environment, platform);
  const args = officialSpawnArgs(binary, { ...options, isolation, platform });
  const detached = options.detached ?? (platform !== "win32");
  const child = spawn(binary, args, {
    cwd: path.dirname(binary),
    env,
    detached,
    stdio: ["pipe", "pipe", "pipe"]
  });
  if (child.stdin === null || child.stdout === null || child.stderr === null) {
    terminateKernelProcess(child, "SIGKILL", platform);
    throw new Error("official kernel stdio pipes are unavailable");
  }
  return child;
}
