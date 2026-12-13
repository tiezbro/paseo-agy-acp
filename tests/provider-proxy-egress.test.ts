import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { connect, createServer as createTcpServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const cli = fileURLToPath(new URL("../dist/ACP Connector/main.js", import.meta.url));
const exec = promisify(execFile);

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test address");
  return address.port;
}

async function readBytes(socket: Socket, length: number): Promise<Buffer> {
  let data: Buffer | null;
  while ((data = socket.read(length)) === null) await once(socket, "readable");
  return data;
}

function tunnel(client: Duplex, originPort: number, reply: string | Buffer, head?: Buffer) {
  const upstream = connect(originPort, "127.0.0.1", () => {
    client.write(reply);
    if (head?.length) upstream.write(head);
    client.pipe(upstream).pipe(client);
  });
  client.on("error", () => upstream.destroy());
  upstream.on("error", () => client.destroy());
  upstream.on("close", () => client.destroy());
  client.on("close", () => upstream.destroy());
}

it("separates provider egress for login, ACP sessions and the IP check while keeping MCP local", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "agy-egress-"));
  const servers: Server[] = [];
  const requests: string[] = [];
  const fixtureUser = "fixture-user";
  const fixturePassword = "fixture-pass";
  const echoHost = "agy-egress.test";
  const echo = `https://${echoHost}/ip`;
  const kernel = path.join(directory, "kernel.mjs");
  const cert = path.join(directory, "test.crt");
  const key = path.join(directory, "test.key");

  try {
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "1",
      "-subj", `/CN=${echoHost}`, "-addext", `subjectAltName=DNS:${echoHost},IP:127.0.0.1,IP:192.0.2.44`,
      "-keyout", key, "-out", cert
    ], { stdio: "ignore", timeout: 3000 });
    const tls = { key: readFileSync(key), cert: readFileSync(cert) };
    writeFileSync(kernel, `#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
const curl = (url, ...options) =>
  execFileSync("curl", ["-q", "-s", "--max-time", "3", "--proxy-cacert", process.env.CURL_CA_BUNDLE,
    ...options, url], { encoding: "utf8" }).trim();
if (process.argv.includes("--login")) {
  curl(process.env.TEST_ECHO + "/login/" + process.env.GEMINI_HOME.split("/").pop(), "--fail");
  process.exit(0);
}
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  let result = { protocolVersion: 1 };
  if (method === "session/new") {
    const mcp = params.mcpServers.find(server => server.name === "paseo_skills");
    const localStatus = curl(mcp.url, "-o", "/dev/null", "-w", "%{http_code}");
    const ip = curl(process.env.TEST_ECHO + "/session", "--fail");
    const bypassPreserved = ["NO_PROXY", "no_proxy"].every(name =>
      ["legacy-upper.test", "legacy-lower.test", "localhost", "127.0.0.1", "::1"].every(
        host => process.env[name].split(",").includes(host)
      )
    );
    result = { sessionId: "fixture", _meta: { localStatus, ip, bypassPreserved } };
  }
  if (method === "session/list") {
    result = { sessions: [], _meta: { noProxy: process.env.NO_PROXY, noProxyLower: process.env.no_proxy,
      http: process.env.HTTP_PROXY, httpsLower: process.env.https_proxy } };
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
}
`, { mode: 0o700 });

    const makeExit = async (label: string, ip: string, transport: "http" | "https" | "socks5") => {
      const origin = createHttpsServer(tls, (request, response) => {
        requests.push(`${label} ${request.url}`);
        response.end(`${ip}\n`);
      });
      servers.push(origin);
      const originPort = await listen(origin);
      const proxyAddress = `${fixtureUser}:${fixturePassword}@127.0.0.1`;
      if (transport === "socks5") {
        const proxy = createTcpServer(client => {
          client.on("error", () => client.destroy());
          client.setTimeout(3000, () => client.destroy());
          void (async () => {
            const [version, methods] = await readBytes(client, 2);
            if (version !== 5 || !(await readBytes(client, methods)).includes(2)) throw new Error();
            client.write(Buffer.from([5, 2]));
            const [authVersion, userLength] = await readBytes(client, 2);
            const user = (await readBytes(client, userLength)).toString();
            const [keyLength] = await readBytes(client, 1);
            const key = (await readBytes(client, keyLength)).toString();
            if (authVersion !== 1 || user !== fixtureUser || key !== fixturePassword) throw new Error();
            client.write(Buffer.from([1, 0]));
            const [connectVersion, command, , addressType] = await readBytes(client, 4);
            let host: string;
            if (addressType === 3) {
              const [length] = await readBytes(client, 1);
              host = (await readBytes(client, length)).toString();
            } else if (addressType === 1) {
              host = [...await readBytes(client, 4)].join(".");
            } else {
              throw new Error();
            }
            const port = (await readBytes(client, 2)).readUInt16BE();
            if (connectVersion !== 5 || command !== 1 || port !== 443 ||
                (host !== echoHost && host !== "192.0.2.44")) throw new Error();
            requests.push(`socks5 CONNECT ${host}`);
            tunnel(client, originPort, Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          })().catch(() => client.destroy());
        });
        servers.push(proxy);
        return { url: `socks5h://${proxyAddress}:${await listen(proxy)}`, originPort };
      }

      const proxy = transport === "https" ? createHttpsServer(tls) : createServer();
      servers.push(proxy);
      proxy.on("request", (_request, response) => {
        requests.push(`${label} unexpected HTTP`);
        response.writeHead(502).end();
      });
      proxy.on("connect", (request, client, head) => {
        const expected = "Basic " + Buffer.from(`${fixtureUser}:${fixturePassword}`).toString("base64");
        if (request.url !== `${echoHost}:443` || request.headers["proxy-authorization"] !== expected) {
          requests.push(`${label} rejected CONNECT`);
          client.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
          return;
        }
        tunnel(client, originPort, "HTTP/1.1 200 Connection established\r\n\r\n", head);
      });
      return { url: `${transport}://${proxyAddress}:${await listen(proxy)}`, originPort };
    };

    const [pro, max, socks] = await Promise.all([
      makeExit("pro", "192.0.2.10", "http"),
      makeExit("max", "2001:db8::20", "https"),
      makeExit("socks", "192.0.2.30", "socks5")
    ]);
    const env = {
      HOME: directory, PASEO_HOME: directory,
      PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}`,
      PASEO_AGY_ACP_OFFICIAL_BIN: kernel, TEST_ECHO: echo, CURL_CA_BUNDLE: cert,
      HTTP_PROXY: "http://127.0.0.1:1", https_proxy: "http://127.0.0.1:1",
      NO_PROXY: "legacy-upper.test,[::1]", no_proxy: "legacy-lower.test"
    };
    const run = async (environment: NodeJS.ProcessEnv, ...args: string[]) => {
      const result = await exec(process.execPath, [cli, ...args], { env: environment, timeout: 4000 })
        .then(result => ({ ...result, code: 0 }), error => ({
          code: error.code, stdout: String(error.stdout), stderr: String(error.stderr)
        }));
      expect((result.stdout + result.stderr).includes(fixtureUser)).toBe(false);
      expect((result.stdout + result.stderr).includes(fixturePassword)).toBe(false);
      return result;
    };
    const withProvider = (label: string, proxy: string) => ({
      ...env, GEMINI_HOME: path.join(directory, label), PASEO_AGY_ACP_PROXY_URL: proxy
    });
    const rpc = async (environment: NodeJS.ProcessEnv, method: string, params: object) => {
      const child = spawn(process.execPath, [cli], { env: environment, stdio: ["pipe", "pipe", "pipe"] });
      const lines = createInterface({ input: child.stdout });
      const closed = new Promise(resolve => child.once("close", resolve));
      let stderr = "";
      child.stderr.on("data", chunk => { stderr += String(chunk); });
      const timer = setTimeout(() => child.kill("SIGKILL"), 4000);
      try {
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) + "\n");
        for await (const line of lines) {
          const reply = JSON.parse(line);
          if (reply.id === 1) return reply;
        }
        throw new Error("Adapter closed without a reply");
      } finally {
        lines.close();
        child.stdin.end();
        await closed;
        clearTimeout(timer);
        expect(stderr.includes(fixtureUser) || stderr.includes(fixturePassword)).toBe(false);
      }
    };

    for (const [label, proxy, ip] of [
      ["pro", pro.url, "192.0.2.10"], ["max", max.url, "2001:db8::20"], ["socks", socks.url, "192.0.2.30"]
    ]) {
      const provider = withProvider(label, proxy);
      expect(await run(provider, "--login")).toMatchObject({ code: 0, stdout: "" });
      expect(await rpc(provider, "session/new", { cwd: directory, mcpServers: [] })).toMatchObject({
        result: { _meta: { ip, localStatus: "405", bypassPreserved: true } }
      });
      expect(await run(provider, "--check-egress", echo)).toEqual({ code: 0, stdout: `${ip}\n`, stderr: "" });
    }
    expect(await rpc(env, "session/list", {})).toMatchObject({
      result: { _meta: { http: env.HTTP_PROXY, httpsLower: env.https_proxy, noProxy: env.NO_PROXY, noProxyLower: env.no_proxy } }
    });
    expect(await run({ ...env, https_proxy: "" }, "--check-egress", `https://127.0.0.1:${pro.originPort}/ip`))
      .toEqual({ code: 0, stdout: "192.0.2.10\n", stderr: "" });
    expect(await run(withProvider("socks", socks.url.replace("socks5h:", "socks5:")), "--check-egress", "https://192.0.2.44/ip"))
      .toEqual({ code: 0, stdout: "192.0.2.30\n", stderr: "" });
    expect(await run(withProvider("pro", pro.url.replace(fixturePassword, "wrong")), "--check-egress", echo))
      .toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("egress check failed") });
    expect(await run(withProvider("pro", pro.url.replace("http:", "socks4:")), "--login"))
      .toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining("PASEO_AGY_ACP_PROXY_URL") });
    expect(requests).toEqual([
      "pro /ip/login/pro", "pro /ip/session", "pro /ip",
      "max /ip/login/max", "max /ip/session", "max /ip",
      "socks5 CONNECT agy-egress.test", "socks /ip/login/socks",
      "socks5 CONNECT agy-egress.test", "socks /ip/session",
      "socks5 CONNECT agy-egress.test", "socks /ip",
      "pro /ip", "socks5 CONNECT 192.0.2.44", "socks /ip",
      "pro rejected CONNECT"
    ]);
  } finally {
    await Promise.all(servers.map(server => new Promise<void>(resolve => {
      server.close(() => resolve());
      if ("closeAllConnections" in server) (server as ReturnType<typeof createServer>).closeAllConnections();
    })));
    rmSync(directory, { recursive: true, force: true });
  }
}, 20000);
