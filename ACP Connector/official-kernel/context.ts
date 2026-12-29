import { isRecord } from "./json-rpc.js";
import {
  readPaseoDaemonAppendSystemPrompt,
  resolveHostAgentCwd,
  wrapPaseoDaemonContextBlock
} from "../acp/session/paseo-context.js";

function prependTextBlock(prompt: unknown, text: string): unknown {
  const block = { type: "text", text };
  if (Array.isArray(prompt)) return [block, ...prompt];
  if (typeof prompt === "string") return `${text}\n\n${prompt}`;
  return [block];
}

export async function injectPaseoContext(
  params: unknown,
  environment: NodeJS.ProcessEnv = process.env
): Promise<unknown> {
  if (!isRecord(params)) return params;
  const append = await readPaseoDaemonAppendSystemPrompt(environment);
  if (!append) return params;
  return {
    ...params,
    prompt: prependTextBlock(params.prompt, wrapPaseoDaemonContextBlock(append))
  };
}

export function extractSessionId(params: unknown): string | undefined {
  if (!isRecord(params)) return undefined;
  return typeof params.sessionId === "string"
    ? params.sessionId
    : typeof params.session_id === "string"
      ? params.session_id
      : undefined;
}

export function extractCwd(
  params: unknown,
  environment: NodeJS.ProcessEnv = process.env
): string | undefined {
  const cwd = isRecord(params) && typeof params.cwd === "string" ? params.cwd.trim() : "";
  return cwd || resolveHostAgentCwd(environment);
}

/**
 * 1.6.2 默认优先使用原生 `_meta.antigravity.systemPrompt.append`，避免污染用户提示或打断斜杠命令；
 * 可通过 `PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT=0` 或 `paseo-agy-acp.json` 的 `nativeSystemContext: false` 退回逐轮注入。
 */
export class PaseoSessionContext {
  #nativeSupported = false;
  readonly #nativeSessions = new Set<string>();

  constructor(
    private readonly environment: NodeJS.ProcessEnv = process.env,
    private readonly nativeOverride?: boolean
  ) {}

  observeInitialize(result: unknown): void {
    const capabilities = isRecord(result) && isRecord(result.agentCapabilities) ? result.agentCapabilities : {};
    const meta = isRecord(capabilities._meta) ? capabilities._meta : {};
    const agy = isRecord(meta.antigravity) ? meta.antigravity : {};
    this.#nativeSupported = isRecord(agy.systemPrompt) && agy.systemPrompt.append === true;
  }

  #shouldUseNative(): boolean {
    if (!this.#nativeSupported) return false;
    const rawEnv = this.environment.PASEO_AGY_ACP_NATIVE_SYSTEM_CONTEXT?.trim();
    if (rawEnv === "0") return false;
    if (rawEnv === "1") return true;
    if (this.nativeOverride !== undefined) return this.nativeOverride;
    return true;
  }

  async prepareSession(params: unknown): Promise<{ params: unknown; native: boolean }> {
    const native = this.#shouldUseNative();
    if (!native || !isRecord(params)) return { params, native: false };
    const append = await readPaseoDaemonAppendSystemPrompt(this.environment);
    if (!append) return { params, native: true };
    const meta = isRecord(params._meta) ? params._meta : {};
    const agy = isRecord(meta.antigravity) ? meta.antigravity : {};
    const systemPrompt = isRecord(agy.systemPrompt) ? agy.systemPrompt : {};
    const prior = typeof systemPrompt.append === "string" ? systemPrompt.append : "";
    return {
      native: true,
      params: {
        ...params,
        _meta: {
          ...meta,
          antigravity: {
            ...agy,
            systemPrompt: {
              ...systemPrompt,
              append: [prior, append].filter(Boolean).join("\n\n")
            }
          }
        }
      }
    };
  }

  bindSession(sessionId: string, native: boolean): void {
    if (native) this.#nativeSessions.add(sessionId);
    else this.#nativeSessions.delete(sessionId);
  }

  forgetSession(sessionId: string): void { this.#nativeSessions.delete(sessionId); }

  async injectPrompt(params: unknown): Promise<unknown> {
    const sessionId = extractSessionId(params);
    if (sessionId && this.#nativeSessions.has(sessionId)) return params;
    return injectPaseoContext(params, this.environment);
  }
}
