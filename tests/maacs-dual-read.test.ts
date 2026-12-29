import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import {
  isMaacsHost,
  readPaseoDaemonAppendSystemPrompt,
  resolveHostAgentCwd,
  resolveHostAgentId,
  resolveHostWorkspaceId,
  resolvePaseoHome
} from "../ACP Connector/acp/session/paseo-context.js";
import { extractCwd } from "../ACP Connector/official-kernel/context.js";
import { describeOfficialModes, mapToOfficialModeId, rewriteModeFields } from "../ACP Connector/official-kernel/mode-map.js";
import { createNdjsonParser, encodeNdjson } from "../ACP Connector/official-kernel/ndjson.js";
import {
  PROVIDER_CONFIG_FILENAME,
  readProtocolConfig,
  resolveConfigFilePath
} from "../ACP Connector/official-kernel/protocol-config.js";
import { OfficialKernelProxy } from "../ACP Connector/official-kernel/proxy.js";
import { augmentAvailableCommands, discoverSkillCommands, resolveSkillRoots } from "../ACP Connector/official-kernel/skill-commands.js";
import { discoverReadableSkills, resolveSkillMcpServerName, SessionSkillMcpServer } from "../ACP Connector/official-kernel/skill-mcp.js";
import { isRecord, type JsonRpcMessage } from "../ACP Connector/official-kernel/json-rpc.js";

const tempDirs: string[] = [];
const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.allSettled(closers.splice(0).map(close => close()));
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function writeSkill(directory: string, name: string, description: string, body = "Skill body"): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`,
    "utf8"
  );
}

async function mcpRpc(
  url: string,
  method: string,
  params?: unknown,
  headers: Record<string, string> = {}
): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
  });
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

/** Spawns a fake ACP kernel that records requests, echoes MCP/mode payloads, and exercises MCP endpoints. */
function spawnDualReadKernel() {
  return spawn(
    process.execPath,
    [
      "-e",
      `const readline = require('node:readline');
      const send = message => process.stdout.write(JSON.stringify(message) + '\\n');
      let seq = 0;
      readline.createInterface({ input: process.stdin }).on('line', async line => {
        const m = JSON.parse(line);
        if (!('id' in m)) return;
        if (m.method === 'initialize') {
          send({
            jsonrpc: '2.0',
            id: m.id,
            result: {
              protocolVersion: m.params?.protocolVersion ?? 1,
              receivedClientInfo: m.params?.clientInfo ?? null,
              agentCapabilities: { _meta: { antigravity: { systemPrompt: { append: true } } } }
            }
          });
          return;
        }
        if (m.method === 'session/new' || m.method === 'session/load') {
          const sessionId = m.params?.sessionId || ('sess-' + (++seq));
          send({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId,
              update: {
                sessionUpdate: 'available_commands_update',
                availableCommands: [{ name: 'usage', description: 'Show usage' }]
              }
            }
          });
          send({
            jsonrpc: '2.0',
            id: m.id,
            result: {
              sessionId,
              received: m.params,
              modes: {
                currentModeId: 'default',
                availableModes: [
                  { id: 'default', name: 'Default', description: 'Default mode' },
                  { id: 'plan', name: 'Plan', description: 'Plan mode' },
                  { id: 'auto', name: 'Auto', description: 'Auto mode' }
                ]
              }
            }
          });
          return;
        }
        if (m.method === 'session/set_mode' || m.method === 'session/set_config_option') {
          send({ jsonrpc: '2.0', id: m.id, result: { received: m.params } });
          return;
        }
        send({ jsonrpc: '2.0', id: m.id, result: { received: m.params } });
      });`
    ],
    { stdio: ["pipe", "pipe", "pipe"] }
  );
}

async function startProxyHarness(env: NodeJS.ProcessEnv) {
  const child = spawnDualReadKernel();
  const input = new PassThrough();
  const output = new PassThrough();
  const proxy = new OfficialKernelProxy({ child, stdin: input, stdout: output, version: "3.2.0", env });
  const pending = new Map<number, (message: JsonRpcMessage) => void>();
  const notifications: JsonRpcMessage[] = [];
  output.on(
    "data",
    createNdjsonParser((message) => {
      if ("id" in message && typeof message.id === "number") {
        pending.get(message.id)?.(message);
        pending.delete(message.id);
      } else {
        notifications.push(message);
      }
    })
  );
  let seq = 0;
  const rpc = (method: string, params: unknown) =>
    new Promise<JsonRpcMessage>((resolve) => {
      const id = ++seq;
      pending.set(id, resolve);
      input.write(encodeNdjson({ jsonrpc: "2.0", id, method, params }));
    });
  const started = proxy.start();
  closers.push(async () => {
    input.end();
    await started;
  });
  return { rpc, notifications };
}

describe("MAACS v2.15.0 双读与技能隔断验收清单 (A1–E2)", () => {
  describe("A. 环境变量优先级与 Agent 记录解析 (A1–A6)", () => {
    it("A1: 同时设置 MAACS_HOME 与 PASEO_HOME 时优先 MAACS_HOME", () => {
      expect(resolvePaseoHome({ HOME: "/tmp/h", MAACS_HOME: " /tmp/m ", PASEO_HOME: "/tmp/p" })).toBe("/tmp/m");
      expect(isMaacsHost({ HOME: "/tmp/h", MAACS_HOME: "/tmp/m", PASEO_HOME: "/tmp/p" })).toBe(true);
    });

    it("A2: 未设 MAACS_HOME 但存在非空 MAACS_AGENT_ID 时推导为 <HOME>/.maacs，绝不落回 PASEO_HOME", () => {
      const env = { HOME: "/tmp/isolated-home", MAACS_HOME: "   ", MAACS_AGENT_ID: " 11111111-2222-3333-4444-555555555555 ", PASEO_HOME: "/tmp/p" };
      expect(resolvePaseoHome(env)).toBe(path.join("/tmp/isolated-home", ".maacs"));
      expect(isMaacsHost(env)).toBe(true);
    });

    it("A3: 未设 MAACS_HOME 与 MAACS_AGENT_ID、设置 PASEO_HOME 时解析为 PASEO_HOME", () => {
      const env = { HOME: "/tmp/h", MAACS_HOME: "", MAACS_AGENT_ID: " ", PASEO_HOME: " /tmp/p " };
      expect(resolvePaseoHome(env)).toBe("/tmp/p");
      expect(isMaacsHost(env)).toBe(false);
    });

    it("A4: 四个变量均未设置时回退为 <HOME>/.paseo", () => {
      const env = { HOME: "/tmp/fallback-home" };
      expect(resolvePaseoHome(env)).toBe(path.join("/tmp/fallback-home", ".paseo"));
      expect(isMaacsHost(env)).toBe(false);
    });

    it("A5: Agent ID / CWD / Workspace ID 均优先取 MAACS_*，缺失时回退对应 PASEO_*", () => {
      const both = {
        MAACS_AGENT_ID: " maacs-agent ",
        PASEO_AGENT_ID: "paseo-agent",
        MAACS_AGENT_CWD: " /maacs/cwd ",
        PASEO_AGENT_CWD: "/paseo/cwd",
        MAACS_WORKSPACE_ID: " maacs-ws ",
        PASEO_WORKSPACE_ID: "paseo-ws"
      };
      expect(resolveHostAgentId(both)).toBe("maacs-agent");
      expect(resolveHostAgentCwd(both)).toBe("/maacs/cwd");
      expect(resolveHostWorkspaceId(both)).toBe("maacs-ws");
      expect(extractCwd({}, both)).toBe("/maacs/cwd");

      const fallback = {
        MAACS_AGENT_ID: "  ",
        PASEO_AGENT_ID: " paseo-agent ",
        MAACS_AGENT_CWD: "",
        PASEO_AGENT_CWD: " /paseo/cwd ",
        PASEO_WORKSPACE_ID: " paseo-ws "
      };
      expect(resolveHostAgentId(fallback)).toBe("paseo-agent");
      expect(resolveHostAgentCwd(fallback)).toBe("/paseo/cwd");
      expect(resolveHostWorkspaceId(fallback)).toBe("paseo-ws");
      expect(extractCwd({}, fallback)).toBe("/paseo/cwd");
    });

    it("A6: Agent 记录按 <resolvedHome>/agents/**/<agentId>.json 命中，MAACS 宿主下严禁跨根回读 ~/.paseo/agents/", async () => {
      const home = await makeTempDir("maacs-a6-home-");
      const agentId = "agent-a6-uuid";

      // 仅在 ~/.paseo/agents 下写入旧记录
      const legacyDir = path.join(home, ".paseo", "agents", "ws-1");
      await mkdir(legacyDir, { recursive: true });
      await writeFile(
        path.join(legacyDir, `${agentId}.json`),
        JSON.stringify({ persistence: { metadata: { daemonAppendSystemPrompt: "LEGACY PASEO PROMPT" } } }),
        "utf8"
      );

      // MAACS 宿主（仅设 MAACS_AGENT_ID，无 ~/.maacs/agents 记录）不得跨根读取 ~/.paseo/agents/
      expect(
        await readPaseoDaemonAppendSystemPrompt({ HOME: home, MAACS_AGENT_ID: agentId })
      ).toBe("");

      // MAACS 宿主（显式 MAACS_HOME）有自己的记录时精准命中
      const customMaacsHome = path.join(home, "custom-maacs");
      const maacsDir = path.join(customMaacsHome, "agents", "ws-2");
      await mkdir(maacsDir, { recursive: true });
      await writeFile(
        path.join(maacsDir, `${agentId}.json`),
        JSON.stringify({ persistence: { metadata: { daemonAppendSystemPrompt: "MAACS PROMPT" } } }),
        "utf8"
      );
      expect(
        await readPaseoDaemonAppendSystemPrompt({
          HOME: home,
          MAACS_HOME: customMaacsHome,
          MAACS_AGENT_ID: agentId,
          PASEO_HOME: path.join(home, ".paseo")
        })
      ).toBe("MAACS PROMPT");

      // 旧 Paseo 宿主正常读取 ~/.paseo/agents/
      expect(
        await readPaseoDaemonAppendSystemPrompt({ HOME: home, PASEO_AGENT_ID: agentId })
      ).toBe("LEGACY PASEO PROMPT");
    });
  });

  describe("B. 技能目录严格隔断与内嵌服务名分流 (B1–B2)", () => {
    async function createDualSkillFixture() {
      const home = await makeTempDir("maacs-skills-home-");
      const ws = path.join(home, "repo");
      await mkdir(ws, { recursive: true });
      const extMaacs = path.join(home, "ext-maacs");
      const extPaseo = path.join(home, "ext-paseo");
      const wsExtMaacs = path.join(home, "ws-ext-maacs");
      const wsExtPaseo = path.join(home, "ws-ext-paseo");

      await writeSkill(path.join(home, ".maacs/skills/maacs-only"), "maacs-only", "MAACS user skill", "MAACS BODY");
      await writeSkill(path.join(home, ".paseo/skills/legacy-only"), "legacy-only", "Legacy Paseo user skill", "LEGACY BODY");
      await writeSkill(path.join(ws, ".maacs/skills/ws-maacs-only"), "ws-maacs-only", "MAACS workspace skill", "WS MAACS");
      await writeSkill(path.join(ws, ".paseo/skills/ws-legacy-only"), "ws-legacy-only", "Legacy workspace skill", "WS LEGACY");
      await writeSkill(path.join(home, ".agents/skills/shared-common"), "shared-common", "Shared skill", "COMMON");

      await writeSkill(path.join(extMaacs, "declared-maacs"), "declared-maacs", "Declared via maacs skills.json");
      await writeSkill(path.join(extPaseo, "declared-paseo"), "declared-paseo", "Declared via paseo skills.json");
      await writeSkill(path.join(wsExtMaacs, "ws-declared-maacs"), "ws-declared-maacs", "Declared via ws .maacs/skills.json");
      await writeSkill(path.join(wsExtPaseo, "ws-declared-paseo"), "ws-declared-paseo", "Declared via ws .paseo/skills.json");

      await writeFile(path.join(home, ".maacs/skills.json"), JSON.stringify({ entries: [{ path: extMaacs }] }), "utf8");
      await writeFile(path.join(home, ".paseo/skills.json"), JSON.stringify({ entries: [{ path: extPaseo }] }), "utf8");
      await writeFile(path.join(ws, ".maacs/skills.json"), JSON.stringify({ entries: [{ path: wsExtMaacs }] }), "utf8");
      await writeFile(path.join(ws, ".paseo/skills.json"), JSON.stringify({ entries: [{ path: wsExtPaseo }] }), "utf8");

      return { home, ws };
    }

    it.each([
      { label: "仅设 MAACS_HOME", makeEnv: (home: string) => ({ HOME: home, MAACS_HOME: path.join(home, ".maacs") }) },
      { label: "仅设 MAACS_AGENT_ID", makeEnv: (home: string) => ({ HOME: home, MAACS_AGENT_ID: "agent-b1" }) }
    ])("B1 ($label): MAACS 宿主零混扫 ~/.paseo/skills* 与 .paseo/skills*，且内嵌服务名为 maacs_skills", async ({ makeEnv }) => {
      const { home, ws } = await createDualSkillFixture();
      const env = makeEnv(home);

      const roots = resolveSkillRoots(ws, env);
      expect(roots.some(root => root.includes(".paseo"))).toBe(false);

      const commandNames = discoverSkillCommands(ws, env).map(c => c.name);
      expect(commandNames).toEqual(expect.arrayContaining(["maacs-only", "ws-maacs-only", "declared-maacs", "ws-declared-maacs", "shared-common"]));
      expect(commandNames).not.toContain("legacy-only");
      expect(commandNames).not.toContain("ws-legacy-only");
      expect(commandNames).not.toContain("declared-paseo");
      expect(commandNames).not.toContain("ws-declared-paseo");

      const readableNames = (await discoverReadableSkills(ws, env)).map(s => s.name);
      expect(readableNames).toContain("maacs-only");
      expect(readableNames).not.toContain("legacy-only");
      expect(readableNames).not.toContain("ws-legacy-only");

      expect(resolveSkillMcpServerName(env)).toBe("maacs_skills");
      const skillServer = new SessionSkillMcpServer(env);
      closers.push(() => skillServer.close());
      const { server } = await skillServer.register(ws);
      expect(server.name).toBe("maacs_skills");
      const init = await mcpRpc(server.url, "initialize", {});
      expect(init.result).toMatchObject({ serverInfo: { name: "maacs-skills" } });
      const list = await mcpRpc(server.url, "tools/call", { name: "list_skills", arguments: {} });
      const listed = JSON.parse((list.result as { content: Array<{ text: string }> }).content[0]!.text).map((e: { name: string }) => e.name);
      expect(listed).toContain("maacs-only");
      expect(listed).not.toContain("legacy-only");
      expect(listed).not.toContain("ws-legacy-only");
    });

    it("B2: 旧 Paseo 宿主保持扫描 ~/.paseo/skills* 与 .paseo/skills*，服务名保持 paseo_skills", async () => {
      const { home, ws } = await createDualSkillFixture();
      const env = { HOME: home };

      const commandNames = discoverSkillCommands(ws, env).map(c => c.name);
      expect(commandNames).toEqual(expect.arrayContaining(["legacy-only", "ws-legacy-only", "declared-paseo", "ws-declared-paseo", "shared-common"]));
      expect(commandNames).not.toContain("maacs-only");
      expect(commandNames).not.toContain("ws-maacs-only");

      expect(resolveSkillMcpServerName(env)).toBe("paseo_skills");
      const skillServer = new SessionSkillMcpServer(env);
      closers.push(() => skillServer.close());
      const { server } = await skillServer.register(ws);
      expect(server.name).toBe("paseo_skills");
      const init = await mcpRpc(server.url, "initialize", {});
      expect(init.result).toMatchObject({ serverInfo: { name: "paseo-skills" } });
    });
  });

  describe("C. 模式 ID 双写与自有配置不动边界 (C1–C2)", () => {
    it("C1: 无值守模式双写并对称识别 maacs.dev/unattended 与 paseo.dev/unattended", () => {
      // 入站识别与映射一致
      expect(mapToOfficialModeId("maacs.dev/unattended")).toBe("auto");
      expect(mapToOfficialModeId("paseo.dev/unattended")).toBe("auto");
      expect(rewriteModeFields({ modeId: "maacs.dev/unattended" })).toEqual({ modeId: "auto" });
      expect(rewriteModeFields({ modeId: "paseo.dev/unattended" })).toEqual({ modeId: "auto" });
      expect(rewriteModeFields({ configId: "mode", value: "maacs.dev/unattended" })).toEqual({ configId: "mode", value: "auto" });
      expect(rewriteModeFields({ configId: "mode", value: "paseo.dev/unattended" })).toEqual({ configId: "mode", value: "auto" });

      // 出站双写 _meta 标记
      const described = describeOfficialModes(
        {
          modes: {
            availableModes: [
              { id: "default", name: "Default" },
              { id: "plan", name: "Plan" },
              { id: "auto", name: "Auto" }
            ]
          }
        },
        { dangerouslySkipPermissions: true }
      ) as { modes: { availableModes: Array<{ id: string; _meta: Record<string, unknown> }> } };
      expect(described.modes.availableModes).toEqual([
        expect.objectContaining({ id: "default", _meta: { "paseo.dev/unattended": true, "maacs.dev/unattended": true } }),
        expect.objectContaining({ id: "plan", _meta: { "paseo.dev/unattended": false, "maacs.dev/unattended": false } }),
        expect.objectContaining({ id: "auto", _meta: { "paseo.dev/unattended": true, "maacs.dev/unattended": true } })
      ]);
    });

    it("C2: 保留自有 paseo-agy-acp.json、PASEO_AGY_ACP_* 与零 PASEO_* 继承环境稳定加载", async () => {
      const home = await makeTempDir("maacs-c2-home-");
      const geminiHome = path.join(home, "custom-gemini");
      await mkdir(geminiHome, { recursive: true });
      const configPath = path.join(geminiHome, PROVIDER_CONFIG_FILENAME);
      await writeFile(configPath, JSON.stringify({ sandbox: true, appDataDir: "acct-maacs", nativeSystemContext: false }), "utf8");

      // 模拟 MAACS 出站零 PASEO_* 继承环境：仅凭 GEMINI_HOME + paseo-agy-acp.json 稳定工作
      const maacsZeroPaseoEnv: NodeJS.ProcessEnv = {
        HOME: home,
        GEMINI_HOME: geminiHome,
        MAACS_HOME: path.join(home, ".maacs"),
        MAACS_AGENT_ID: "agent-c2"
      };
      expect(PROVIDER_CONFIG_FILENAME).toBe("paseo-agy-acp.json");
      expect(resolveConfigFilePath(maacsZeroPaseoEnv)).toBe(configPath);
      expect(await readProtocolConfig(maacsZeroPaseoEnv)).toMatchObject({
        sandbox: true,
        appDataDir: "acct-maacs",
        nativeSystemContext: false,
        dangerouslySkipPermissions: true
      });

      // 显式 PASEO_AGY_ACP_CONFIG 仍保持原名可用
      const explicitFile = path.join(home, "override.json");
      await writeFile(explicitFile, JSON.stringify({ dangerouslySkipPermissions: false }), "utf8");
      expect(resolveConfigFilePath({ HOME: home, PASEO_AGY_ACP_CONFIG: explicitFile })).toBe(explicitFile);
      expect(await readProtocolConfig({ HOME: home, PASEO_AGY_ACP_CONFIG: explicitFile })).toMatchObject({
        dangerouslySkipPermissions: false
      });
    });
  });

  describe("D & E. ACP 握手、MCP \"maacs\" 键与双宿主端到端冒烟 (D1–D2, E1–E2)", () => {
    it("D1 & D2 & E2: MAACS v2.15.0 出站夹具（零 PASEO_*、clientInfo=maacs、MCP 键 \"maacs\"）端到端全绿", async () => {
      const home = await makeTempDir("maacs-e2-home-");
      const maacsHome = path.join(home, ".maacs");
      const ws = path.join(home, "workspace");
      const agentId = "maacs-e2-agent";
      await mkdir(path.join(maacsHome, "agents", "ws-1"), { recursive: true });
      await writeFile(
        path.join(maacsHome, "agents", "ws-1", `${agentId}.json`),
        JSON.stringify({ persistence: { metadata: { daemonAppendSystemPrompt: "MAACS E2 SYSTEM PROMPT" } } }),
        "utf8"
      );
      await writeSkill(path.join(maacsHome, "skills/maacs-routing-selector"), "maacs-routing-selector", "MAACS router", "ROUTE BODY");
      await writeSkill(path.join(home, ".paseo/skills/paseo-legacy-leak"), "paseo-legacy-leak", "Must never leak", "LEAK");
      await writeSkill(path.join(ws, ".maacs/skills/ws-maacs"), "ws-maacs", "Workspace MAACS skill");
      await writeSkill(path.join(ws, ".paseo/skills/ws-paseo-leak"), "ws-paseo-leak", "Must never leak");

      // 模拟 MAACS HTTP MCP 服务端 (/_internal/mcp/agents)
      let maacsMcpAuth = "";
      const maacsMcpServer = createServer((req, res) => {
        let body = "";
        req.on("data", chunk => { body += String(chunk); });
        req.on("end", () => {
          maacsMcpAuth = String(req.headers.authorization ?? "");
          const msg = JSON.parse(body) as { id?: unknown; method?: string };
          if (msg.method === "tools/list") {
            res.writeHead(200, { "content-type": "application/json" }).end(
              JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "list_agents" }] } })
            );
            return;
          }
          res.writeHead(200, { "content-type": "application/json" }).end(
            JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { ok: true, host: "maacs" } })
          );
        });
      });
      await new Promise<void>(resolve => maacsMcpServer.listen(0, "127.0.0.1", resolve));
      closers.push(() => new Promise<void>(resolve => maacsMcpServer.close(() => resolve())));
      const maacsMcpPort = (maacsMcpServer.address() as { port: number }).port;

      // 零 PASEO_* 环境变量，仅 MAACS_*
      const maacsEnv: NodeJS.ProcessEnv = {
        HOME: home,
        MAACS_HOME: maacsHome,
        MAACS_AGENT_ID: agentId,
        MAACS_AGENT_CWD: ws,
        MAACS_WORKSPACE_ID: "ws-e2"
      };
      const { rpc, notifications } = await startProxyHarness(maacsEnv);

      // D1: clientInfo = { name: "maacs", title: "MAACS", version: "2.15.0" }
      const initReply = await rpc("initialize", {
        protocolVersion: 1,
        clientInfo: { name: "maacs", title: "MAACS", version: "2.15.0" }
      });
      expect(initReply).toMatchObject({
        result: {
          agentInfo: { name: "agy-acp", version: "3.2.0" },
          receivedClientInfo: { name: "maacs", title: "MAACS", version: "2.15.0" }
        }
      });

      // D2 & E2: session/new 与 session/load 均带 "maacs" MCP 键，与 "maacs_skills" 无命名冲突
      for (const method of ["session/new", "session/load"] as const) {
        const reply = await rpc(method, {
          ...(method === "session/load" ? { sessionId: "sess-1" } : {}),
          mcpServers: [
            {
              name: "maacs",
              type: "http",
              url: `http://127.0.0.1:${maacsMcpPort}/_internal/mcp/agents`,
              headers: { Authorization: "Bearer maacs-secret-token" }
            }
          ]
        });
        expect("result" in reply && isRecord(reply.result)).toBe(true);
        const result = (reply as { result: Record<string, unknown> }).result;
        const received = result.received as {
          cwd: string;
          _meta: { antigravity: { systemPrompt: { append: string }; eagerMcpServers: string[] } };
          mcpServers: Array<{ name: string; url: string; headers: Array<{ name: string; value: string }> }>;
        };
        expect(received.cwd).toBe(ws);
        expect(received._meta.antigravity.systemPrompt.append).toBe("MAACS E2 SYSTEM PROMPT");
        expect(received._meta.antigravity.eagerMcpServers).toContain("maacs_skills");
        expect(received.mcpServers.map(s => s.name)).toEqual(["maacs", "maacs_skills"]);

        // 通过代理桥接调用 "maacs" MCP 工具
        const maacsServerEntry = received.mcpServers.find(s => s.name === "maacs")!;
        const authHeader = maacsServerEntry.headers.find(h => h.name === "Authorization")!;
        const maacsTools = await mcpRpc(maacsServerEntry.url, "tools/list", {}, { Authorization: authHeader.value });
        expect(maacsTools.result).toEqual({ tools: [{ name: "list_agents" }] });
        expect(maacsMcpAuth).toBe("Bearer maacs-secret-token");

        // 通过 "maacs_skills" 列出技能，确认包含 maacs 技能且零 paseo 串入
        const skillsServerEntry = received.mcpServers.find(s => s.name === "maacs_skills")!;
        const skillListRes = await mcpRpc(skillsServerEntry.url, "tools/call", { name: "list_skills", arguments: {} });
        const skillNames = JSON.parse((skillListRes.result as { content: Array<{ text: string }> }).content[0]!.text).map((s: { name: string }) => s.name);
        expect(skillNames).toEqual(expect.arrayContaining(["maacs-routing-selector", "ws-maacs"]));
        expect(skillNames).not.toContain("paseo-legacy-leak");
        expect(skillNames).not.toContain("ws-paseo-leak");

        // 模式双写元数据验证
        const modes = (result.modes as { availableModes: Array<{ id: string; _meta: Record<string, unknown> }> }).availableModes;
        expect(modes.find(m => m.id === "default")?._meta).toEqual({
          "paseo.dev/unattended": true,
          "maacs.dev/unattended": true
        });
        expect(modes.find(m => m.id === "plan")?._meta).toEqual({
          "paseo.dev/unattended": false,
          "maacs.dev/unattended": false
        });
      }

      // 验证 available_commands_update 也严格隔断 paseo 技能
      const cmdNotification = notifications.find(
        n => "method" in n && n.method === "session/update" && isRecord(n.params) && isRecord(n.params.update) && n.params.update.sessionUpdate === "available_commands_update"
      ) as { params: { update: { availableCommands: Array<{ name: string }> } } } | undefined;
      expect(cmdNotification).toBeDefined();
      const advertisedNames = cmdNotification!.params.update.availableCommands.map(c => c.name);
      expect(advertisedNames).toEqual(expect.arrayContaining(["usage", "maacs-routing-selector", "ws-maacs"]));
      expect(advertisedNames).not.toContain("paseo-legacy-leak");
      expect(advertisedNames).not.toContain("ws-paseo-leak");

      // 模式协商接受 maacs.dev/unattended
      const setMode = await rpc("session/set_mode", { sessionId: "sess-1", modeId: "maacs.dev/unattended" });
      expect(setMode).toMatchObject({ result: { received: { sessionId: "sess-1", modeId: "auto" } } });

      // 若上游已占用 maacs_skills 名称，自动后缀为 maacs_skills_2，不冲突
      const suffixReply = await rpc("session/new", {
        mcpServers: [
          { name: "maacs", type: "http", url: `http://127.0.0.1:${maacsMcpPort}/_internal/mcp/agents`, headers: [] },
          { name: "maacs_skills", type: "http", url: "http://127.0.0.1:9/user-owned", headers: [] }
        ]
      });
      const suffixServers = ((suffixReply as { result: { received: { mcpServers: Array<{ name: string }> } } }).result.received.mcpServers).map(s => s.name);
      expect(suffixServers).toEqual(["maacs", "maacs_skills", "maacs_skills_2"]);
    });

    it("E1: 旧官方 Paseo 宿主回归（PASEO_*、clientInfo=paseo、paseo_skills、paseo.dev/unattended）全绿", async () => {
      const home = await makeTempDir("paseo-e1-home-");
      const paseoHome = path.join(home, ".paseo");
      const ws = path.join(home, "workspace");
      const agentId = "paseo-e1-agent";
      await mkdir(path.join(paseoHome, "agents", "ws-1"), { recursive: true });
      await writeFile(
        path.join(paseoHome, "agents", "ws-1", `${agentId}.json`),
        JSON.stringify({ persistence: { metadata: { daemonAppendSystemPrompt: "PASEO E1 SYSTEM PROMPT" } } }),
        "utf8"
      );
      await writeSkill(path.join(paseoHome, "skills/paseo-builtin"), "paseo-builtin", "Legacy Paseo skill");
      await writeSkill(path.join(home, ".maacs/skills/maacs-hidden"), "maacs-hidden", "Should not leak to Paseo");
      await writeSkill(path.join(ws, ".paseo/skills/ws-paseo"), "ws-paseo", "Workspace Paseo skill");

      const paseoEnv: NodeJS.ProcessEnv = {
        HOME: home,
        PASEO_HOME: paseoHome,
        PASEO_AGENT_ID: agentId,
        PASEO_AGENT_CWD: ws,
        PASEO_WORKSPACE_ID: "ws-e1"
      };
      const { rpc } = await startProxyHarness(paseoEnv);

      const initReply = await rpc("initialize", {
        protocolVersion: 1,
        clientInfo: { name: "paseo", title: "Paseo", version: "0.18.1" }
      });
      expect(initReply).toMatchObject({
        result: {
          agentInfo: { name: "agy-acp", version: "3.2.0" },
          receivedClientInfo: { name: "paseo", title: "Paseo", version: "0.18.1" }
        }
      });

      const created = await rpc("session/new", {
        mcpServers: [{ name: "paseo", type: "http", url: "http://127.0.0.1:9/mcp/agents", headers: [] }]
      });
      const result = (created as { result: Record<string, unknown> }).result;
      const received = result.received as {
        cwd: string;
        _meta: { antigravity: { systemPrompt: { append: string }; eagerMcpServers: string[] } };
        mcpServers: Array<{ name: string; url: string }>;
      };
      expect(received.cwd).toBe(ws);
      expect(received._meta.antigravity.systemPrompt.append).toBe("PASEO E1 SYSTEM PROMPT");
      expect(received._meta.antigravity.eagerMcpServers).toContain("paseo_skills");
      expect(received.mcpServers.map(s => s.name)).toEqual(["paseo", "paseo_skills"]);

      const skillsEntry = received.mcpServers.find(s => s.name === "paseo_skills")!;
      const skillListRes = await mcpRpc(skillsEntry.url, "tools/call", { name: "list_skills", arguments: {} });
      const skillNames = JSON.parse((skillListRes.result as { content: Array<{ text: string }> }).content[0]!.text).map((s: { name: string }) => s.name);
      expect(skillNames).toEqual(expect.arrayContaining(["paseo-builtin", "ws-paseo"]));
      expect(skillNames).not.toContain("maacs-hidden");

      const setMode = await rpc("session/set_mode", { sessionId: "sess-1", modeId: "paseo.dev/unattended" });
      expect(setMode).toMatchObject({ result: { received: { sessionId: "sess-1", modeId: "auto" } } });

      // 验证 augmentAvailableCommands 同样保持 Paseo 规则
      const augmented = augmentAvailableCommands([], ws, paseoEnv).map(c => c.name);
      expect(augmented).toEqual(expect.arrayContaining(["paseo-builtin", "ws-paseo"]));
      expect(augmented).not.toContain("maacs-hidden");
    });
  });
});
