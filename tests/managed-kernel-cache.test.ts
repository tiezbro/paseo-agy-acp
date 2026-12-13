import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  ensureManagedOfficialKernel,
  managedInstallReceiptPath,
  managedOfficialKernelRoot,
  OFFICIAL_KERNEL_VERSION,
  officialKernelDownload,
  verifyManagedKernelReceipt
} from "../ACP Connector/official-kernel/ensure-managed-kernel.js";

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

it.each(["current", "missing-receipt", "old-version", "wrong-archive-sha", "tampered-binary"])(
  "缓存 %s 按安装收据与二进制 SHA-256 决定是否重新准备",
  async state => {
    const home = await mkdtemp(path.join(os.tmpdir(), "kernel-cache-"));
    directories.push(home);
    const download = officialKernelDownload();
    const root = managedOfficialKernelRoot(home);
    const binary = path.join(root, download.binaryName);
    await mkdir(root, { recursive: true });
    const binaryBytes = Buffer.from("#!/bin/sh\necho fake-1.5.29\n", "utf8");
    await writeFile(binary, binaryBytes, { mode: 0o755 });
    const binarySha = createHash("sha256").update(binaryBytes).digest("hex");

    if (state !== "missing-receipt") {
      await writeFile(
        managedInstallReceiptPath(root),
        JSON.stringify({
          schemaVersion: 1,
          kernelVersion: state === "old-version" ? "1.5.2" : OFFICIAL_KERNEL_VERSION,
          platformId: download.id,
          archiveSha256: state === "wrong-archive-sha" ? "0".repeat(64) : download.sha256,
          binaryName: download.binaryName,
          binarySha256: state === "tampered-binary" ? "f".repeat(64) : binarySha
        }),
        "utf8"
      );
    }

    const fetchMock = vi.fn().mockRejectedValue(new Error("rebuild-required"));
    vi.stubGlobal("fetch", fetchMock);
    if (state === "current") {
      await expect(ensureManagedOfficialKernel({ HOME: home })).resolves.toBe(binary);
      expect(fetchMock).not.toHaveBeenCalled();
    } else {
      await expect(ensureManagedOfficialKernel({ HOME: home })).rejects.toThrow("rebuild-required");
      expect(fetchMock).toHaveBeenCalledOnce();
    }
  }
);

it("Windows 直接 .exe 收据要求 binarySha256 与官方发布 SHA-256 一致", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "kernel-win-receipt-"));
  directories.push(root);
  const winDownload = officialKernelDownload("win32", "x64");
  const fakeDownload = { ...winDownload, sha256: createHash("sha256").update("fake-exe").digest("hex") };
  await writeFile(path.join(root, fakeDownload.binaryName), "fake-exe", "utf8");
  await writeFile(
    managedInstallReceiptPath(root),
    JSON.stringify({
      schemaVersion: 1,
      kernelVersion: OFFICIAL_KERNEL_VERSION,
      platformId: fakeDownload.id,
      archiveSha256: fakeDownload.sha256,
      binaryName: fakeDownload.binaryName,
      binarySha256: fakeDownload.sha256
    }),
    "utf8"
  );
  await expect(verifyManagedKernelReceipt(root, fakeDownload)).resolves.toBe(true);
  await expect(verifyManagedKernelReceipt(root, winDownload)).resolves.toBe(false);
});
