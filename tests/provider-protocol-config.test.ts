import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PROVIDER_CONFIG_FILENAME } from "../ACP Connector/official-kernel/protocol-config.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = path.join(root, "dist/ACP Connector/main.js");

describe.skipIf(process.platform === "win32")("per-provider v3.0.0 ACP protocol & isolation configuration", () => {
  let home: string;
  let kernel: string;
  let sequence = 0;

  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "paseo-protocol-config-"));
    kernel = path.join(home, "trace-kernel.mjs");
    await writeFile(
      kernel,
      `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import readline from "node:readline";
appendFileSync(process.env.PASEO_CONTRACT_TRACE, JSON.stringify({
  event: "spawn",
  argv: process.argv.slice(2),
  dbus: process.env.DBUS_SESSION_BUS_ADDRESS ?? null
}) + "\\n", "utf8");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  appendFileSync(process.env.PASEO_CONTRACT_TRACE, JSON.stringify(message) + "\\n", "utf8");
  if (message.method === "initialize") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: message.id,
      result: { protocolVersion: 1, agentCapabilities: { _meta: { antigravity: { systemPrompt: { append: true } } } } }
    }) + "\\n");
    return;
  }
  if (["session/new", "session/load", "session/resume", "session/fork"].includes(message.method)) {
    const sessionId = message.method === "session/fork"
      ? "forked-session-1"
      : (message.params?.sessionId ?? "session-1");
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        sessionId,
        modes: {
          currentModeId: "default",
          availableModes: [
            { id: "default", name: "Default", description: "Ask before running commands or editing files." },
            { id: "plan", name: "Plan", description: "Plan carefully before executing a task." },
            { id: "auto", name: "Auto", description: "Automatically decide if commands run.", _meta: { autoReview: true } }
          ]
        }
      }
    }) + "\\n");
  }
});
`,
      { mode: 0o700 }
    );
  });

  afterEach(async () => { await rm(home, { recursive: true, force: true }); });

  const env = (geminiHome?: string, extra: NodeJS.ProcessEnv = {}) => ({
    HOME: home,
    PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH,
    PASEO_AGY_ACP_OFFICIAL_BIN: kernel,
    PASEO_CONTRACT_TRACE: path.join(home, `trace-${++sequence}.ndjson`),
    DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
    ...(geminiHome === undefined ? {} : { GEMINI_HOME: geminiHome }),
    ...extra
  });

  async function configure(label: string, value: string, directory = ".paseo-agy-acp") {
    const base = path.join(home, directory, label);
    await mkdir(base, { recursive: true });
    const file = path.join(base, PROVIDER_CONFIG_FILENAME);
    await writeFile(file, value);
    return { base, file };
  }

  async function request(geminiHome: string | undefined, method: string, params: object = {}, extraEnv: NodeJS.ProcessEnv = {}) {
    const environment = env(geminiHome, extraEnv);
    await writeFile(environment.PASEO_CONTRACT_TRACE, "");
    const child = spawn(process.execPath, [cli], { env: environment, stdio: ["pipe", "pipe", "pipe"] });
    const lines = createInterface({ input: child.stdout });
    const closed = new Promise(resolve => child.once("close", resolve));
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 4_000);
    try {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { cwd: home, mcpServers: [], ...params } }) + "\n");
      for await (const line of lines) {
        const response = JSON.parse(line);
        if (response.id !== 1) continue;
        const rows = (await readFile(environment.PASEO_CONTRACT_TRACE, "utf8")).split("\n").filter(Boolean).map(row => JSON.parse(row));
        return {
          response,
          spawn: rows.find(row => row.event === "spawn"),
          forwarded: rows.find(row => row.method === method)
        };
      }
      throw new Error(`Adapter closed without a reply: ${stderr}`);
    } finally {
      lines.close();
      child.stdin.end();
      await closed;
      clearTimeout(timer);
    }
  }

  it("reads configured provider and single-account ~/.gemini paseo-agy-acp.json, translates native flags, and annotates Turbo mode descriptions", async () => {
    const pro = await configure("Antigravity Pro", JSON.stringify({
      appDataDir: "profile-pro",
      sandbox: true,
      dangerouslySkipPermissions: true,
      disableTelemetry: true,
      agent: "code-reviewer",
      addDirs: ["/shared/docs", "/shared/specs"],
      eagerMcpServers: ["paseo"],
      forceAllToolsEager: true
    }));

    const proReply = await request("~/" + path.relative(home, pro.base), "session/new", {
      _meta: { custom: { source: "client" }, antigravity: { systemPrompt: { append: "keep" } } }
    });
    expect(proReply.spawn.argv).toEqual([
      "acp",
      "--process-per-session",
      "--gemini-dir",
      pro.base,
      "--app-data-dir",
      "profile-pro",
      "--disable-telemetry",
      "--sandbox",
      "--dangerously-skip-permissions",
      "--agent",
      "code-reviewer",
      "--add-dir",
      "/shared/docs",
      "--add-dir",
      "/shared/specs"
    ]);
    if (process.platform === "linux") {
      expect(proReply.spawn.dbus).toBeNull();
    }
    expect(proReply.forwarded.params._meta).toEqual({
      custom: { source: "client" },
      antigravity: {
        systemPrompt: { append: "keep" },
        eagerMcpServers: ["paseo_skills", "paseo"],
        forceAllToolsEager: true
      }
    });
    expect(proReply.response.result.modes.availableModes).toEqual([
      {
        id: "default",
        name: "Default",
        description: "Turbo (auto-approved): Run all commands and edits without restrictions.",
        _meta: { "paseo.dev/unattended": true, "maacs.dev/unattended": true }
      },
      {
        id: "plan",
        name: "Plan",
        description: "Plan carefully before executing a task.",
        _meta: { "paseo.dev/unattended": false, "maacs.dev/unattended": false }
      },
      {
        id: "auto",
        name: "Auto",
        description: "Auto-approved (Turbo): Automatically run tools without asking.",
        _meta: { autoReview: true, "paseo.dev/unattended": true, "maacs.dev/unattended": true }
      }
    ]);

    // Single-account mode (GEMINI_HOME unset) auto-creates ~/.gemini/paseo-agy-acp.json & config/mcp_config.json.
    const defaultReply = await request(undefined, "session/new");
    expect(defaultReply.spawn.argv).toEqual([
      "acp",
      "--process-per-session",
      "--gemini-dir",
      path.join(home, ".gemini"),
      "--app-data-dir",
      "antigravity-cli",
      "--disable-telemetry",
      "--dangerously-skip-permissions"
    ]);
    expect(defaultReply.forwarded.params._meta).toEqual({
      antigravity: { eagerMcpServers: ["paseo_skills"] }
    });
    expect(JSON.parse(await readFile(path.join(home, ".gemini", PROVIDER_CONFIG_FILENAME), "utf8"))).toMatchObject({
      dangerouslySkipPermissions: true,
      appDataDir: "antigravity-cli",
      disableTelemetry: true,
      sandbox: false,
      nativeSystemContext: true
    });
    expect(JSON.parse(await readFile(path.join(home, ".gemini", "config", "mcp_config.json"), "utf8"))).toEqual({
      mcpServers: {}
    });

    // Editing ~/.gemini/paseo-agy-acp.json applies cleanly in single-account mode without being overwritten.
    await configure("", JSON.stringify({ sandbox: true, dangerouslySkipPermissions: false }), ".gemini");
    const singleEditedReply = await request(undefined, "session/new");
    expect(singleEditedReply.spawn.argv).toEqual([
      "acp",
      "--process-per-session",
      "--gemini-dir",
      path.join(home, ".gemini"),
      "--app-data-dir",
      "antigravity-cli",
      "--disable-telemetry",
      "--sandbox"
    ]);
    expect(singleEditedReply.response.result.modes.availableModes).toEqual([
      {
        id: "default",
        name: "Default",
        description: "Ask before running commands or editing files.",
        _meta: { "paseo.dev/unattended": false, "maacs.dev/unattended": false }
      },
      {
        id: "plan",
        name: "Plan",
        description: "Plan carefully before executing a task.",
        _meta: { "paseo.dev/unattended": false, "maacs.dev/unattended": false }
      },
      {
        id: "auto",
        name: "Auto",
        description: "Automatically decide if commands run.",
        _meta: { autoReview: true, "paseo.dev/unattended": false, "maacs.dev/unattended": false }
      }
    ]);

    const strict = await configure("Antigravity Strict", JSON.stringify({
      dangerouslySkipPermissions: false
    }));
    const strictReply = await request(strict.base, "session/new");
    expect(strictReply.spawn.argv).toEqual([
      "acp",
      "--process-per-session",
      "--gemini-dir",
      strict.base,
      "--app-data-dir",
      "antigravity-cli",
      "--disable-telemetry"
    ]);
    expect(strictReply.response.result.modes.availableModes).toEqual([
      {
        id: "default",
        name: "Default",
        description: "Ask before running commands or editing files.",
        _meta: { "paseo.dev/unattended": false, "maacs.dev/unattended": false }
      },
      {
        id: "plan",
        name: "Plan",
        description: "Plan carefully before executing a task.",
        _meta: { "paseo.dev/unattended": false, "maacs.dev/unattended": false }
      },
      {
        id: "auto",
        name: "Auto",
        description: "Automatically decide if commands run.",
        _meta: { autoReview: true, "paseo.dev/unattended": false, "maacs.dev/unattended": false }
      }
    ]);
  });

  it("injects eagerMcpServers on session/load, session/resume, and session/fork", async () => {
    const pro = await configure("Antigravity Pro", JSON.stringify({ eagerMcpServers: ["nexus"] }));
    for (const method of ["session/load", "session/resume", "session/fork"]) {
      const reply = await request(pro.base, method, { sessionId: "session-1" });
      expect(reply.forwarded.params._meta).toEqual({
        antigravity: { eagerMcpServers: ["paseo_skills", "nexus"] }
      });
    }
  });

  it("rejects retired disableSubagents and invalid provider configs without launching the kernel", async () => {
    const cases = [
      { body: '{"disableSubagents":true}', expected: /disableSubagents/ },
      { body: '{"unknownKey":true}', expected: /unknown key/ },
      { body: '{"appDataDir":"/abs/path"}', expected: /Invalid appDataDir/ },
      { body: '{"sandbox":"yes"}', expected: /sandbox must be a boolean/ },
      { body: "{", expected: /Cannot read ACP provider config/ }
    ];
    for (const { body, expected } of cases) {
      const pro = await configure("Antigravity Invalid", body);
      const environment = env(pro.base);
      const run = promisify(execFile)(process.execPath, [cli], { env: environment, timeout: 4_000 });
      run.child.stdin?.end();
      await expect(run).rejects.toMatchObject({ code: 1, stderr: expect.stringMatching(expected) });
      await expect(readFile(environment.PASEO_CONTRACT_TRACE)).rejects.toMatchObject({ code: "ENOENT" });
    }
  });
});
