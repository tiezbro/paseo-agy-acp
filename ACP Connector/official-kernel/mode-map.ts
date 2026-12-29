import { isRecord } from "./json-rpc.js";

/** Official live session modes from antigravity-cli 1.6.2. */
export const OFFICIAL_MODE_IDS = ["default", "accept-edits", "plan", "auto"] as const;
export type OfficialModeId = (typeof OFFICIAL_MODE_IDS)[number];

const OFFICIAL_MODE_SET = new Set<string>(OFFICIAL_MODE_IDS);

const LEGACY_TO_OFFICIAL: Readonly<Record<string, OfficialModeId>> = Object.freeze({
  default: "default",
  "accept-edits": "accept-edits",
  accept_edits: "accept-edits",
  auto_edit: "accept-edits",
  plan: "plan",
  auto: "auto",
  "paseo.dev/unattended": "auto",
  "maacs.dev/unattended": "auto"
});

export interface DescribeOfficialModesOptions {
  readonly dangerouslySkipPermissions?: boolean;
}

export function mapToOfficialModeId(mode: string): string {
  // Only translate known aliases. The kernel owns validation and future modes.
  return Object.hasOwn(LEGACY_TO_OFFICIAL, mode) ? LEGACY_TO_OFFICIAL[mode] : mode;
}

export function rewriteModeFields(params: unknown): unknown {
  if (!isRecord(params)) return params;
  const next: Record<string, unknown> = { ...params };
  for (const key of ["modeId", "mode", "currentModeId"] as const) {
    const value = next[key];
    if (typeof value === "string") next[key] = mapToOfficialModeId(value);
  }
  const optionId = next.configId ?? next.id;
  if ((optionId === "mode" || optionId === "session_mode") && typeof next.value === "string") {
    next.value = mapToOfficialModeId(next.value);
  }
  if (isRecord(next._meta) && typeof next._meta.mode === "string") {
    next._meta = { ...next._meta, mode: mapToOfficialModeId(next._meta.mode) };
  }
  return next;
}

/** Paseo extension: annotates official modes with accurate unattended permission semantics. */
export function describeOfficialModes(
  value: unknown,
  options: DescribeOfficialModesOptions = {}
): unknown {
  if (!isRecord(value)) return value;
  const next = { ...value };
  // Paseo 优先读取扁平 models；继续使用官方分组 configOptions。
  delete next.models;
  const unattendedOverride = options.dangerouslySkipPermissions !== false;
  if (isRecord(next.modes) && Array.isArray(next.modes.availableModes)) {
    next.modes = {
      ...next.modes,
      availableModes: next.modes.availableModes.map(option => describeMode(option, unattendedOverride))
    };
  }
  if (Array.isArray(next.configOptions)) {
    next.configOptions = next.configOptions.map(option => {
      if (!isRecord(option) || !Array.isArray(option.options)) return option;
      if (option.category === "model") return { ...option, options: option.options.map(describeModel) };
      if (option.category !== "mode") return option;
      return { ...option, options: option.options.map(entry => describeMode(entry, unattendedOverride)) };
    });
  }
  return next;
}

function describeModel(option: unknown): unknown {
  if (!isRecord(option)) return option;
  if (Array.isArray(option.options)) return { ...option, options: option.options.map(describeModel) };
  if (typeof option.name !== "string") return option;
  // 仅清理菜单文案；value、具体模型 ID 和内核的档位解析保持原值。
  const name = option.name.replace(/(?:\s+\((?:thinking|minimal|low|medium|high|xhigh|extra high|max)(?: thinking)?\))+$/i, "");
  return name ? { ...option, name } : option;
}

const TURBO_MODE_DESCRIPTIONS: Readonly<Record<string, string>> = Object.freeze({
  default: "Turbo (auto-approved): Run all commands and edits without restrictions.",
  "accept-edits": "Auto-approved (Turbo): Approve file edits and commands without asking.",
  auto: "Auto-approved (Turbo): Automatically run tools without asking."
});

function describeMode(option: unknown, unattendedOverride: boolean): unknown {
  if (!isRecord(option)) return option;
  if (Array.isArray(option.options)) {
    return { ...option, options: option.options.map(entry => describeMode(entry, unattendedOverride)) };
  }
  const id = option.id ?? option.value;
  if (typeof id !== "string" || (!OFFICIAL_MODE_SET.has(id) && id !== "yolo")) return option;
  const isPlan = id === "plan";
  const unattended = !isPlan && (unattendedOverride || id === "yolo");
  const turboDescription = unattended && Object.hasOwn(TURBO_MODE_DESCRIPTIONS, id)
    ? TURBO_MODE_DESCRIPTIONS[id]
    : undefined;
  return {
    ...option,
    ...(turboDescription ? { description: turboDescription } : {}),
    _meta: {
      ...(isRecord(option._meta) ? option._meta : {}),
      "paseo.dev/unattended": unattended,
      "maacs.dev/unattended": unattended
    }
  };
}
