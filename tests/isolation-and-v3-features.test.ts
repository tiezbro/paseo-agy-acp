import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_APP_DATA_DIR,
  expandGeminiHomePath,
  inspectIsolationHealth,
  isolatedKernelEnvironment,
  isolationSpawnArgs,
  LINUX_KEYRING_ENV_KEYS,
  prepareIsolatedDirectory,
  resolveIsolationProfile,
  validateAppDataDirName
} from "../ACP Connector/official-kernel/isolation.js";
import { inspectOfficialKernel } from "../ACP Connector/official-kernel/kernel-commands.js";
import type { JsonRpcMessage, JsonRpcRequest } from "../ACP Connector/official-kernel/json-rpc.js";
import { createNdjsonParser, encodeNdjson } from "../ACP Connector/official-kernel/ndjson.js";
import {
  DEFAULT_PROVIDER_CONFIG,
  ensureDefaultProviderConfig,
  PROVIDER_CONFIG_FILENAME
} from "../ACP Connector/official-kernel/protocol-config.js";
import { OfficialKernelProxy } from "../ACP Connector/official-kernel/proxy.js";
import { SessionSkillMcpServer } from "../ACP Connector/official-kernel/skill-mcp.js";

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe("v3.1.0 四重隔离、默认配置初始化与 --doctor 审计", () => {
  it("校验 appDataDir 单段相对目录名并拒绝绝对路径、穿越或非法字符", () => {
    expect(validateAppDataDirName("antigravity-cli")).toBe("antigravity-cli");
    expect(validateAppDataDirName("account_pro-1.0")).toBe("account_pro-1.0");
    for (const invalid of ["", " ", ".", "..", "/tmp/x", "a/b", "a\\b", "../escape", "bad space"]) {
      expect(() => validateAppDataDirName(invalid)).toThrow(/Invalid appDataDir/);
    }
  });

  it("展开 GEMINI_HOME 的 ~ 前缀并拒绝未明确的 ~user 语法", () => {
    expect(expandGeminiHomePath("~/accounts/pro", { HOME: "/home/alice" }, "linux")).toBe("/home/alice/accounts/pro");
    expect(() => expandGeminiHomePath("~bob/accounts", { HOME: "/home/alice" }, "linux")).toThrow(/named-user/);
  });

  it("解析四重隔离档案、创建 0700 目录与默认 0600 配置文件并剥离 Linux keyring 环境变量", async () => {
    const home = await makeTempDir("agy-isolation-home-");
    const env: NodeJS.ProcessEnv = {
      HOME: home,
      GEMINI_HOME: "~/accounts/acct-a",
      PASEO_AGY_ACP_PROXY_URL: "http://127.0.0.1:8080",
      DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
      GNOME_KEYRING_CONTROL: "/run/user/1000/keyring",
      GNOME_KEYRING_PID: "4242",
      KWALLET_FOLDER: "Passwords"
    };

    const profile = resolveIsolationProfile(env, { platform: "linux" });
    expect(profile).toEqual({
      geminiDir: path.join(home, "accounts", "acct-a"),
      appDataDir: DEFAULT_APP_DATA_DIR,
      dataDir: path.join(home, "accounts", "acct-a", DEFAULT_APP_DATA_DIR),
      isolated: true,
      disableTelemetry: true,
      keyringIsolated: true,
      proxyConfigured: true
    });
    expect(isolationSpawnArgs(profile)).toEqual([
      "--gemini-dir",
      profile.geminiDir,
      "--app-data-dir",
      DEFAULT_APP_DATA_DIR,
      "--disable-telemetry"
    ]);

    await prepareIsolatedDirectory(profile, process.platform);
    const created = await ensureDefaultProviderConfig(env, process.platform);
    expect(created).toBe(true);
    const mcpConfigPath = path.join(profile.geminiDir, "config", "mcp_config.json");
    const providerConfigPath = path.join(profile.geminiDir, PROVIDER_CONFIG_FILENAME);
    expect(JSON.parse(await readFile(mcpConfigPath, "utf8"))).toEqual({ mcpServers: {} });
    expect(JSON.parse(await readFile(providerConfigPath, "utf8"))).toEqual(DEFAULT_PROVIDER_CONFIG);

    // Existing custom configs must never be overwritten on re-initialization.
    await writeFile(providerConfigPath, JSON.stringify({ sandbox: true }), "utf8");
    await writeFile(mcpConfigPath, JSON.stringify({ mcpServers: { local: {} } }), "utf8");
    await prepareIsolatedDirectory(profile, process.platform);
    expect(await ensureDefaultProviderConfig(env, process.platform)).toBe(false);
    expect(JSON.parse(await readFile(providerConfigPath, "utf8"))).toEqual({ sandbox: true });
    expect(JSON.parse(await readFile(mcpConfigPath, "utf8"))).toEqual({ mcpServers: { local: {} } });

    // Explicit PASEO_AGY_ACP_CONFIG skips auto-creating a default file.
    const explicitPath = path.join(home, "explicit-config.json");
    expect(await ensureDefaultProviderConfig({ ...env, PASEO_AGY_ACP_CONFIG: explicitPath }, process.platform)).toBe(false);
    await expect(stat(explicitPath)).rejects.toMatchObject({ code: "ENOENT" });

    if (process.platform !== "win32") {
      expect((await stat(profile.geminiDir)).mode & 0o777).toBe(0o700);
      expect((await stat(profile.dataDir)).mode & 0o777).toBe(0o700);
      expect((await stat(mcpConfigPath)).mode & 0o777).toBe(0o600);
      expect((await stat(providerConfigPath)).mode & 0o777).toBe(0o600);
    }

    const childEnv = isolatedKernelEnvironment(env, "linux");
    for (const key of LINUX_KEYRING_ENV_KEYS) {
      expect(childEnv[key]).toBeUndefined();
    }
    expect(childEnv.HTTPS_PROXY).toBe("http://127.0.0.1:8080/");
    expect(childEnv.NO_PROXY).toContain("127.0.0.1");
  });

  it("单账号模式（未设 GEMINI_HOME）同样自动初始化 ~/.gemini/paseo-agy-acp.json 与 config/mcp_config.json", async () => {
    const home = await makeTempDir("agy-single-home-");
    const env: NodeJS.ProcessEnv = { HOME: home };
    const profile = resolveIsolationProfile(env, { platform: process.platform });
    expect(profile.isolated).toBe(false);
    await prepareIsolatedDirectory(profile, process.platform);
    expect(await ensureDefaultProviderConfig(env, process.platform)).toBe(true);
    expect(JSON.parse(await readFile(path.join(home, ".gemini", PROVIDER_CONFIG_FILENAME), "utf8"))).toEqual(DEFAULT_PROVIDER_CONFIG);
    expect(JSON.parse(await readFile(path.join(home, ".gemini", "config", "mcp_config.json"), "utf8"))).toEqual({ mcpServers: {} });
  });

  it("inspectIsolationHealth 与 --doctor 审计 installation_id、OAuth 凭据权限、旧版 v2 迁移提示与 mcp_config.json 权限", async () => {
    const home = await makeTempDir("agy-isolation-health-");
    const geminiDir = path.join(home, "acct-health");
    const binary = path.join(home, "fake-kernel");
    await writeFile(binary, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    const env: NodeJS.ProcessEnv = { HOME: home, GEMINI_HOME: geminiDir, PASEO_AGY_ACP_OFFICIAL_BIN: binary };
    const profile = resolveIsolationProfile(env);
    await prepareIsolatedDirectory(profile);
    await ensureDefaultProviderConfig(env);
    await writeFile(path.join(profile.dataDir, "installation_id"), "uuid-account-a\n", "utf8");

    // Legacy v2 token without v3 oauth token produces non-blocking migrationHint.
    const legacyDir = path.join(geminiDir, "antigravity-acp");
    await mkdir(legacyDir, { recursive: true });
    await writeFile(path.join(legacyDir, "acp_token.json"), '{"synthetic":true}\n', { mode: 0o600 });

    const beforeLogin = await inspectOfficialKernel(env, "3.1.0");
    expect(beforeLogin.ready).toBe(true);
    expect(beforeLogin.isolation.oauthTokenPresent).toBe(false);
    expect(beforeLogin.isolation.oauthTokenPermissionsOk).toBe(true);
    expect(beforeLogin.isolation.legacyTokenDetected).toBe(true);
    expect(beforeLogin.migrationHint).toContain("--login");
    expect(beforeLogin.config).toEqual({
      path: path.join(geminiDir, PROVIDER_CONFIG_FILENAME),
      exists: true,
      dangerouslySkipPermissions: true,
      sandbox: false,
      disableTelemetry: true,
      nativeSystemContext: true,
      appDataDir: DEFAULT_APP_DATA_DIR
    });

    // Once v3 antigravity-oauth-token exists with 0600, legacy hint clears.
    const oauthTokenPath = path.join(profile.dataDir, "antigravity-oauth-token");
    await writeFile(oauthTokenPath, "synthetic-v3-token\n", { mode: 0o600 });
    const afterLogin = await inspectOfficialKernel(env, "3.1.0");
    expect(afterLogin.ready).toBe(true);
    expect(afterLogin.isolation.installationIdPresent).toBe(true);
    expect(afterLogin.isolation.oauthTokenPresent).toBe(true);
    expect(afterLogin.isolation.oauthTokenPermissionsOk).toBe(true);
    expect(afterLogin.isolation.legacyTokenDetected).toBe(false);
    expect(afterLogin.migrationHint).toBeUndefined();

    if (process.platform !== "win32") {
      // Loose OAuth token permissions trigger warning and ready=false.
      await chmod(oauthTokenPath, 0o644);
      const looseToken = await inspectOfficialKernel(env, "3.1.0");
      expect(looseToken.ready).toBe(false);
      expect(looseToken.isolation.oauthTokenPermissionsOk).toBe(false);
      expect(looseToken.issues.some(issue => issue.includes("antigravity-oauth-token"))).toBe(true);
      await chmod(oauthTokenPath, 0o600);

      const mcpConfigDir = path.join(geminiDir, "config");
      const mcpConfig = path.join(mcpConfigDir, "mcp_config.json");
      // antigravity-cli creates a 0-byte placeholder on first migration; --doctor must not false-fail on it.
      await writeFile(mcpConfig, "", { mode: 0o644 });
      await chmod(mcpConfig, 0o644);
      const emptyPlaceholder = await inspectIsolationHealth(profile);
      expect(emptyPlaceholder.mcpConfigPermissionsOk).toBe(true);

      await writeFile(mcpConfig, "{}\n", { mode: 0o644 });
      await chmod(mcpConfig, 0o644);
      const report = await inspectOfficialKernel(env, "3.1.0");
      expect(report.kernelVersion).toBe("1.6.2");
      expect(report.ready).toBe(false);
      expect(report.isolation.mcpConfigPermissionsOk).toBe(false);
      expect(report.issues.some(issue => issue.includes("0600"))).toBe(true);

      // Next startup proactively tightens permissions to 0600.
      await prepareIsolatedDirectory(profile, process.platform);
      expect((await stat(mcpConfig)).mode & 0o777).toBe(0o600);
      const tightened = await inspectIsolationHealth(profile);
      expect(tightened.mcpConfigPermissionsOk).toBe(true);
    }
  });
});

describe("v3.0.0 技能 MCP 急加载与 session/fork 生命周期", () => {
  it("paseo_skills 在 tools/list 中标记 antigravity/alwaysLoad: true", async () => {
    const server = new SessionSkillMcpServer({});
    try {
      const { server: endpoint } = await server.register(process.cwd());
      const response = await fetch(endpoint.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        result: { tools: Array<{ name: string; _meta?: Record<string, unknown> }> };
      };
      expect(body.result.tools).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "list_skills", _meta: { "antigravity/alwaysLoad": true } }),
          expect.objectContaining({ name: "read_skill", _meta: { "antigravity/alwaysLoad": true } })
        ])
      );
    } finally {
      await server.close();
    }
  });

  it("session/fork 继承父会话 cwd、分配独立技能 MCP token 且互不影响 session/close", async () => {
    const workspace = await makeTempDir("agy-fork-ws-");
    const child = Object.assign(new EventEmitter(), {
      pid: process.pid,
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough()
    });
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const toKernel: JsonRpcRequest[] = [];
    const toClient: JsonRpcMessage[] = [];
    child.stdin.on("data", createNdjsonParser(message => toKernel.push(message as JsonRpcRequest)));
    stdout.on("data", createNdjsonParser(message => toClient.push(message)));

    const running = new OfficialKernelProxy({
      child: child as unknown as ChildProcessWithoutNullStreams,
      stdin,
      stdout,
      env: {},
      version: "3.0.0"
    }).start();

    const send = (id: number, method: string, params: unknown) =>
      stdin.write(encodeNdjson({ jsonrpc: "2.0", id, method, params }));
    const reply = (id: number, result: unknown) =>
      child.stdout.write(encodeNdjson({ jsonrpc: "2.0", id, result }));

    try {
      send(1, "session/new", { cwd: workspace, mcpServers: [] });
      await vi.waitFor(() => expect(toKernel.some(msg => msg.id === 1)).toBe(true));
      const newReq = toKernel.find(msg => msg.id === 1)!.params as {
        mcpServers: Array<{ name: string; url: string }>;
        _meta?: { antigravity?: { eagerMcpServers?: string[] } };
      };
      const parentUrl = newReq.mcpServers.find(s => s.name === "paseo_skills")!.url;
      expect(newReq._meta?.antigravity?.eagerMcpServers).toContain("paseo_skills");
      reply(1, { sessionId: "parent-1" });

      // session/fork omits cwd; proxy inherits parent-1's cwd and mints an independent token.
      send(2, "session/fork", { sessionId: "parent-1", messageId: "step-42", mcpServers: [] });
      await vi.waitFor(() => expect(toKernel.some(msg => msg.id === 2)).toBe(true));
      const forkReq = toKernel.find(msg => msg.id === 2)!.params as {
        cwd?: string;
        messageId?: string;
        mcpServers: Array<{ name: string; url: string }>;
        _meta?: { antigravity?: { eagerMcpServers?: string[] } };
      };
      expect(forkReq.cwd).toBe(workspace);
      expect(forkReq.messageId).toBe("step-42");
      expect(forkReq._meta?.antigravity?.eagerMcpServers).toContain("paseo_skills");
      const forkUrl = forkReq.mcpServers.find(s => s.name === "paseo_skills")!.url;
      expect(forkUrl).not.toBe(parentUrl);
      reply(2, { sessionId: "fork-2" });

      // Closing parent-1 revokes parentUrl without revoking forkUrl.
      send(3, "session/close", { sessionId: "parent-1" });
      await vi.waitFor(() => expect(toKernel.some(msg => msg.id === 3)).toBe(true));
      reply(3, {});
      await vi.waitFor(() => expect(toClient.some(msg => "id" in msg && msg.id === 3)).toBe(true));

      const parentRes = await fetch(parentUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: {} })
      });
      expect(parentRes.status).toBe(404);

      const forkRes = await fetch(forkUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: {} })
      });
      expect(forkRes.status).toBe(200);

      // Closing fork-2 revokes forkUrl.
      send(4, "session/close", { sessionId: "fork-2" });
      await vi.waitFor(() => expect(toKernel.some(msg => msg.id === 4)).toBe(true));
      reply(4, {});
      await vi.waitFor(() => expect(toClient.some(msg => "id" in msg && msg.id === 4)).toBe(true));

      const forkAfterClose = await fetch(forkUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: {} })
      });
      expect(forkAfterClose.status).toBe(404);
    } finally {
      child.emit("close", 0);
      await running;
    }
  });
});
