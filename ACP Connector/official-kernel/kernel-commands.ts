import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import {
  ensureManagedOfficialKernel,
  managedOfficialKernelRoot,
  OFFICIAL_KERNEL_VERSION,
  officialKernelDownload,
  usesManagedOfficialKernel,
  verifyManagedKernelReceipt
} from "./ensure-managed-kernel.js";
import {
  inspectIsolationHealth,
  resolveIsolationProfile,
  type IsolationHealthReport
} from "./isolation.js";
import { readProtocolConfig, type ProviderProtocolConfig } from "./protocol-config.js";

export interface KernelDoctorReport {
  readonly adapterVersion: string;
  readonly kernelVersion: string;
  readonly platform: string;
  readonly arch: string;
  readonly ready: boolean;
  readonly kernel: {
    readonly managed: boolean;
    readonly binary?: string;
    readonly executable: boolean;
    readonly checksumVerified?: boolean;
  };
  readonly isolation: IsolationHealthReport;
  readonly authentication: "not_checked";
  readonly daemon: "not_checked";
  readonly issues: readonly string[];
}

/** 只读检查本地执行文件、安装收据与四重隔离状态，不下载、不启动内核、不读取账号凭据。 */
export async function inspectOfficialKernel(
  environment: NodeJS.ProcessEnv,
  version: string
): Promise<KernelDoctorReport> {
  const home = (process.platform === "win32" ? environment.USERPROFILE : environment.HOME)?.trim() || homedir();
  const configured = environment.PASEO_AGY_ACP_OFFICIAL_BIN?.trim();
  const managed = usesManagedOfficialKernel(configured, home);
  const issues: string[] = [];

  let config: ProviderProtocolConfig = {};
  try {
    config = await readProtocolConfig(environment);
  } catch (error) {
    issues.push(error instanceof Error ? error.message : "无法读取 ACP provider 配置。");
  }

  let isolationProfile;
  try {
    isolationProfile = resolveIsolationProfile(environment, {
      appDataDir: config.appDataDir,
      disableTelemetry: config.disableTelemetry
    });
  } catch (error) {
    issues.push(error instanceof Error ? error.message : "隔离路径配置无效。");
    isolationProfile = resolveIsolationProfile(
      { ...environment, GEMINI_HOME: undefined, PASEO_AGY_ACP_APP_DATA_DIR: undefined },
      { disableTelemetry: config.disableTelemetry }
    );
  }
  const isolation = await inspectIsolationHealth(isolationProfile);
  issues.push(...isolation.issues);

  let binary = configured;
  let checksumVerified: boolean | undefined;
  if (managed) {
    try {
      const download = officialKernelDownload();
      const root = managedOfficialKernelRoot(home);
      binary = path.join(root, download.binaryName);
      checksumVerified = await verifyManagedKernelReceipt(root, download);
      if (!checksumVerified) {
        issues.push(`托管内核 ${OFFICIAL_KERNEL_VERSION} 尚未安装或校验失败，请运行 --prepare-kernel。`);
      }
    } catch (error) {
      checksumVerified = false;
      issues.push(error instanceof Error ? error.message : "无法检查托管内核。");
    }
  }

  let executable = false;
  if (binary) {
    try {
      const info = await stat(binary);
      if (!info.isFile()) throw new Error("内核路径不是文件。");
      await access(binary, process.platform === "win32" ? constants.F_OK : constants.X_OK);
      executable = true;
    } catch {
      issues.push("内核执行文件不存在或不可执行。");
    }
  } else {
    issues.push("未找到当前平台的内核执行路径。");
  }

  return {
    adapterVersion: version,
    kernelVersion: OFFICIAL_KERNEL_VERSION,
    platform: process.platform,
    arch: process.arch,
    ready: executable && checksumVerified !== false && issues.length === 0,
    kernel: {
      managed,
      ...(binary ? { binary } : {}),
      executable,
      ...(checksumVerified === undefined ? {} : { checksumVerified })
    },
    isolation,
    authentication: "not_checked",
    daemon: "not_checked",
    issues
  };
}

/** 显式安装入口与普通 ACP 启动共用同一套 SHA-256 校验与收据验证。 */
export async function prepareOfficialKernel(
  environment: NodeJS.ProcessEnv,
  version: string
): Promise<KernelDoctorReport> {
  const binary = await ensureManagedOfficialKernel(environment);
  const report = await inspectOfficialKernel(environment, version);
  if (!report.ready) throw new Error(report.issues.join("\n") || `内核未就绪：${binary}`);
  return report;
}
