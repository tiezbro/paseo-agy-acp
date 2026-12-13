// Public package entrypoint for the ACP Connector module.

export {
  PRODUCT_AGENT_NAME,
  PRODUCT_AGENT_TITLE,
  overlayProductIdentity
} from "./official-kernel/identity.js";
export {
  OFFICIAL_KERNEL_VERSION,
  ensureManagedOfficialKernel,
  managedOfficialBinaryPath,
  managedOfficialKernelRoot
} from "./official-kernel/ensure-managed-kernel.js";
export {
  resolveIsolationProfile,
  prepareIsolatedDirectory,
  isolatedKernelEnvironment,
  inspectIsolationHealth
} from "./official-kernel/isolation.js";
export { resolveAcpKernel } from "./official-kernel/kernel.js";
export { runOfficialLogin } from "./official-kernel/login.js";
export {
  DEFAULT_PROVIDER_CONFIG,
  ensureDefaultProviderConfig,
  readProtocolConfig,
  resolveConfigFilePath
} from "./official-kernel/protocol-config.js";
export { runOfficialKernel } from "./official-kernel/run.js";
