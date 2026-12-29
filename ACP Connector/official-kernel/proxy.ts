import { performance } from "node:perf_hooks";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { TurnClaim, raceClaim, isTurnCancelled } from "../acp/session/turn-claim.js";
import { extractCwd, extractSessionId, PaseoSessionContext } from "./context.js";
import { blankTurnError, sessionUpdateShowsVisibleOutput, shouldRejectBlankTurn } from "./errors.js";
import { overlayProductIdentity } from "./identity.js";
import {
  isJsonRpcFailure,
  isJsonRpcNotification,
  isJsonRpcRequest,
  isJsonRpcSuccess,
  isRecord,
  jsonRpcError,
  type JsonRpcId,
  type JsonRpcMessage,
  type JsonRpcRequest
} from "./json-rpc.js";
import { bridgeOfficialMcpServers, McpProtocolBridge } from "./mcp-protocol-bridge.js";
import { rewriteMcpServers } from "./mcp-rewrite.js";
import { describeOfficialModes, rewriteModeFields, type DescribeOfficialModesOptions } from "./mode-map.js";
import { createNdjsonParser, encodeNdjson } from "./ndjson.js";
import { createKernelDiagnostics } from "./observability.js";
import { applyEagerMcpMeta, type ProviderProtocolConfig } from "./protocol-config.js";
import { augmentAvailableCommands, type AvailableCommand } from "./skill-commands.js";
import { resolveSkillMcpServerName, SessionSkillMcpServer } from "./skill-mcp.js";
import { terminateKernelProcess } from "./spawn.js";

const INITIALIZE_METHOD = "initialize";
const SESSION_NEW_METHOD = "session/new";
const SESSION_LOAD_METHOD = "session/load";
const SESSION_RESUME_METHOD = "session/resume";
const SESSION_FORK_METHOD = "session/fork";
const SESSION_CLOSE_METHOD = "session/close";
const SESSION_PROMPT_METHOD = "session/prompt";
const SESSION_SET_MODE_METHOD = "session/set_mode";
const SESSION_SET_CONFIG_METHOD = "session/set_config_option";
const SESSION_CANCEL_METHOD = "session/cancel";
const SESSION_UPDATE_METHOD = "session/update";

const SESSION_SETUP_METHODS = new Set([
  SESSION_NEW_METHOD,
  SESSION_LOAD_METHOD,
  SESSION_RESUME_METHOD,
  SESSION_FORK_METHOD
]);

const SESSION_PRESENTATION_METHODS = new Set([
  SESSION_NEW_METHOD,
  SESSION_LOAD_METHOD,
  SESSION_RESUME_METHOD,
  SESSION_FORK_METHOD,
  SESSION_SET_CONFIG_METHOD
]);

const PROMPT_STOP_ERRORS = new Map<string, string>([
  ["max_tokens", "The model reached its token limit before finishing."],
  ["max_turn_requests", "The agent reached the request limit for this turn."],
  ["refusal", "The official kernel ended the turn because the quota was exhausted."]
]);

interface PendingClientRequest {
  method: string;
  sessionId?: string;
  cwd?: string;
  sawVisibleOutput: boolean;
  closeToken?: string;
  resolve: (message: JsonRpcMessage) => void;
}

export interface OfficialKernelProxyOptions {
  child: ChildProcessWithoutNullStreams;
  stdin: Readable;
  stdout: Writable;
  env?: NodeJS.ProcessEnv;
  version: string;
  config?: ProviderProtocolConfig;
}

export class OfficialKernelProxy {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #stdin: Readable;
  readonly #stdout: Writable;
  readonly #version: string;
  readonly #config: ProviderProtocolConfig;
  readonly #modeOptions: DescribeOfficialModesOptions;
  readonly #pending = new Map<JsonRpcId, PendingClientRequest>();
  readonly #claims = new Map<string, TurnClaim>();
  readonly #sessionCwds = new Map<string, string>();
  readonly #env: NodeJS.ProcessEnv;
  readonly #context: PaseoSessionContext;
  readonly #skillMcp: SessionSkillMcpServer;
  readonly #diagnostics: ReturnType<typeof createKernelDiagnostics>;
  readonly #sessionSetup = new Map<JsonRpcId, { native: boolean; token?: string }>();
  readonly #skillTokens = new Map<string, string>();
  readonly #firstOutputs = new Map<JsonRpcId, () => void>();
  readonly #requestTimings = new Map<JsonRpcId, () => void>();
  readonly #mcpBridge = new McpProtocolBridge();
  readonly #inFlight = new Set<Promise<void>>();
  #sessionCreateTail: Promise<void> = Promise.resolve();
  #closed = false;
  #stopping = false;
  #drainingChild = false;
  #shutdown: ((error?: Error) => void) | undefined;
  readonly #cancelTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(options: OfficialKernelProxyOptions) {
    this.#child = options.child;
    this.#stdin = options.stdin;
    this.#stdout = options.stdout;
    this.#version = options.version;
    this.#env = options.env ?? process.env;
    this.#config = options.config ?? {};
    this.#modeOptions = {
      dangerouslySkipPermissions: this.#config.dangerouslySkipPermissions !== false
    };
    this.#context = new PaseoSessionContext(this.#env, this.#config.nativeSystemContext);
    this.#skillMcp = new SessionSkillMcpServer(this.#env);
    this.#diagnostics = createKernelDiagnostics({ env: this.#env });
  }

  start(): Promise<void> {
    this.#diagnostics.event("startup");
    const parseClient = createNdjsonParser((message) => {
      const task = this.#onClientMessage(message);
      this.#inFlight.add(task);
      void task.then(() => this.#inFlight.delete(task), () => this.#inFlight.delete(task));
    }, () => this.#writeClient({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "invalid or oversized NDJSON message" } } as unknown as JsonRpcMessage));
    const parseChild = createNdjsonParser((message) => {
      this.#onChildMessage(message);
    }, () => {
      if (!this.#stopping) this.#shutdown?.(new Error("official kernel emitted invalid or oversized NDJSON"));
    });

    this.#stdin.on("data", parseClient);
    this.#child.stdout.on("data", parseChild);
    const endInput = () => { parseClient.end(); this.#shutdown?.(); };
    const endChild = () => parseChild.end();
    this.#stdin.on("end", endInput);

    return new Promise((resolve, reject) => {
      let killTimer: ReturnType<typeof setTimeout> | undefined;
      let failure: Error | undefined;
      const streamError = (error: Error) => this.#shutdown?.(error);
      const drainChild = () => { if (!this.#stopping) this.#stdin.resume(); };
      const drainClient = () => { if (!this.#closed) this.#child.stdout.resume(); };
      this.#child.stdin.on("drain", drainChild);
      this.#stdout.on("drain", drainClient);
      this.#shutdown = (error?: Error) => {
        failure ??= error;
        if (this.#closed || this.#stopping) return;
        this.#stopping = true;
        // 关闭时持续排空内核输出；客户端背压不能阻止 child 的 close。
        this.#child.stdout.resume();
        for (const claim of this.#claims.values()) claim.abort();
        this.#child.stdin.end();
        terminateKernelProcess(this.#child, "SIGTERM");
        killTimer = setTimeout(() => {
          if (!this.#closed) terminateKernelProcess(this.#child, "SIGKILL");
        }, 2_000);
        killTimer.unref?.();
      };
      this.#stdin.on("error", streamError);
      this.#stdout.on("error", streamError);
      this.#child.stdin.on("error", streamError);
      this.#child.stdout.on("error", streamError);
      this.#child.stdout.on("end", endChild);
      const finish = (error?: Error) => {
        if (this.#closed) return;
        this.#closed = true;
        if (killTimer) clearTimeout(killTimer);
        for (const timer of this.#cancelTimers.values()) clearTimeout(timer);
        this.#cancelTimers.clear();
        this.#child.stdin.off("drain", drainChild);
        this.#stdout.off("drain", drainClient);
        this.#stdin.off("error", streamError);
        this.#stdout.off("error", streamError);
        this.#child.stdin.off("error", streamError);
        this.#child.stdout.off("error", streamError);
        this.#child.stdout.off("end", endChild);
        this.#shutdown = undefined;
        this.#child.off("error", onError);
        this.#child.off("close", onClose);
        this.#child.off("exit", onExit);
        this.#stdin.off("data", parseClient);
        this.#stdin.off("end", endInput);
        this.#child.stdout.off("data", parseChild);
        for (const claim of this.#claims.values()) claim.abort();
        for (const [id, pending] of this.#pending) {
          pending.resolve(jsonRpcError(id, "official kernel connection closed"));
        }
        this.#pending.clear();
        void (async () => {
          try {
            await Promise.allSettled([this.#mcpBridge.close(), this.#skillMcp.close()]);
            await Promise.allSettled(this.#inFlight);
          } finally {
            this.#claims.clear();
            this.#sessionCwds.clear();
            this.#sessionSetup.clear();
            this.#skillTokens.clear();
            this.#requestTimings.clear();
            this.#firstOutputs.clear();
          }
          if (error) throw error;
        })().then(resolve, reject);
      };
      const onClose = () => finish(failure);
      const onExit = () => {
        // exit 后仍交付尾部响应，但不再让下游背压阻止 stdio 排空及 close。
        this.#drainingChild = true;
        this.#child.stdout.resume();
      };
      const onError = (error: Error) => {
        if (this.#child.pid !== undefined && typeof this.#child.kill === "function") this.#shutdown?.(error);
        else finish(error);
      };
      this.#child.once("error", onError);
      // close 在 stdio 排空后触发，避免 exit 时丢失最后一条内核响应。
      this.#child.once("close", onClose);
      this.#child.once("exit", onExit);
    });
  }

  close(): void { this.#shutdown?.(); }

  #writeClient(message: JsonRpcMessage): void {
    if (this.#closed || this.#stopping) return;
    if (!this.#stdout.write(encodeNdjson(message)) && !this.#drainingChild) this.#child.stdout.pause();
  }

  #writeChild(message: JsonRpcMessage): void {
    if (this.#closed || this.#stopping) throw new Error("official kernel connection closed");
    if (!this.#child.stdin.write(encodeNdjson(message), (error) => {
      if (error) this.#shutdown?.(error);
    })) this.#stdin.pause();
  }

  async #onClientMessage(message: JsonRpcMessage): Promise<void> {
    try {
      if (isJsonRpcNotification(message)) {
        this.#onClientNotification(message);
        return;
      }
      if (!isJsonRpcRequest(message)) {
        this.#writeChild(message);
        return;
      }
      await this.#onClientRequest(message);
    } catch (error) {
      if (isJsonRpcRequest(message)) {
        const setup = this.#sessionSetup.get(message.id);
        if (setup?.token) this.#skillMcp.release(setup.token);
        this.#sessionSetup.delete(message.id);
        this.#writeClient(
          jsonRpcError(message.id, error instanceof Error ? error.message : "official kernel proxy failed")
        );
      }
    }
  }

  #onClientNotification(message: JsonRpcMessage & { method: string }): void {
    if (message.method === SESSION_CANCEL_METHOD) {
      const sessionId = extractSessionId("params" in message ? message.params : undefined);
      if (sessionId) {
        this.#claims.get(sessionId)?.abort();
        const dispatched = Array.from(this.#pending.values()).some(
          pending => pending.method === SESSION_PROMPT_METHOD && pending.sessionId === sessionId
        );
        if (dispatched && !this.#cancelTimers.has(sessionId)) {
          const configured = Number(this.#env.AGY_ACP_CANCEL_TIMEOUT_MS);
          const timeout = Number.isSafeInteger(configured) && configured > 0 ? configured : 30_000;
          const timer = setTimeout(
            () => this.#shutdown?.(new Error("official kernel did not acknowledge cancellation")),
            timeout
          );
          timer.unref?.();
          this.#cancelTimers.set(sessionId, timer);
        }
      }
    }
    this.#writeChild(message);
  }

  async #onClientRequest(request: JsonRpcRequest): Promise<void> {
    let params = request.params;
    if (request.method === SESSION_CLOSE_METHOD && !extractSessionId(params)?.trim()) {
      this.#writeClient(jsonRpcError(request.id, "session/close requires sessionId", -32602));
      return;
    }
    if (request.method === INITIALIZE_METHOD) {
      this.#requestTimings.set(request.id, this.#diagnostics.start("initialize", { requestId: request.id }));
    }
    if (SESSION_SETUP_METHODS.has(request.method)) {
      const sourceSessionId = extractSessionId(params);
      const cwd = extractCwd(params, this.#env) ??
        (request.method === SESSION_FORK_METHOD && sourceSessionId ? this.#sessionCwds.get(sourceSessionId) : undefined);
      if (cwd && isRecord(params)) params = { ...params, cwd };
      else if (cwd && params === undefined) params = { cwd };
      this.#requestTimings.set(request.id, this.#diagnostics.start("session_setup", { requestId: request.id }));
      const prepared = await this.#context.prepareSession(params);
      params = prepared.params;
      const setup: { native: boolean; token?: string } = { native: prepared.native };
      this.#sessionSetup.set(request.id, setup);
      const eagerServers: string[] = [...(this.#config.eagerMcpServers ?? [])];
      if (isRecord(params)) {
        const servers = Array.isArray(params.mcpServers) ? params.mcpServers : [];
        const names = new Set(servers.flatMap(server => isRecord(server) && typeof server.name === "string" ? [server.name] : []));
        const baseName = resolveSkillMcpServerName(this.#env);
        let name: string = baseName;
        for (let suffix = 2; names.has(name); suffix++) name = `${baseName}_${suffix}`;
        const skills = await this.#skillMcp.register(cwd);
        setup.token = skills.token;
        eagerServers.unshift(name);
        params = { ...params, mcpServers: [...servers, { ...skills.server, name }] };
        params = applyEagerMcpMeta(params, eagerServers, this.#config.forceAllToolsEager === true);
      }
      if (this.#closed || this.#stopping) return;
    }
    if (request.method === SESSION_NEW_METHOD || request.method === SESSION_FORK_METHOD) {
      params = await bridgeOfficialMcpServers(rewriteMcpServers(rewriteModeFields(params)), this.#mcpBridge);
      await this.#forwardSessionCreation(request, params);
      return;
    } else if (
      request.method === SESSION_LOAD_METHOD ||
      request.method === SESSION_RESUME_METHOD
    ) {
      params = await bridgeOfficialMcpServers(rewriteMcpServers(rewriteModeFields(params)), this.#mcpBridge);
      const sessionId = extractSessionId(params);
      const cwd = extractCwd(params, this.#env);
      if (sessionId && cwd) {
        this.#sessionCwds.set(sessionId, cwd);
      }
    } else if (request.method === SESSION_SET_MODE_METHOD || request.method === SESSION_SET_CONFIG_METHOD) {
      params = rewriteModeFields(params);
    } else if (request.method === SESSION_PROMPT_METHOD) {
      await this.#handlePrompt(request, params);
      return;
    }

    this.#track(request.id, request.method, params);
    this.#writeChild({ ...request, jsonrpc: "2.0", params });
  }

  // Early session updates have no request id, so keep only one unbound cwd creation in flight.
  async #forwardSessionCreation(request: JsonRpcRequest, params: unknown): Promise<void> {
    const previous = this.#sessionCreateTail;
    let release!: () => void;
    this.#sessionCreateTail = new Promise<void>((resolve) => {
      release = resolve;
    });

    await previous;
    try {
      const response = this.#track(request.id, request.method, params);
      this.#writeChild({ ...request, jsonrpc: "2.0", params });
      await response;
    } finally {
      release();
    }
  }

  async #handlePrompt(request: JsonRpcRequest, params: unknown): Promise<void> {
    if (this.#closed) return;
    const sessionId = extractSessionId(params);
    if (sessionId && this.#claims.has(sessionId)) throw new Error("session already has an active prompt");
    const claim = new TurnClaim();
    if (sessionId) this.#claims.set(sessionId, claim);
    let responseDelivered = false;
    const turnStartedAt = performance.now();
    let terminalStage: "turn_end" | "turn_fail" | "turn_cancel" = "turn_end";
    const firstOutputDone = this.#diagnostics.start("first_kernel_output", { requestId: request.id, sessionId });
    this.#firstOutputs.set(request.id, firstOutputDone);
    try {
      const contextDone = this.#diagnostics.start("daemon_context", { requestId: request.id, sessionId });
      try { params = rewriteModeFields(await raceClaim(this.#context.injectPrompt(params), claim)); }
      finally { contextDone(); }
      if (claim.aborted) {
        this.#releasePromptClaim(sessionId, claim);
        this.#writeClient({ jsonrpc: "2.0", id: request.id, result: { stopReason: "cancelled" } });
        return;
      }
      if (this.#closed) return;
      const response = this.#track(request.id, request.method, params);
      claim.throwIfAborted();
      this.#writeChild({ ...request, jsonrpc: "2.0", params });
      const result = await response;
      responseDelivered = true;
      if (isJsonRpcFailure(result)) terminalStage = "turn_fail";
      else if (isJsonRpcSuccess(result) && isRecord(result.result) && result.result.stopReason === "cancelled") {
        terminalStage = "turn_cancel";
      }
    } catch (error) {
      terminalStage = isTurnCancelled(error) ? "turn_cancel" : "turn_fail";
      if (!responseDelivered && isTurnCancelled(error)) {
        this.#releasePromptClaim(sessionId, claim);
        this.#writeClient({ jsonrpc: "2.0", id: request.id, result: { stopReason: "cancelled" } });
      } else if (!responseDelivered) throw error;
    } finally {
      if (terminalStage === "turn_end" && claim.aborted) terminalStage = "turn_cancel";
      this.#releasePromptClaim(sessionId, claim);
      if (this.#firstOutputs.get(request.id) === firstOutputDone) this.#firstOutputs.delete(request.id);
      this.#diagnostics.event(terminalStage, {
        requestId: request.id,
        sessionId,
        durationMs: performance.now() - turnStartedAt
      });
    }
  }

  #releasePromptClaim(sessionId: string | undefined, claim: TurnClaim): void {
    // 本地终态回包前同步释放；旧 finally 不能触碰同步续轮的新 claim。
    if (!sessionId || this.#claims.get(sessionId) !== claim) return;
    const timer = this.#cancelTimers.get(sessionId);
    if (timer) clearTimeout(timer);
    this.#cancelTimers.delete(sessionId);
    this.#claims.delete(sessionId);
  }

  #track(id: JsonRpcId, method: string, params: unknown): Promise<JsonRpcMessage> {
    if (this.#closed) return Promise.resolve(jsonRpcError(id, "official kernel connection closed"));
    const sessionId = extractSessionId(params);
    return new Promise((resolve) => {
      this.#pending.set(id, {
        method,
        sessionId,
        closeToken: method === SESSION_CLOSE_METHOD && sessionId ? this.#skillTokens.get(sessionId) : undefined,
        cwd: extractCwd(params, this.#env),
        sawVisibleOutput: false,
        resolve
      });
    });
  }

  #onChildMessage(message: JsonRpcMessage): void {
    if (isJsonRpcNotification(message) && message.method === SESSION_UPDATE_METHOD) {
      const sessionId = extractSessionId(message.params);
      if (sessionUpdateShowsVisibleOutput(message.params)) {
        for (const [id, pending] of this.#pending) {
          if (
            pending.method === SESSION_PROMPT_METHOD &&
            (pending.sessionId === undefined || pending.sessionId === sessionId)
          ) {
            pending.sawVisibleOutput = true;
            this.#firstOutputs.get(id)?.();
            this.#firstOutputs.delete(id);
          }
        }
      }

      const params = message.params as
        | {
            sessionId?: string;
            update?: {
              sessionUpdate?: string;
              availableCommands?: AvailableCommand[];
            };
          }
        | undefined;

      if (params?.update?.sessionUpdate === "available_commands_update") {
        let cwd = sessionId ? this.#sessionCwds.get(sessionId) : undefined;
        if (!cwd) {
          const pendingCreations = Array.from(this.#pending.values()).filter(
            (pending): pending is PendingClientRequest & { cwd: string } =>
              (pending.method === SESSION_NEW_METHOD || pending.method === SESSION_FORK_METHOD) &&
              pending.cwd !== undefined
          );
          if (pendingCreations.length === 1) {
            cwd = pendingCreations[0].cwd;
            if (sessionId) {
              this.#sessionCwds.set(sessionId, cwd);
            }
          }
        }
        const augmented = augmentAvailableCommands(params.update.availableCommands, cwd, this.#env);
        message = {
          ...message,
          params: {
            ...params,
            update: {
              ...params.update,
              availableCommands: augmented
            }
          }
        };
      }

      if (
        isRecord(message.params) &&
        isRecord(message.params.update) &&
        message.params.update.sessionUpdate === "config_option_update"
      ) {
        const update = describeOfficialModes(message.params.update, this.#modeOptions);
        message = { ...message, params: { ...message.params, update } };
      }

      // Pass through session/update without folding so 1.5.28 messageId, usage_update, autoReview, and multimodal blocks stay intact.
      this.#writeClient(message);
      return;
    }

    if (isJsonRpcSuccess(message) || isJsonRpcFailure(message)) {
      const pending = this.#pending.get(message.id);
      if (pending === undefined) {
        this.#writeClient(message);
        return;
      }
      this.#pending.delete(message.id);
      // Capture cancellation before releasing the claim for the next turn.
      const promptWasCancelled =
        pending.method === SESSION_PROMPT_METHOD &&
        pending.sessionId !== undefined &&
        this.#claims.get(pending.sessionId)?.aborted === true;
      if (pending.method === SESSION_PROMPT_METHOD && pending.sessionId) {
        // 回包前同步释放：客户端可在收到终态的同一调用栈开始下一轮。
        const timer = this.#cancelTimers.get(pending.sessionId);
        if (timer) clearTimeout(timer);
        this.#cancelTimers.delete(pending.sessionId);
        this.#claims.delete(pending.sessionId);
      }
      this.#requestTimings.get(message.id)?.();
      this.#requestTimings.delete(message.id);
      const setup = this.#sessionSetup.get(message.id);
      this.#sessionSetup.delete(message.id);
      if (setup?.token && isJsonRpcFailure(message)) this.#skillMcp.release(setup.token);
      let outbound: JsonRpcMessage = message;
      if (pending.method === INITIALIZE_METHOD && isJsonRpcSuccess(message)) {
        this.#context.observeInitialize(message.result);
        outbound = { ...message, result: overlayProductIdentity(message.result, this.#version) };
      } else if (SESSION_SETUP_METHODS.has(pending.method) && isJsonRpcSuccess(message)) {
        const sessionId = extractSessionId(message.result) ?? pending.sessionId;
        if (sessionId && pending.cwd) {
          this.#sessionCwds.set(sessionId, pending.cwd);
        }
        if (sessionId) {
          if (setup) this.#context.bindSession(sessionId, setup.native);
          const previousToken = this.#skillTokens.get(sessionId);
          if (previousToken) this.#skillMcp.release(previousToken);
          if (setup?.token) this.#skillTokens.set(sessionId, setup.token);
          else this.#skillTokens.delete(sessionId);
        } else if (setup?.token) {
          this.#skillMcp.release(setup.token);
        }
      } else if (
        pending.method === SESSION_CLOSE_METHOD &&
        isJsonRpcSuccess(message) &&
        pending.sessionId &&
        this.#skillTokens.get(pending.sessionId) === pending.closeToken
      ) {
        // 只在内核确认关闭后撤销该会话的能力，不能影响同进程的其他会话。
        const sessionId = pending.sessionId;
        const token = this.#skillTokens.get(sessionId);
        if (token) this.#skillMcp.release(token);
        this.#skillTokens.delete(sessionId);
        this.#sessionCwds.delete(sessionId);
        this.#context.forgetSession(sessionId);
      } else if (pending.method === SESSION_PROMPT_METHOD) {
        const succeeded = isJsonRpcSuccess(message);
        const result = isJsonRpcSuccess(message) ? message.result : undefined;
        const stopReason = isRecord(result) ? result.stopReason : undefined;
        const stopError = typeof stopReason === "string" ? PROMPT_STOP_ERRORS.get(stopReason) : undefined;
        if (promptWasCancelled && succeeded && stopReason === "end_turn") {
          outbound = { ...message, result: { ...(isRecord(result) ? result : {}), stopReason: "cancelled" } };
        } else if (succeeded && stopError !== undefined) {
          outbound = jsonRpcError(message.id, stopError, -32000, { stopReason });
        } else if (succeeded && shouldRejectBlankTurn(result, pending.sawVisibleOutput)) {
          outbound = blankTurnError(message.id);
        }
      }
      if (isJsonRpcSuccess(outbound) && SESSION_PRESENTATION_METHODS.has(pending.method)) {
        outbound = {
          ...outbound,
          result: describeOfficialModes(outbound.result, this.#modeOptions)
        };
      }
      this.#writeClient(outbound);
      pending.resolve(outbound);
      return;
    }

    this.#writeClient(message);
  }
}
