import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = path.join(root, "dist/ACP Connector/main.js");
const sessionId = "a6588f0c-9ee4-4fd2-a37f-bdbc18d773db";

describe.skipIf(process.platform === "win32")("per-provider ACP protocol configuration", () => {
  let home: string;
  let kernel: string;
  let sequence = 0;

  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "paseo-protocol-config-"));
    kernel = path.join(home, "contract-kernel.mjs");
    const fixture = await readFile(path.join(root, "tests/helpers/paseo-contract-kernel.mjs"), "utf8");
    await writeFile(kernel, fixture, { mode: 0o700 });
  });

  afterEach(async () => { await rm(home, { recursive: true, force: true }); });

  const env = (geminiHome?: string) => ({
    HOME: home,
    PATH: path.dirname(process.execPath) + path.delimiter + process.env.PATH,
    PASEO_AGY_ACP_OFFICIAL_BIN: kernel,
    PASEO_CONTRACT_TRACE: path.join(home, `trace-${++sequence}.ndjson`),
    GEMINI_HOME: geminiHome
  });

  async function configure(label: string, value: string, directory = ".paseo-agy-acp") {
    const base = path.join(home, directory, label);
    const acp = path.join(base, "antigravity-acp");
    await mkdir(acp, { recursive: true });
    await writeFile(path.join(acp, "config.json"), value);
    return { base, acp };
  }

  async function request(geminiHome: string | undefined, method: string, params: object = {}) {
    const environment = env(geminiHome);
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
        const requests = (await readFile(environment.PASEO_CONTRACT_TRACE, "utf8")).split("\n").filter(Boolean);
        return { response, forwarded: requests.map(row => JSON.parse(row)).find(row => row.method === method) };
      }
      throw new Error(`Adapter closed without a reply: ${stderr}`);
    } finally {
      lines.close();
      child.stdin.end();
      await closed;
      clearTimeout(timer);
    }
  }

  it("reads only the configured provider's ACP file and leaves other metadata intact", async () => {
    const pro = await configure("Antigravity Pro", '{"disableSubagents":true}');
    const max = await configure("Antigravity Max", '{"disableSubagents":false}');
    await configure("", '{"disableSubagents":true}', ".gemini");
    await writeFile(path.join(max.base, "config.json"), '{"disableSubagents":true}');
    await writeFile(path.join(max.acp, "settings.json"), '{"disableSubagents":true}');
    const meta = {
      custom: { source: "client" },
      agy: { enabledTools: ["start_subagent", "view_file"], disabledTools: "run_command, run_command" },
      antigravity: { systemPrompt: { append: "keep this" } }
    };
    const [proReply, maxReply, liteReply, defaultReply, freshProReply] = await Promise.all([
      request("~/" + path.relative(home, pro.base), "session/new", { _meta: meta }),
      request(max.base, "session/new", { _meta: meta }),
      request(path.join(home, ".paseo-agy-acp", "Antigravity Lite"), "session/new", { _meta: meta }),
      request(undefined, "session/new", { _meta: meta }),
      request(pro.base, "session/new")
    ]);
    expect(proReply.response.result.sessionId).toBeTruthy();
    expect(proReply.forwarded.params._meta).toEqual({
      ...meta,
      antigravity: { ...meta.antigravity, disabledTools: ["run_command", "start_subagent"] }
    });
    for (const reply of [maxReply, liteReply, defaultReply]) {
      expect(reply.forwarded.params._meta).toEqual(meta);
    }
    expect(freshProReply.forwarded.params._meta).toEqual({ antigravity: { disabledTools: ["start_subagent"] } });
  });

  it("adds the restriction on load and resume without replacing saved filters or explicit client overrides", async () => {
    const pro = await configure("Antigravity Pro", '{"disableSubagents":true}');
    const conversations = path.join(pro.acp, "conversations");
    await mkdir(conversations);
    await writeFile(path.join(conversations, sessionId + ".meta"), JSON.stringify({
      tool_filter: { enabledTools: ["view_file", "start_subagent"], disabledTools: ["run_command"] }
    }));
    for (const method of ["session/load", "session/resume"]) {
      const { response, forwarded } = await request(pro.base, method, { sessionId });
      expect(response.result.sessionId).toBe(sessionId);
      expect(forwarded.params._meta.antigravity).toEqual({
        enabledTools: ["view_file", "start_subagent"], disabledTools: ["run_command", "start_subagent"]
      });
    }
    const { forwarded } = await request(pro.base, "session/resume", {
      sessionId,
      _meta: { agy: { disabledTools: ["run_command"] }, antigravity: { disabledTools: [] } }
    });
    expect(forwarded.params._meta.antigravity).toEqual({ disabledTools: ["start_subagent"] });
  });

  it("refuses to replace restrictions when stored metadata is invalid", async () => {
    const pro = await configure("Antigravity Pro", '{"disableSubagents":true}');
    const conversations = path.join(pro.acp, "conversations");
    await mkdir(conversations);
    await writeFile(path.join(conversations, sessionId + ".meta"), "{");
    const { response, forwarded } = await request(pro.base, "session/resume", { sessionId });
    expect(response.error?.message).toContain("saved tool filter");
    expect(forwarded).toBeUndefined();
    const unsafe = await request(pro.base, "session/load", { sessionId: "../not-a-session-id" });
    expect(unsafe.response.error?.message).toContain("session ID");
    expect(unsafe.forwarded).toBeUndefined();
  });

  it("reports invalid protocol configuration without launching the kernel", async () => {
    for (const value of ['{"disableSubagents":"true"}', "{"]) {
      const pro = await configure("Antigravity Pro", value);
      const environment = env(pro.base);
      const run = promisify(execFile)(process.execPath, [cli], { env: environment, timeout: 4_000 });
      run.child.stdin?.end();
      await expect(run).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining(path.join(pro.acp, "config.json")) });
      await expect(readFile(environment.PASEO_CONTRACT_TRACE)).rejects.toMatchObject({ code: "ENOENT" });
    }
  });
});
