import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { runOfficialLogin } from "../ACP Connector/official-kernel/login.js";

describe("官方 1.5.29 acp --login 四重隔离与交互透传", () => {
  it.each([
    { label: "success", exitCode: 0, code: "auth-code-123" },
    { label: "rejected", exitCode: 1, code: "bad-code" }
  ])("登录 ($label) 传递隔离参数、剥离 Linux keyring 环境变量并原样返回退出码", async ({ exitCode, code }) => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "paseo-login-v3-"));
    const geminiHome = path.join(directory, "account-a");
    const kernel = path.join(directory, "fake-antigravity.mjs");
    const traceFile = path.join(directory, "login-trace.json");
    writeFileSync(
      kernel,
      `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import readline from "node:readline";
process.stdout.write("Open the following URL in your browser:\\nhttps://accounts.example/authorize\\nPaste authorization code: ");
const rl = readline.createInterface({ input: process.stdin });
rl.once("line", (line) => {
  writeFileSync(process.env.TEST_LOGIN_TRACE, JSON.stringify({
    argv: process.argv.slice(2),
    receivedCode: line.trim(),
    dbus: process.env.DBUS_SESSION_BUS_ADDRESS ?? null,
    gnomeKeyring: process.env.GNOME_KEYRING_CONTROL ?? null,
    gnomePid: process.env.GNOME_KEYRING_PID ?? null,
    kwallet: process.env.KWALLET_FOLDER ?? null
  }), "utf8");
  rl.close();
  process.exit(${exitCode});
});
`,
      "utf8"
    );
    chmodSync(kernel, 0o755);

    const input = new PassThrough();
    input.end(`${code}\n`);
    const output: string[] = [];
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      output.push(String(chunk));
      return true;
    });

    try {
      const actual = await runOfficialLogin(
        {
          ...process.env,
          HOME: directory,
          GEMINI_HOME: geminiHome,
          PASEO_AGY_ACP_OFFICIAL_BIN: kernel,
          TEST_LOGIN_TRACE: traceFile,
          DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
          GNOME_KEYRING_CONTROL: "/run/user/1000/keyring",
          GNOME_KEYRING_PID: "1234",
          KWALLET_FOLDER: "Passwords"
        },
        "3.0.0",
        input
      );

      expect(actual).toBe(exitCode);
      expect(existsSync(path.join(geminiHome, "antigravity-cli"))).toBe(true);
      if (process.platform !== "win32") {
        expect(statSync(geminiHome).mode & 0o777).toBe(0o700);
      }
      const trace = JSON.parse(readFileSync(traceFile, "utf8")) as {
        argv: string[];
        receivedCode: string;
        dbus: string | null;
        gnomeKeyring: string | null;
        gnomePid: string | null;
        kwallet: string | null;
      };
      expect(trace.argv).toEqual([
        "acp",
        "--login",
        "--gemini-dir",
        geminiHome,
        "--app-data-dir",
        "antigravity-cli",
        "--disable-telemetry"
      ]);
      expect(trace.receivedCode).toBe(code);
      if (process.platform === "linux") {
        expect(trace.dbus).toBeNull();
        expect(trace.gnomeKeyring).toBeNull();
        expect(trace.gnomePid).toBeNull();
        expect(trace.kwallet).toBeNull();
      }
      expect(output.join("")).toContain("https://accounts.example/authorize");
    } finally {
      stderr.mockRestore();
      input.destroy();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
