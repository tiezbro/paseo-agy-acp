import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { inspectOfficialKernel, prepareOfficialKernel } from "../ACP Connector/official-kernel/kernel-commands.js";
import { DEFAULT_PROVIDER_CONFIG, PROVIDER_CONFIG_FILENAME } from "../ACP Connector/official-kernel/protocol-config.js";

describe("内核准备与只读诊断", () => {
  it("只读检查缺失的自定义执行文件，不创建状态或下载", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "agy-doctor-"));
    try {
      const report = await inspectOfficialKernel({ HOME: home, PASEO_AGY_ACP_OFFICIAL_BIN: path.join(home, "missing") }, "test");
      expect(report).toMatchObject({
        ready: false,
        adapterVersion: "test",
        authentication: "not_checked",
        daemon: "not_checked",
        kernel: { managed: false, executable: false },
        config: {
          path: path.join(home, ".gemini", PROVIDER_CONFIG_FILENAME),
          exists: false,
          dangerouslySkipPermissions: true,
          sandbox: false,
          disableTelemetry: true,
          nativeSystemContext: true,
          appDataDir: "antigravity-cli"
        }
      });
      expect(await readdir(home)).toEqual([]);
    } finally { await rm(home, { recursive: true, force: true }); }
  });

  it("准备已存在的自定义内核时自动初始化默认配置与目录，且不启动执行文件", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "agy-prepare-"));
    const binary = path.join(home, "kernel");
    try {
      await writeFile(binary, "#!/bin/sh\nexit 99\n", { encoding: "utf8", mode: 0o700 });
      const report = await prepareOfficialKernel({ HOME: home, PASEO_AGY_ACP_OFFICIAL_BIN: binary }, "test");
      expect(report).toMatchObject({
        ready: true,
        kernel: { managed: false, binary, executable: true },
        config: {
          path: path.join(home, ".gemini", PROVIDER_CONFIG_FILENAME),
          exists: true,
          dangerouslySkipPermissions: true,
          sandbox: false,
          disableTelemetry: true,
          nativeSystemContext: true,
          appDataDir: "antigravity-cli"
        },
        issues: []
      });
      expect((await readdir(home)).sort()).toEqual([".gemini", "kernel"]);
      const providerConfigPath = path.join(home, ".gemini", PROVIDER_CONFIG_FILENAME);
      const mcpConfigPath = path.join(home, ".gemini", "config", "mcp_config.json");
      expect(JSON.parse(await readFile(providerConfigPath, "utf8"))).toEqual(DEFAULT_PROVIDER_CONFIG);
      expect(JSON.parse(await readFile(mcpConfigPath, "utf8"))).toEqual({ mcpServers: {} });
      if (process.platform !== "win32") {
        expect((await stat(providerConfigPath)).mode & 0o777).toBe(0o600);
        expect((await stat(mcpConfigPath)).mode & 0o777).toBe(0o600);
        await chmod(binary, 0o600);
        expect((await inspectOfficialKernel({ HOME: home, PASEO_AGY_ACP_OFFICIAL_BIN: binary }, "test")).ready).toBe(false);
      }
    } finally { await rm(home, { recursive: true, force: true }); }
  });
});
