import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import type { JsonRpcMessage } from "../ACP Connector/official-kernel/json-rpc.js";
import { createNdjsonParser, encodeNdjson } from "../ACP Connector/official-kernel/ndjson.js";
import { OfficialKernelProxy } from "../ACP Connector/official-kernel/proxy.js";

describe("1.5.28+ 原生 messageId 与流式更新透传", () => {
  it("原样透传原生 step-keyed messageId、usage_update 与未折叠正文，支持按轮 session/fork", async () => {
    const child = Object.assign(new EventEmitter(), {
      pid: process.pid,
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough()
    });
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const toClient: JsonRpcMessage[] = [];
    stdout.on("data", createNdjsonParser(message => toClient.push(message)));
    const running = new OfficialKernelProxy({
      child: child as unknown as ChildProcessWithoutNullStreams,
      stdin,
      stdout,
      env: {},
      version: "3.0.0"
    }).start();

    const outboundUpdates: JsonRpcMessage[] = [
      {
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "s-1",
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: "step-101",
            content: { type: "text", text: "Intro.\n<SYSTEM_MESSAGE>\n[Message] ok\n</SYSTEM_MESSAGE>\n### Result" }
          }
        }
      },
      {
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "s-1",
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "tool-1",
            status: "completed"
          }
        }
      },
      {
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "s-1",
          update: {
            sessionUpdate: "agent_message_chunk",
            messageId: "step-102",
            content: { type: "text", text: "Follow-up." }
          }
        }
      },
      {
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "s-1",
          update: {
            sessionUpdate: "usage_update",
            size: 1000000,
            used: 4200
          }
        }
      }
    ];

    try {
      for (const message of outboundUpdates) {
        child.stdout.write(encodeNdjson(message));
      }
      expect(toClient).toEqual(outboundUpdates);
    } finally {
      child.emit("close", 0);
      await running;
    }
  });
});
