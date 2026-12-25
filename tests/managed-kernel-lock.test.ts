import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  ensureManagedOfficialKernel,
  managedInstallReceiptPath,
  managedOfficialKernelRoot,
  OFFICIAL_KERNEL_VERSION,
  officialKernelDownload,
  withManagedKernelInstallLock
} from "../ACP Connector/official-kernel/ensure-managed-kernel.js";
import { spawn } from "node:child_process";
import { once } from "node:events";

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))); });
it("并发安装严格串行，失败释放锁且等待时间有界", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "kernel-lock-")); directories.push(directory);
  const lock = path.join(directory, "lock");
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const first = withManagedKernelInstallLock(lock, async () => { entered(); await held; });
  await ready;
  await expect(withManagedKernelInstallLock(lock, async () => { throw new Error("不应运行"); }, 10)).rejects.toThrow("安装锁超时");
  release(); await first;
  await expect(withManagedKernelInstallLock(lock, async () => { throw new Error("准备失败"); })).rejects.toThrow("准备失败");
  expect(await withManagedKernelInstallLock(lock, async () => "released")).toBe("released");
});

it("等待其他进程释放安装锁，并回收已退出进程的 owner", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "kernel-process-lock-")); directories.push(directory);
  const lock = path.join(directory, "lock");
  const script = `const fs = require('node:fs');
    const lock = process.argv[1];
    fs.mkdirSync(lock); fs.writeFileSync(lock + '/owner.json', JSON.stringify({ pid: process.pid }), 'utf8');
    process.stdout.write('ready');
    process.stdin.resume(); process.stdin.on('end', () => { fs.rmSync(lock, { recursive: true }); process.exit(0); });`;
  const child = spawn(process.execPath, ["-e", script, lock], { stdio: ["pipe", "pipe", "pipe"] });
  const exited = once(child, "exit");
  try {
    await once(child.stdout, "data");
    await expect(withManagedKernelInstallLock(lock, async () => "overlap", 15)).rejects.toThrow("安装锁超时");
    const waiting = withManagedKernelInstallLock(lock, async () => "after-process");
    child.stdin.end();
    expect(await waiting).toBe("after-process");
    await exited;
  } finally { if (child.exitCode === null) child.kill(); }

  const abandoned = spawn(process.execPath, ["-e", `const fs = require('node:fs'); fs.mkdirSync(process.argv[1]);
    fs.writeFileSync(process.argv[1] + '/owner.json', JSON.stringify({ pid: process.pid }), 'utf8');`, lock]);
  await once(abandoned, "exit");
  expect(await withManagedKernelInstallLock(lock, async () => "recovered", 1000)).toBe("recovered");
});

it("自动回收残留的空 .reaper、已死 PID .reaper 及孤儿空主锁，避免重启/强杀后永久死锁", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "kernel-stale-reaper-"));
  directories.push(directory);
  const lock = path.join(directory, "lock");
  const reaper = `${lock}.reaper`;
  const past = new Date(Date.now() - 10_000);

  // Case 1: 复现宿主机重启现场 —— 残留已死主锁 + 残留空 .reaper 目录。
  const dead = spawn(process.execPath, ["-e", "process.exit(0)"]);
  const deadPid = dead.pid!;
  await once(dead, "exit");
  await mkdir(lock, { mode: 0o700 });
  await writeFile(path.join(lock, "owner.json"), JSON.stringify({ pid: deadPid }), "utf8");
  await mkdir(reaper, { mode: 0o700 });
  await utimes(reaper, past, past);
  expect(await withManagedKernelInstallLock(lock, async () => "recovered-empty-reaper", 1000, 50)).toBe(
    "recovered-empty-reaper"
  );

  // Case 2: 残留带有已死 PID 的 .reaper 目录 + 已死主锁。
  await mkdir(lock, { mode: 0o700 });
  await writeFile(path.join(lock, "owner.json"), JSON.stringify({ pid: deadPid }), "utf8");
  await mkdir(reaper, { mode: 0o700 });
  await writeFile(path.join(reaper, "owner.json"), JSON.stringify({ pid: deadPid }), "utf8");
  expect(await withManagedKernelInstallLock(lock, async () => "recovered-dead-reaper", 1000, 60_000)).toBe(
    "recovered-dead-reaper"
  );

  // Case 3: 崩溃在 mkdir(lock) 与 writeFile(owner.json) 之间留下的陈旧孤儿空主锁。
  await mkdir(lock, { mode: 0o700 });
  await utimes(lock, past, past);
  expect(await withManagedKernelInstallLock(lock, async () => "recovered-orphan-lock", 1000, 50)).toBe(
    "recovered-orphan-lock"
  );
});

it("已安装且收据合法的托管内核走无锁快速路径，不受残留安装锁阻塞", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "kernel-lock-free-"));
  directories.push(home);
  const download = officialKernelDownload();
  const root = managedOfficialKernelRoot(home);
  const binary = path.join(root, download.binaryName);
  await mkdir(root, { recursive: true });
  const bytes = Buffer.from("#!/bin/sh\necho ok\n", "utf8");
  await writeFile(binary, bytes, { mode: 0o755 });
  const binarySha256 = createHash("sha256").update(bytes).digest("hex");
  await writeFile(
    managedInstallReceiptPath(root),
    JSON.stringify({
      schemaVersion: 1,
      kernelVersion: OFFICIAL_KERNEL_VERSION,
      platformId: download.id,
      archiveSha256: download.sha256,
      binaryName: download.binaryName,
      binarySha256
    }),
    "utf8"
  );

  // 即使磁盘上同时存在被存活进程持有的主锁与 .reaper，快速路径也应直接命中返回。
  const lockPath = `${root}.install-lock`;
  await mkdir(lockPath, { mode: 0o700 });
  await writeFile(path.join(lockPath, "owner.json"), JSON.stringify({ pid: process.pid }), "utf8");
  await mkdir(`${lockPath}.reaper`, { mode: 0o700 });

  await expect(ensureManagedOfficialKernel({ HOME: home })).resolves.toBe(binary);
});
