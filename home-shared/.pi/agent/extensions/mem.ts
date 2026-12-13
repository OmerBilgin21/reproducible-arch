import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

// Wires mem (~/projects/persistent-memory) into pi:
//
//   - every user prompt is sent to mem's `inject` tool; the facts mem picks
//     are added to the run as a custom message ("mem: memories
//     related to this prompt"). This is the pi equivalent of Claude Code's
//     UserPromptSubmit hook.
//   - after a compaction, the session's seen facts are cleared so already
//     shown memories can come back (equivalent of the SessionStart/compact
//     hook calling clear_injected).
//
// The agent's own mem tools come from the `mem` server in mcp.json; this
// extension keeps one private `mem mcp` child for inject/clear_injected,
// because event handlers cannot call MCP tools. Both processes share
// ~/.mem/mem.db safely (WAL).

const MEM_BIN = process.env["MEM_BIN"] ?? join(homedir(), ".local/bin/mem");
const INJECT_TIMEOUT_MS = 5_000;

// --- minimal MCP stdio client -------------------------------------------------

interface RpcResponse {
  jsonrpc: string;
  id?: number;
  result?: { content?: { type: string; text?: string }[]; isError?: boolean };
  error?: { message?: string };
}

interface PendingRequest {
  resolve: (resp: RpcResponse) => void;
  reject: (err: Error) => void;
}

class MemClient {
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private buffer = "";
  private readonly ready: Promise<void>;

  constructor(private readonly child: ReturnType<typeof spawn>) {
    child.stdin?.on("error", () => {
      this.failPending(new Error("mem stdin closed"));
    });
    child.on("error", (err) => {
      this.failPending(err);
    });
    child.on("exit", () => {
      this.failPending(new Error("mem exited"));
    });
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      this.buffer += chunk;
      let nl: number;
      while ((nl = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (!line) continue;
        let msg: RpcResponse;
        try {
          msg = JSON.parse(line) as RpcResponse;
        } catch {
          continue;
        }
        if (msg.id !== undefined) {
          this.pending.get(msg.id)?.resolve(msg);
          this.pending.delete(msg.id);
        }
      }
    });
    // request(), not call(): the handshake must not wait on this.ready
    this.ready = this.request(
      "initialize",
      {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "pi-mem", version: "1.0.0" },
      },
      10_000,
    ).then(() => {
      this.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    });
    // callers see the rejection through call(); this only keeps a failed
    // handshake from becoming an unhandled rejection before the first prompt
    this.ready.catch(() => {});
  }

  private failPending(err: Error) {
    for (const { reject } of this.pending.values()) reject(err);
    this.pending.clear();
  }

  private send(msg: object) {
    this.child.stdin?.write(JSON.stringify(msg) + "\n");
  }

  private async request(method: string, params: unknown, timeoutMs: number): Promise<RpcResponse> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${String(timeoutMs)}ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (resp) => {
          clearTimeout(timer);
          resolve(resp);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  private async call(method: string, params: unknown, timeoutMs = INJECT_TIMEOUT_MS): Promise<RpcResponse> {
    return this.ready.then(() => this.request(method, params, timeoutMs));
  }

  // Returns the first text block of a tool result, or null on error/empty.
  async toolText(tool: string, args: Record<string, unknown>): Promise<string | null> {
    const resp = await this.call("tools/call", { name: tool, arguments: args });
    if (resp.error || resp.result?.isError) return null;
    const text = (resp.result?.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("\n")
      .trim();
    return text || null;
  }

  close() {
    try {
      this.child.stdin?.end();
      this.child.kill();
    } catch {
      // already gone
    }
  }
}

// --- extension -----------------------------------------------------------------

export default function (pi: ExtensionAPI) {
  let client: MemClient | null = null;
  let injecting = false;
  let warned = false;

  pi.on("session_start", (_event, ctx) => {
    if (client) return;
    const child = spawn(MEM_BIN, ["mcp"], { stdio: ["pipe", "pipe", "ignore"] });
    child.on("error", () => {
      if (!warned && ctx.hasUI) {
        warned = true;
        ctx.ui.notify(`mem: cannot start ${MEM_BIN} — injection disabled`, "warning");
      }
      client = null;
    });
    child.on("exit", () => {
      client = null;
    });
    client = new MemClient(child);
  });

  pi.on("before_agent_start", async (event, ctx) => {
    if (event.messageType !== "user" || !client || injecting) return;
    injecting = true;
    try {
      const text = await client.toolText("inject", {
        prompt: event.prompt,
        session_id: ctx.sessionManager.getSessionId(),
      });
      if (!text) return;
      return {
        message: { customType: "mem", content: text, display: true },
      };
    } catch {
      // mem hiccup: let the prompt through without injection
      return;
    } finally {
      injecting = false;
    }
  });

  pi.on("session_compact", async (_event, ctx) => {
    if (!client) return;
    try {
      await client.toolText("clear_injected", {
        session_id: ctx.sessionManager.getSessionId(),
      });
    } catch {
      // best effort
    }
  });

  pi.on("session_shutdown", () => {
    const current = client;
    client = null;
    current?.close();
  });
}
