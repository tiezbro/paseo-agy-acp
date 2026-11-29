import { execFile } from "node:child_process";
import { isIP } from "node:net";
import { promisify } from "node:util";

const exec = promisify(execFile);

export function providerProxyEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { PASEO_AGY_ACP_PROXY_URL, ...rest } = environment;
  const configured = PASEO_AGY_ACP_PROXY_URL?.trim();
  if (!configured) return environment;

  let proxy: URL;
  try {
    if (!/^(?:https?|socks5h?):\/\/[^/?#\\\s]+\/?$/i.test(configured)) throw new Error();
    proxy = new URL(configured);
    if (!proxy.hostname) throw new Error();
  } catch {
    throw new Error("PASEO_AGY_ACP_PROXY_URL must be an HTTP(S), SOCKS5 or SOCKS5H proxy URL without a path, query, or fragment");
  }

  const bypass = new Set([
    ...[rest.NO_PROXY, rest.no_proxy].flatMap(value => (value ?? "").split(",")
      .map(host => host.trim().replace(/^\[::1\]$/, "::1")).filter(Boolean)),
    "localhost", "127.0.0.1", "::1"
  ]);
  const noProxy = bypass.has("*") ? "*" : [...bypass].join(",");
  return {
    ...rest,
    HTTP_PROXY: proxy.href,
    http_proxy: proxy.href,
    HTTPS_PROXY: proxy.href,
    https_proxy: proxy.href,
    NO_PROXY: noProxy,
    no_proxy: noProxy
  };
}

export async function checkEgress(environment: NodeJS.ProcessEnv, endpoint = "https://api.ipify.org/"): Promise<string> {
  const url = URL.parse(endpoint);
  if (url?.protocol !== "https:" || url.username || url.password) {
    throw new Error("egress check requires an HTTPS IP echo URL without credentials");
  }

  try {
    const { stdout } = await exec("curl", [
      "-q", "--silent", "--fail", "--globoff", "--proto", "=https", "--max-time", "10",
      ...(environment.CURL_CA_BUNDLE ? ["--proxy-cacert", environment.CURL_CA_BUNDLE] : []),
      "--url", url.href
    ], { env: environment, maxBuffer: 1024, timeout: 11_000, windowsHide: true });
    const ip = stdout.trim();
    if (isIP(ip) !== 0) return ip;
  } catch {
    // Never show curl errors, which may contain connection details.
  }
  throw new Error("egress check failed; check curl, the proxy, and the HTTPS IP echo endpoint");
}
