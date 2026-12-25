import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { injectPaseoContext } from "../ACP Connector/official-kernel/context.js";
import {
  blankTurnError,
  sessionUpdateShowsVisibleOutput,
  shouldRejectBlankTurn
} from "../ACP Connector/official-kernel/errors.js";
import { overlayProductIdentity, PRODUCT_AGENT_NAME } from "../ACP Connector/official-kernel/identity.js";
import { resolveAcpKernel } from "../ACP Connector/official-kernel/kernel.js";
import { rewriteMcpServers } from "../ACP Connector/official-kernel/mcp-rewrite.js";
import { mapToOfficialModeId, rewriteModeFields } from "../ACP Connector/official-kernel/mode-map.js";
import { createNdjsonParser, encodeNdjson } from "../ACP Connector/official-kernel/ndjson.js";
import { OfficialKernelProxy } from "../ACP Connector/official-kernel/proxy.js";
import { runOfficialLogin } from "../ACP Connector/official-kernel/login.js";
import { officialKernelDownload, managedOfficialKernelRoot, usesManagedOfficialKernel } from "../ACP Connector/official-kernel/ensure-managed-kernel.js";
import { officialSpawnArgs, resolveOfficialBinary } from "../ACP Connector/official-kernel/spawn.js";
import { PASEO_DAEMON_CONTEXT_OPEN } from "../ACP Connector/acp/session/paseo-context.js";
import type { JsonRpcMessage } from "../ACP Connector/official-kernel/json-rpc.js";

const repositoryRoot = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const fakeOfficialAgent = path.join(repositoryRoot, "tests/helpers/fake-official-acp-agent.mjs");
const builtCli = path.join(repositoryRoot, "dist/ACP Connector/main.js");
const tempDirs: string[] = [];

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const directory = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(directory);
  return directory;
}

function collect(stream: PassThrough): { messages: JsonRpcMessage[]; waitFor: (predicate: (message: JsonRpcMessage) => boolean) => Promise<JsonRpcMessage> } {
  const messages: JsonRpcMessage[] = [];
  const waiters: Array<{ predicate: (message: JsonRpcMessage) => boolean; resolve: (message: JsonRpcMessage) => void }> = [];
  const parse = createNdjsonParser((message) => {
    messages.push(message);
    const remaining = [];
    for (const waiter of waiters) {
      if (waiter.predicate(message)) waiter.resolve(message);
      else remaining.push(waiter);
    }
    waiters.splice(0, waiters.length, ...remaining);
  });
  stream.on("data", parse);
  return {
    messages,
    waitFor(predicate) {
      const existing = messages.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve) => waiters.push({ predicate, resolve }));
    }
  };
}

describe("official kernel selection", () => {
  it("defaults to official and rejects the removed scraper kernel", () => {
    expect(resolveAcpKernel({}, [])).toBe("official");
    expect(resolveAcpKernel({ PASEO_AGY_ACP_KERNEL: "official" }, [])).toBe("official");
    expect(() => resolveAcpKernel({ PASEO_AGY_ACP_KERNEL: "legacy" }, [])).toThrow(/scraper kernel was removed/);
    expect(() => resolveAcpKernel({ PASEO_AGY_ACP_KERNEL: "scraper" }, [])).toThrow(/scraper kernel was removed/);
    expect(() => resolveAcpKernel({}, ["--legacy-kernel"])).toThrow(/scraper kernel was removed/);
  });

  it("builds 1.6.2 antigravity-cli spawn args, isolation flags, and 6-platform Registry download manifest", () => {
    expect(officialSpawnArgs("/tmp/antigravity")).toEqual([
      "acp",
      "--process-per-session",
      "--dangerously-skip-permissions"
    ]);
    expect(
      officialSpawnArgs("/tmp/antigravity", {
        mode: "acp",
        config: { dangerouslySkipPermissions: false }
      })
    ).toEqual(["acp", "--process-per-session"]);
    expect(officialSpawnArgs("/tmp/antigravity", { mode: "login" })).toEqual(["acp", "--login"]);
    expect(
      officialSpawnArgs("/tmp/antigravity", {
        mode: "acp",
        config: { sandbox: true, dangerouslySkipPermissions: true, agent: "reviewer", addDirs: ["/extra-a", "/extra-b"] }
      })
    ).toEqual([
      "acp",
      "--process-per-session",
      "--sandbox",
      "--dangerously-skip-permissions",
      "--agent",
      "reviewer",
      "--add-dir",
      "/extra-a",
      "--add-dir",
      "/extra-b"
    ]);
    expect(resolveOfficialBinary({ PASEO_AGY_ACP_OFFICIAL_BIN: fakeOfficialAgent })).toBe(fakeOfficialAgent);
    expect(managedOfficialKernelRoot("/home/user")).toBe("/home/user/.local/opt/antigravity-cli-1.6.2");
    expect(usesManagedOfficialKernel(undefined, "/home/user")).toBe(true);
    expect(usesManagedOfficialKernel("", "/home/user")).toBe(true);
    expect(usesManagedOfficialKernel("/home/user/.local/opt/antigravity-cli-1.6.2/antigravity", "/home/user")).toBe(true);
    expect(usesManagedOfficialKernel("/home/user/.local/opt/antigravity-cli-1.5.29/antigravity", "/home/user")).toBe(true);
    expect(usesManagedOfficialKernel("/home/user/.local/opt/antigravity-cli-1.5.29/cli_windows_x64.exe", "/home/user")).toBe(true);
    expect(usesManagedOfficialKernel("/home/user/.local/opt/agy-acp-server-1.5.2/agy-acp-server-canary", "/home/user")).toBe(true);
    expect(usesManagedOfficialKernel("/home/user/.local/opt/agy-acp-server-1.4.5/agy-acp-server-canary", "/home/user")).toBe(true);
    expect(usesManagedOfficialKernel("/home/user/.local/opt/paseo-agy-acp-kernel-compat/agy-acp-kernel-compat-active", "/home/user")).toBe(true);
    expect(usesManagedOfficialKernel("/home/user/.local/opt/agy-acp-server-agy_acp_server_20260818_01_RC01/agy-acp-server-canary", "/home/user")).toBe(true);
    expect(usesManagedOfficialKernel(fakeOfficialAgent, "/home/user")).toBe(false);
    expect(officialKernelDownload("linux", "x64")).toMatchObject({
      format: "tar.gz",
      binaryName: "antigravity",
      url: expect.stringContaining("antigravity-cli/1.6.2-5702762789470208/linux-x64/cli_linux_x64.tar.gz"),
      sha256: "5d27b2b25f8a142815bf412d9a0bbde5e0cba4839f04616e6032f142b190736a"
    });
    expect(officialKernelDownload("linux", "arm64")).toMatchObject({
      format: "tar.gz",
      binaryName: "antigravity",
      url: expect.stringContaining("antigravity-cli/1.6.2-5702762789470208/linux-arm/cli_linux_arm64.tar.gz"),
      sha256: "857296f25ea145a2f435690a67bb9b5ffabcf1d6d9841be3d03a3a0cd0b25a69"
    });
    expect(officialKernelDownload("darwin", "arm64")).toMatchObject({
      format: "tar.gz",
      binaryName: "antigravity",
      url: expect.stringContaining("antigravity-cli/1.6.2-5702762789470208/darwin-arm/cli_mac_arm64.tar.gz"),
      sha256: "4efcdc73c64d8b4021f0eab2b448da902fad8d7398c632fc32de66964e82e59a"
    });
    expect(officialKernelDownload("darwin", "x64")).toMatchObject({
      format: "tar.gz",
      binaryName: "antigravity",
      url: expect.stringContaining("antigravity-cli/1.6.2-5702762789470208/darwin-x64/cli_mac_x64.tar.gz"),
      sha256: "a721cb3281d1e503a5e176f2ad6747f163e4a9c89b2293fcc5b2105f1967c2e3"
    });
    expect(officialKernelDownload("win32", "x64")).toMatchObject({
      format: "binary",
      binaryName: "cli_windows_x64.exe",
      url: expect.stringContaining("antigravity-cli/1.6.2-5702762789470208/windows-x64/cli_windows_x64.exe"),
      sha256: "3f01a04dff7563f0d88090016de55a3efcbc30fce91b129b0e74565474eb1054"
    });
    expect(officialKernelDownload("win32", "arm64")).toMatchObject({
      format: "binary",
      binaryName: "cli_windows_arm64.exe",
      url: expect.stringContaining("antigravity-cli/1.6.2-5702762789470208/windows-arm/cli_windows_arm64.exe"),
      sha256: "ca742caff430143c711c7d8742351ec5a40683a6160f6b9649d47fb36ccc8e3e"
    });
  });
});

describe("official kernel login", () => {
  it("delegates to native antigravity acp --login with stdin code paste and isolation", async () => {
    const directory = tempDir("paseo-official-login-");
    const geminiHome = path.join(directory, "acct-1");
    const kernel = path.join(directory, "fake-login-kernel.mjs");
    writeFileSync(
      kernel,
      `#!/usr/bin/env node
import readline from "node:readline";
if (!process.argv.includes("acp") || !process.argv.includes("--login")) process.exit(2);
const rl = readline.createInterface({ input: process.stdin });
rl.once("line", (line) => {
  rl.close();
  process.exit(line.trim() === "4/test-auth-code" ? 0 : 3);
});
`
    );
    chmodSync(kernel, 0o755);
    const input = new PassThrough();
    input.end("4/test-auth-code\n");

    await expect(
      runOfficialLogin(
        { ...process.env, HOME: directory, GEMINI_HOME: geminiHome, PASEO_AGY_ACP_OFFICIAL_BIN: kernel },
        "3.0.0",
        input
      )
    ).resolves.toBe(0);
  });
});

describe("official kernel adapters", () => {
  it("maps legacy aliases onto antigravity-cli 1.6.2 live mode ids", () => {
    expect(mapToOfficialModeId("accept-edits")).toBe("accept-edits");
    expect(mapToOfficialModeId("auto_edit")).toBe("accept-edits");
    expect(mapToOfficialModeId("accept_edits")).toBe("accept-edits");
    expect(mapToOfficialModeId("plan")).toBe("plan");
    expect(mapToOfficialModeId("auto")).toBe("auto");
    expect(rewriteModeFields({ modeId: "auto_edit", currentModeId: "plan" })).toEqual({
      modeId: "accept-edits",
      currentModeId: "plan"
    });
  });

  it("preserves MCP http transport with header arrays", () => {
    expect(
      rewriteMcpServers({
        mcpServers: [
          {
            name: "paseo",
            type: "http",
            url: "http://127.0.0.1:6767/mcp",
            headers: { Authorization: "Bearer token" }
          }
        ]
      })
    ).toEqual({
      mcpServers: [
        {
          name: "paseo",
          type: "http",
          url: "http://127.0.0.1:6767/mcp",
          headers: [{ name: "Authorization", value: "Bearer token" }]
        }
      ]
    });
  });

  it("rejects a successful end_turn that never showed assistant output", () => {
    expect(sessionUpdateShowsVisibleOutput({ update: { sessionUpdate: "agent_message_chunk" } })).toBe(false);
    expect(shouldRejectBlankTurn({ stopReason: "end_turn" }, false)).toBe(true);
    expect(shouldRejectBlankTurn({ stopReason: "end_turn" }, true)).toBe(false);
    expect(blankTurnError(7).error.code).toBe(-32000);
  });

  it.each(["agent_message_chunk", "agent_message", "message", "agent_thought_chunk"])("%s 只把实际内容计为输出", kind => {
    for (const text of ["", " \t\n"]) {
      expect(sessionUpdateShowsVisibleOutput({ update: { sessionUpdate: kind, content: { type: "text", text } } })).toBe(false);
    }
    expect(sessionUpdateShowsVisibleOutput({ update: { sessionUpdate: kind, content: { type: "text", text: "正文" } } })).toBe(true);
    expect(sessionUpdateShowsVisibleOutput({ update: { sessionUpdate: kind, content: { type: "image", mimeType: "image/png", data: "AAAA" } } })).toBe(true);
    expect(sessionUpdateShowsVisibleOutput({ update: { sessionUpdate: "tool_call", toolCallId: "tool" } })).toBe(true);
  });

  it("overlays product identity onto the official initialize payload", () => {
    const overlaid = overlayProductIdentity(
      { protocolVersion: 1, agentInfo: { name: "antigravity-acp", version: "rc01" } },
      "2.10.0"
    );
    expect(overlaid).toMatchObject({
      agentInfo: { name: PRODUCT_AGENT_NAME, version: "2.10.0" }
    });
  });

  it("prefixes daemon append-system-prompt onto the official prompt", async () => {
    const home = tempDir("paseo-official-context-");
    mkdirSync(path.join(home, "agents"));
    writeFileSync(
      path.join(home, "agents", "agent-1.json"),
      JSON.stringify({
        persistence: { metadata: { daemonAppendSystemPrompt: "account-level daemon context" } }
      })
    );
    const injected = await injectPaseoContext(
      { sessionId: "s1", prompt: [{ type: "text", text: "hello" }] },
      { PASEO_HOME: home, PASEO_AGENT_ID: "agent-1" }
    );
    expect(JSON.stringify(injected)).toContain(PASEO_DAEMON_CONTEXT_OPEN);
    expect(JSON.stringify(injected)).toContain("account-level daemon context");
    expect(JSON.stringify(injected)).toContain("hello");
  });


});

describe("official kernel proxy", () => {
  async function withProxy(
    run: (input: {
      send: (message: unknown) => void;
      waitFor: (predicate: (message: JsonRpcMessage) => boolean) => Promise<JsonRpcMessage>;
    }) => Promise<void>,
    env?: NodeJS.ProcessEnv
  ): Promise<void> {
    const child = spawn(process.execPath, [fakeOfficialAgent], { stdio: ["pipe", "pipe", "pipe"] });
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const proxy = new OfficialKernelProxy({
      child,
      stdin,
      stdout,
      env,
      version: "2.10.0"
    });
    const started = proxy.start();
    const collected = collect(stdout);
    try {
      await run({
        send(message) {
          stdin.write(encodeNdjson(message as never));
        },
        waitFor: collected.waitFor
      });
    } finally {
      stdin.end();
      child.kill("SIGTERM");
      await Promise.race([started, new Promise((resolve) => setTimeout(resolve, 500))]);
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  }

  it("overlays initialize identity, maps modes, injects context, and rejects blank turns", async () => {
    const home = tempDir("paseo-official-proxy-");
    mkdirSync(path.join(home, "agents"));
    writeFileSync(
      path.join(home, "agents", "agent-proxy.json"),
      JSON.stringify({
        persistence: { metadata: { daemonAppendSystemPrompt: "proxy-daemon-context" } }
      })
    );

    await withProxy(
      async ({ send, waitFor }) => {
        send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } });
        const initialized = await waitFor((message) => "id" in message && message.id === 1);
        expect(initialized).toMatchObject({
          result: { agentInfo: { name: "agy-acp", version: "2.10.0" } }
        });

        send({
          jsonrpc: "2.0",
          id: 2,
          method: "session/new",
          params: {
            cwd: home,
            modeId: "auto_edit",
            mcpServers: [{ name: "paseo", type: "http", url: "http://127.0.0.1:9", headers: { K: "V" } }]
          }
        });
        const created = await waitFor((message) => "id" in message && message.id === 2);
        expect(created).toMatchObject({
          result: {
            modeId: "accept-edits",
            mcpServers: expect.arrayContaining([expect.objectContaining({ type: "http", headers: [{ name: "K", value: "V" }] })])
          }
        });

        send({
          jsonrpc: "2.0",
          id: 3,
          method: "session/prompt",
          params: { sessionId: "session-official-1", prompt: [{ type: "text", text: "ping" }] }
        });
        const visible = await waitFor(
          (message) => "method" in message && message.method === "session/update"
        );
        expect(visible).toMatchObject({
          params: { update: { content: { text: "pong-official" } } }
        });
        const completed = await waitFor((message) => "id" in message && message.id === 3);
        expect(JSON.stringify(completed)).toContain("proxy-daemon-context");
        expect(completed).toMatchObject({ result: { stopReason: "end_turn" } });

        send({
          jsonrpc: "2.0",
          id: 4,
          method: "session/prompt",
          params: { sessionId: "session-official-1", prompt: [{ type: "text", text: "BLANK_TURN" }] }
        });
        const blank = await waitFor((message) => "id" in message && message.id === 4);
        expect(blank).toMatchObject({ error: { code: -32000 } });
      },
      { PASEO_HOME: home, PASEO_AGENT_ID: "agent-proxy" }
    );
  });

  it("forwards new, load, and resume MCP callbacks through the protocol bridge", async () => {
    const seen: Array<{ version: string; protocolVersion: string }> = [];
    const upstream = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const header = request.headers["mcp-protocol-version"];
        const version = Array.isArray(header) ? header[0] ?? "" : header ?? "";
        const protocolVersion = JSON.parse(Buffer.concat(chunks).toString("utf8")).params.protocolVersion as string;
        seen.push({ version, protocolVersion });
        if (version === "2026-07-28" || protocolVersion === "2026-07-28") {
          response.writeHead(400).end("Unsupported protocol version: 2026-07-28");
          return;
        }
        response.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-11-25" } })
        );
      });
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
    const port = (upstream.address() as { port: number }).port;
    const original = `http://127.0.0.1:${port}/mcp`;
    try {
      await withProxy(async ({ send, waitFor }) => {
        for (const [id, method] of [
          [2, "session/new"],
          [3, "session/load"],
          [4, "session/resume"]
        ] as const) {
          send({
            jsonrpc: "2.0",
            id,
            method,
            params: {
              cwd: "/tmp",
              sessionId: "session-official-1",
              mcpServers: [{ name: "paseo", type: "http", url: original, headers: { K: "V" } }]
            }
          });
          const reply = await waitFor((message) => "id" in message && message.id === id);
          expect(reply).toMatchObject({
            result: { mcpServers: expect.arrayContaining([expect.objectContaining({ type: "http", headers: [{ name: "K", value: "V" }] })]) }
          });
          const servers = (reply as { result: { mcpServers: Array<{ url: string }> } }).result.mcpServers;
          expect(servers[0]?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/b\/[a-f0-9]{16}\/mcp$/);
          expect(servers[0]?.url).not.toBe(original);
          const response = await fetch(servers[0]!.url, {
            method: "POST",
            headers: { "content-type": "application/json", "mcp-protocol-version": "2026-07-28" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "initialize",
              params: { protocolVersion: "2026-07-28" }
            })
          });
          expect(response.status).toBe(200);
          expect(await response.json()).toMatchObject({ result: { protocolVersion: "2025-11-25" } });
        }
      });
      expect(seen).toEqual([
        { version: "2025-11-25", protocolVersion: "2025-11-25" },
        { version: "2025-11-25", protocolVersion: "2025-11-25" },
        { version: "2025-11-25", protocolVersion: "2025-11-25" }
      ]);
    } finally {
      await new Promise<void>((resolve, reject) => {
        upstream.close((error) => error ? reject(error) : resolve());
      });
    }
  });

  it("augments available commands with workspace skills and excludes user-invocable: false", async () => {
    const ws = tempDir("paseo-official-ws-skills-");
    const skillA = path.join(ws, ".agents/skills/ws-skill");
    mkdirSync(skillA, { recursive: true });
    writeFileSync(
      path.join(skillA, "SKILL.md"),
      `---\nname: ws-skill\ndescription: "Workspace skill description"\n---\n`
    );

    const skillHidden = path.join(ws, ".agents/skills/hidden-skill");
    mkdirSync(skillHidden, { recursive: true });
    writeFileSync(
      path.join(skillHidden, "SKILL.md"),
      `---\nname: hidden-skill\ndescription: "Hidden skill"\nuser-invocable: false\n---\n`
    );

    await withProxy(async ({ send, waitFor }) => {
      send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } });
      await waitFor((message) => "id" in message && message.id === 1);

      send({
        jsonrpc: "2.0",
        id: 2,
        method: "session/new",
        params: {
          cwd: ws,
          emitAvailableCommands: true
        }
      });
      await waitFor((message) => "id" in message && message.id === 2);

      const update = (await waitFor(
        (message) =>
          "method" in message &&
          message.method === "session/update" &&
          (message.params as { update?: { sessionUpdate?: string } } | undefined)?.update
            ?.sessionUpdate === "available_commands_update"
      )) as {
        params?: {
          update?: {
            availableCommands?: Array<{ name: string; description: string }>;
          };
        };
      };

      const commands = update.params?.update?.availableCommands ?? [];
      expect(commands.find((c) => c.name === "plan")?.description).toBe("Plan mode");
      expect(commands.find((c) => c.name === "logout")?.description).toBe("Log out");
      expect(commands.find((c) => c.name === "ws-skill")?.description).toBe(
        "Workspace skill description"
      );
      expect(commands.find((c) => c.name === "hidden-skill")).toBeUndefined();
    });
  });

  it("keeps concurrent session/new workspace skills scoped to their sessions", async () => {
    const wsA = tempDir("paseo-official-ws-a-");
    const wsB = tempDir("paseo-official-ws-b-");
    for (const [workspace, skillName] of [
      [wsA, "a-only"],
      [wsB, "b-only"]
    ] as const) {
      const skillDirectory = path.join(workspace, ".agents/skills", skillName);
      mkdirSync(skillDirectory, { recursive: true });
      writeFileSync(
        path.join(skillDirectory, "SKILL.md"),
        `---\nname: ${skillName}\ndescription: ${skillName}\n---\n`
      );
    }

    await withProxy(async ({ send, waitFor }) => {
      send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } });
      await waitFor((message) => "id" in message && message.id === 1);

      send({
        jsonrpc: "2.0",
        id: 2,
        method: "session/new",
        params: {
          cwd: wsA,
          emitAvailableCommands: true,
          testSessionId: "session-a",
          testResponseDelayMs: 75
        }
      });
      send({
        jsonrpc: "2.0",
        id: 3,
        method: "session/new",
        params: {
          cwd: wsB,
          emitAvailableCommands: true,
          testSessionId: "session-b"
        }
      });

      const commandsFor = async (sessionId: string) => {
        const update = (await waitFor(
          (message) =>
            "method" in message &&
            message.method === "session/update" &&
            (message.params as { sessionId?: string } | undefined)?.sessionId === sessionId &&
            (message.params as { update?: { sessionUpdate?: string } } | undefined)?.update
              ?.sessionUpdate === "available_commands_update"
        )) as {
          params?: {
            update?: {
              availableCommands?: Array<{ name: string; description: string }>;
            };
          };
        };
        return update.params?.update?.availableCommands ?? [];
      };

      const commandsA = await commandsFor("session-a");
      const commandsB = await commandsFor("session-b");
      expect(commandsA.some((command) => command.name === "a-only")).toBe(true);
      expect(commandsA.some((command) => command.name === "b-only")).toBe(false);
      expect(commandsB.some((command) => command.name === "b-only")).toBe(true);
      expect(commandsB.some((command) => command.name === "a-only")).toBe(false);
      await waitFor((message) => "id" in message && message.id === 2);
      await waitFor((message) => "id" in message && message.id === 3);
    });
  });

  it("lets the packaged CLI talk to the official kernel through the product proxy", async () => {
    chmodSync(fakeOfficialAgent, 0o755);
    const child = spawn(process.execPath, [builtCli], {
      cwd: repositoryRoot,
      env: {
        ...process.env,
        PASEO_AGY_ACP_KERNEL: "official",
        PASEO_AGY_ACP_OFFICIAL_BIN: fakeOfficialAgent
      },
      stdio: ["pipe", "pipe", "pipe"]
    });
    const stdout = new PassThrough();
    child.stdout.pipe(stdout);
    const collected = collect(stdout);
    try {
      child.stdin.write(
        encodeNdjson({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } })
      );
      const initialized = await collected.waitFor((message) => "id" in message && message.id === 1);
      expect(initialized).toMatchObject({
        result: { agentInfo: { name: "agy-acp", version: "3.1.1" } }
      });
    } finally {
      child.stdin.end();
      child.kill("SIGTERM");
    }
  });
});
