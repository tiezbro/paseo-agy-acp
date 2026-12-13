import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";
import { ensureManagedOfficialKernel } from "./ensure-managed-kernel.js";
import {
  isolatedKernelEnvironment,
  prepareIsolatedDirectory,
  resolveIsolationProfile
} from "./isolation.js";
import { ensureDefaultProviderConfig, readProtocolConfig } from "./protocol-config.js";
import { officialSpawnArgs, terminateKernelProcess } from "./spawn.js";

/**
 * Runs the official `antigravity acp --login` flow under the exact same 4-layer
 * multi-account isolation profile and proxy egress as ACP runtime.
 */
export async function runOfficialLogin(
  environment: NodeJS.ProcessEnv = process.env,
  _version = "0.0.0",
  input?: Readable
): Promise<number> {
  try {
    const config = await readProtocolConfig(environment);
    const isolation = resolveIsolationProfile(environment, {
      appDataDir: config.appDataDir,
      disableTelemetry: config.disableTelemetry
    });
    await prepareIsolatedDirectory(isolation);
    await ensureDefaultProviderConfig(environment);
    const binary = await ensureManagedOfficialKernel(environment);
    if (!existsSync(binary)) {
      throw new Error(
        `official Antigravity ACP kernel is missing at ${binary}; run --prepare-kernel or set PASEO_AGY_ACP_OFFICIAL_BIN`
      );
    }

    const args = officialSpawnArgs(binary, {
      mode: "login",
      isolation,
      config
    });
    const childEnv = isolatedKernelEnvironment({
      ...environment,
      PASEO_AGY_ACP_OFFICIAL_BIN: binary
    });

    process.stderr.write(
      `Starting official Antigravity ACP login (${isolation.dataDir}).\n`
    );

    const customInput = input !== undefined && input !== process.stdin;
    const child = spawn(binary, args, {
      cwd: path.dirname(binary),
      env: childEnv,
      stdio: customInput ? ["pipe", "pipe", "pipe"] : "inherit"
    });

    if (customInput) {
      if (child.stdin) input.pipe(child.stdin);
      child.stdout?.pipe(process.stderr);
      child.stderr?.pipe(process.stderr);
    }

    return await new Promise<number>((resolve) => {
      let settled = false;
      const done = (code: number) => {
        if (settled) return;
        settled = true;
        process.off("SIGINT", onSignal);
        process.off("SIGTERM", onSignal);
        resolve(code);
      };
      const onSignal = (signal: NodeJS.Signals) => {
        terminateKernelProcess(child, signal);
      };
      process.on("SIGINT", onSignal);
      process.on("SIGTERM", onSignal);

      child.once("error", (error) => {
        process.stderr.write(`${error.message}\n`);
        done(1);
      });
      child.once("close", (code) => {
        done(code ?? 1);
      });
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
