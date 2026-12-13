import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { chmodSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const OFFICIAL_KERNEL_VERSION = "1.5.29";
const OFFICIAL_RELEASE_TAG = "1.5.29-4984632496750592";
const RECEIPT_FILENAME = "install-receipt.json";

export interface OfficialKernelDownload {
  readonly id: string;
  readonly url: string;
  readonly sha256: string;
  readonly format: "tar.gz" | "binary";
  readonly binaryName: string;
}

export interface ManagedKernelReceipt {
  readonly schemaVersion: 1;
  readonly kernelVersion: string;
  readonly platformId: string;
  readonly archiveSha256: string;
  readonly binaryName: string;
  readonly binarySha256: string;
}

const OFFICIAL_KERNEL_DOWNLOADS: Readonly<Record<string, OfficialKernelDownload>> = Object.freeze({
  "linux-x64": Object.freeze({
    id: "linux-x64",
    url: `https://storage.googleapis.com/antigravity-public/antigravity-cli/${OFFICIAL_RELEASE_TAG}/linux-x64/cli_linux_x64.tar.gz`,
    sha256: "617ab53be8c77ad6c496ca9d3d108f569612b82785d639c69c45b0075b263555",
    format: "tar.gz",
    binaryName: "antigravity"
  }),
  "linux-arm64": Object.freeze({
    id: "linux-arm64",
    url: `https://storage.googleapis.com/antigravity-public/antigravity-cli/${OFFICIAL_RELEASE_TAG}/linux-arm/cli_linux_arm64.tar.gz`,
    sha256: "b9669b72775e0fe604ae71389b2b4fd34bf4a0dc8ed4edae7806349a677a6a20",
    format: "tar.gz",
    binaryName: "antigravity"
  }),
  "darwin-arm64": Object.freeze({
    id: "darwin-arm64",
    url: `https://storage.googleapis.com/antigravity-public/antigravity-cli/${OFFICIAL_RELEASE_TAG}/darwin-arm/cli_mac_arm64.tar.gz`,
    sha256: "66fd36a9d337ab7328d1c5fc617724c2bc1e4cd42918c4cb59dcaa8e4c26e664",
    format: "tar.gz",
    binaryName: "antigravity"
  }),
  "darwin-x64": Object.freeze({
    id: "darwin-x64",
    url: `https://storage.googleapis.com/antigravity-public/antigravity-cli/${OFFICIAL_RELEASE_TAG}/darwin-x64/cli_mac_x64.tar.gz`,
    sha256: "3a7daf4897fca675e52cba96a81a94feb8f62d78812b22c27d80621f3acecf5d",
    format: "tar.gz",
    binaryName: "antigravity"
  }),
  "win32-x64": Object.freeze({
    id: "win32-x64",
    url: `https://storage.googleapis.com/antigravity-public/antigravity-cli/${OFFICIAL_RELEASE_TAG}/windows-x64/cli_windows_x64.exe`,
    sha256: "1e6bc614f11310a6c6e9c6d643d3309f071d7d9f099e7e24c9007f0fea59e88c",
    format: "binary",
    binaryName: "cli_windows_x64.exe"
  }),
  "win32-arm64": Object.freeze({
    id: "win32-arm64",
    url: `https://storage.googleapis.com/antigravity-public/antigravity-cli/${OFFICIAL_RELEASE_TAG}/windows-arm/cli_windows_arm64.exe`,
    sha256: "be5ea15ffb58c82f7f59ee028b0d59bde28e9ef18287671c6325810d4573fb59",
    format: "binary",
    binaryName: "cli_windows_arm64.exe"
  })
});

export function officialKernelDownload(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): OfficialKernelDownload {
  const download = OFFICIAL_KERNEL_DOWNLOADS[`${platform}-${arch}`];
  if (download === undefined) {
    throw new Error(`no official Antigravity ACP ${OFFICIAL_KERNEL_VERSION} download for ${platform} ${arch}`);
  }
  return download;
}

export function managedOfficialKernelRoot(home = homedir()): string {
  return path.join(home, ".local", "opt", `antigravity-cli-${OFFICIAL_KERNEL_VERSION}`);
}

export function managedOfficialBinaryPath(
  home = homedir(),
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): string {
  return path.join(managedOfficialKernelRoot(home), officialKernelDownload(platform, arch).binaryName);
}

export function managedInstallReceiptPath(root: string): string {
  return path.join(root, RECEIPT_FILENAME);
}

export function usesManagedOfficialKernel(configured: string | undefined, home = homedir()): boolean {
  const value = configured?.trim() ?? "";
  if (value.length === 0) return true;
  const normalized = path.resolve(value);
  const managed = [
    path.join(managedOfficialKernelRoot(home), "antigravity"),
    path.join(managedOfficialKernelRoot(home), "cli_windows_x64.exe"),
    path.join(managedOfficialKernelRoot(home), "cli_windows_arm64.exe"),
    // Legacy v2 managed paths auto-upgrade to managed 1.5.29.
    path.join(home, ".local", "opt", "paseo-agy-acp-kernel-compat", "agy-acp-kernel-compat-active"),
    path.join(home, ".local", "opt", "agy-acp-server-1.5.2", "agy-acp-server-canary"),
    path.join(home, ".local", "opt", "agy-acp-server-1.4.5", "agy-acp-server-canary"),
    path.join(home, ".local", "opt", "agy-acp-server-agy_acp_server_20260818_01_RC01", "agy-acp-server-canary")
  ];
  return managed.includes(normalized);
}

export async function verifyManagedKernelReceipt(
  root: string,
  download: OfficialKernelDownload
): Promise<boolean> {
  const binaryPath = path.join(root, download.binaryName);
  const receiptPath = managedInstallReceiptPath(root);
  if (!existsSync(binaryPath) || !existsSync(receiptPath)) return false;
  try {
    const parsed = JSON.parse(await readFile(receiptPath, "utf8")) as Partial<ManagedKernelReceipt>;
    if (
      parsed.schemaVersion !== 1 ||
      parsed.kernelVersion !== OFFICIAL_KERNEL_VERSION ||
      parsed.platformId !== download.id ||
      parsed.archiveSha256 !== download.sha256 ||
      parsed.binaryName !== download.binaryName ||
      typeof parsed.binarySha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(parsed.binarySha256)
    ) {
      return false;
    }
    if (download.format === "binary" && parsed.binarySha256 !== download.sha256) return false;
    return (await sha256File(binaryPath)) === parsed.binarySha256;
  } catch {
    return false;
  }
}

export async function ensureManagedOfficialKernel(environment: NodeJS.ProcessEnv = process.env): Promise<string> {
  const configured = environment.PASEO_AGY_ACP_OFFICIAL_BIN?.trim();
  const home = environment.HOME?.trim() || homedir();
  if (!usesManagedOfficialKernel(configured, home)) return configured ?? "";
  const download = officialKernelDownload();
  const officialRoot = managedOfficialKernelRoot(home);
  return withManagedKernelInstallLock(`${officialRoot}.install-lock`, async () => {
    const binaryPath = path.join(officialRoot, download.binaryName);
    if (await verifyManagedKernelReceipt(officialRoot, download)) {
      return binaryPath;
    }
    await installOfficialPayload(officialRoot, download);
    process.stderr.write(`paseo-agy-acp is using the managed ${OFFICIAL_KERNEL_VERSION} kernel at ${binaryPath}\n`);
    return binaryPath;
  });
}

/** 跨进程互斥覆盖下载、解压与收据写入；只回收确认已退出的本机进程锁。 */
export async function withManagedKernelInstallLock<T>(
  lockPath: string,
  action: () => Promise<T>,
  timeoutMs = 180_000
): Promise<T> {
  await mkdir(path.dirname(lockPath), { recursive: true, mode: 0o755 });
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      await mkdir(lockPath, { mode: 0o700 });
      try {
        await writeFile(path.join(lockPath, "owner.json"), JSON.stringify({ pid: process.pid }), "utf8");
      } catch (error) {
        await rm(lockPath, { recursive: true, force: true });
        throw error;
      }
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const reaper = `${lockPath}.reaper`;
      let reaping = false;
      try {
        await mkdir(reaper, { mode: 0o700 });
        reaping = true;
        const owner = JSON.parse(await readFile(path.join(lockPath, "owner.json"), "utf8")) as { pid?: unknown };
        if (typeof owner.pid === "number" && Number.isSafeInteger(owner.pid) && owner.pid > 0) {
          try {
            process.kill(owner.pid, 0);
          } catch (probe) {
            if ((probe as NodeJS.ErrnoException).code === "ESRCH") {
              await rm(lockPath, { recursive: true, force: true });
            }
          }
        }
      } catch {
        // owner 正在写入、其他回收者工作或损坏时不擅自抢占。
      } finally {
        if (reaping) await rm(reaper, { recursive: true, force: true });
      }
      if (Date.now() >= deadline) throw new Error("等待官方内核安装锁超时；请检查是否仍有安装进程运行");
      await delay(Math.min(100, Math.max(1, deadline - Date.now())));
    }
  }
  try {
    return await action();
  } finally {
    await rm(lockPath, { recursive: true, force: true });
  }
}

async function installOfficialPayload(root: string, download: OfficialKernelDownload): Promise<void> {
  mkdirSync(path.dirname(root), { recursive: true, mode: 0o755 });
  const stage = await mkdtemp(`${root}.install-`);
  const partialPath = path.join(stage, download.format === "tar.gz" ? "antigravity-cli.tar.gz.partial" : `${download.binaryName}.partial`);
  try {
    process.stderr.write(
      `Downloading the official Antigravity ACP kernel ${OFFICIAL_KERNEL_VERSION} for ${download.id}\n${download.url}\n`
    );
    await downloadFile(download.url, partialPath);
    const downloadedSha = await sha256File(partialPath);
    if (downloadedSha !== download.sha256) {
      throw new Error(`official kernel download checksum mismatch for ${download.id}`);
    }
    const stagedBinary = path.join(stage, download.binaryName);
    if (download.format === "tar.gz") {
      const archivePath = path.join(stage, "antigravity-cli.tar.gz");
      renameSync(partialPath, archivePath);
      extractTarGz(archivePath, stage);
      await rm(archivePath, { force: true });
    } else {
      renameSync(partialPath, stagedBinary);
    }
    if (!existsSync(stagedBinary)) {
      throw new Error("official kernel package is missing the executable");
    }
    if (process.platform !== "win32") {
      chmodSync(stagedBinary, 0o755);
    }
    const binarySha256 = download.format === "binary" ? downloadedSha : await sha256File(stagedBinary);
    const receipt: ManagedKernelReceipt = {
      schemaVersion: 1,
      kernelVersion: OFFICIAL_KERNEL_VERSION,
      platformId: download.id,
      archiveSha256: download.sha256,
      binaryName: download.binaryName,
      binarySha256
    };
    await writeFile(managedInstallReceiptPath(stage), `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o644 });

    if (existsSync(root)) {
      const previous = `${stage}.previous`;
      await rename(root, previous);
      try {
        await rename(stage, root);
      } catch (error) {
        await rename(previous, root);
        throw error;
      }
      try {
        await rmdir(previous);
      } catch {
        process.stderr.write(`Previous managed kernel files retained at ${previous}\n`);
      }
    } else {
      await rename(stage, root);
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

function extractTarGz(archivePath: string, destination: string): void {
  const extracted = spawnSync("tar", ["-xzf", archivePath, "-C", destination], {
    stdio: "inherit",
    timeout: 60_000
  });
  if (extracted.status !== 0) {
    throw new Error("official kernel tar.gz archive could not be extracted");
  }
}

async function downloadFile(url: string, destination: string): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok || response.body === null) {
    throw new Error(`official kernel download failed with HTTP ${response.status}`);
  }
  const { open } = await import("node:fs/promises");
  const handle = await open(destination, "w", 0o644);
  try {
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value !== undefined) await handle.writeFile(value);
    }
  } finally {
    await handle.close();
  }
}

export async function sha256File(filePath: string): Promise<string> {
  const { open } = await import("node:fs/promises");
  const handle = await open(filePath, "r");
  try {
    const hash = createHash("sha256");
    const stream = handle.createReadStream();
    for await (const chunk of stream) hash.update(chunk);
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}
