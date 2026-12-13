#!/usr/bin/env node
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { OFFICIAL_KERNEL_VERSION } from "./official-kernel/ensure-managed-kernel.js";
import { checkEgress, providerProxyEnvironment } from "./official-kernel/egress.js";
import { resolveAcpKernel } from "./official-kernel/kernel.js";
import { inspectOfficialKernel, prepareOfficialKernel } from "./official-kernel/kernel-commands.js";
import { runOfficialLogin } from "./official-kernel/login.js";
import { runOfficialKernel } from "./official-kernel/run.js";

const argv = process.argv;
const require = createRequire(import.meta.url);
const packageJson = require(
  existsSync(new URL("../package.json", import.meta.url))
    ? "../package.json"
    : "../../package.json"
) as { version?: string };

const version = packageJson.version ?? "0.0.0";

if (argv.includes("--version")) {
  // 保留旧版已支持的退出开关，让能力探测不会落入普通 ACP 启动。
  process.stdout.write(
    argv.includes("--capabilities")
      ? `${JSON.stringify({
          name: "paseo-agy-acp",
          version,
          kernelVersion: OFFICIAL_KERNEL_VERSION,
          capabilities: { managedKernel: OFFICIAL_KERNEL_VERSION, isolation: 4 }
        })}\n`
      : `${version}\n`
  );
} else if (argv.includes("--doctor") || argv.includes("--prepare-kernel")) {
  try {
    resolveAcpKernel(process.env, argv);
    const report = argv.includes("--prepare-kernel")
      ? await prepareOfficialKernel(process.env, version)
      : await inspectOfficialKernel(process.env, version);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = report.ready ? 0 : 1;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
} else {
  try {
    const env = providerProxyEnvironment(process.env);
    if (argv[2] === "--check-egress") {
      process.stdout.write(`${await checkEgress(env, argv[3])}\n`);
    } else if (argv.includes("--usage")) {
      process.stderr.write(
        "paseo-agy-acp v3.0.0 removed --usage account quota polling: antigravity-cli 1.5.29 does not expose a read-only account quota ACP RPC, and consumer OAuth automated quota polling is disallowed. Session context/token usage (usage_update) is passed through natively during ACP sessions.\n"
      );
      process.exitCode = 1;
    } else if (argv.includes("--login")) {
      process.exit(await runOfficialLogin(env, version));
    } else {
      resolveAcpKernel(env, argv);
      await runOfficialKernel({ env, version });
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
