import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { spawn } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// Wires mem (~/projects/persistent-memory) into pi:
//
//   - every user prompt is sent to mem's `inject` tool; the facts mem picks
//     are added to the run as a hidden custom message ("mem: memories
//     related to this prompt"). This is the pi equivalent of Claude Code's
//     UserPromptSubmit hook.
//   - after a compaction, the session's seen facts are cleared so already
//     shown memories can come back (equivalent of the SessionStart/compact
//     hook calling clear_injected).
//   - when a session really ends (quit / new / resume), a background
//     `pi --print` run reads the transcript tail and saves the reusable
//     learnings the session missed (the SessionEnd safety net).
//
// The agent's own mem tools come from the `mem` server in mcp.json; this
// extension keeps one private `mem mcp` child for inject/clear_injected,
// because event handlers cannot call MCP tools. Both processes share
// ~/.mem/mem.db safely (WAL).
//
// MEM_ANALYZER=1 turns the whole extension off — the safety-net run below
// must not inject, spawn a child, or analyze itself.

const MEM_BIN = process.env.MEM_BIN ?? join(homedir(), ".local/bin/mem");
const INJECT_TIMEOUT_MS = 5_000;
const TRANSCRIPT_TAIL_BYTES = 30_000;
const MIN_TRANSCRIPT_CHARS = 1_000;
const ANALYZER_LOG = join(homedir(), ".mem", "learnings.log");
// mem's mcp.json exposure defaults to codemode (tools reached from codemode
// scripts), so the allowlist names codemode plus the five mem tools: they are
// declared directly when possible and always reachable from a script.
const ANALYZER_TOOLS =
  "codemode,mcp__mem__search,mcp__mem__get_topic,mcp__mem__create_topic,mcp__mem__create_memory,mcp__mem__update_memory";

const ANALYZER_INSTRUCTIONS = [
  "The text below is the tail of a coding session that just ended.",
  "Save the reusable learnings it missed as mem facts: root causes, conventions, quirks, gotchas, user corrections, and decisions.",
  "Each fact must be self-contained (understandable with no context), one point, under 539 bytes, in the topic for its project, service or subject; create a topic when none fits.",
  "Search mem first and update an existing fact instead of adding a near-duplicate. On a \"did you mean\" rejection, use the suggestion, or resend with force only when the fact really is different.",
  "Do not save facts the session already stored, or generic knowledge. If nothing was missed, write nothing.",
].join(" ");

// --- minimal MCP stdio client -------------------------------------------------

interface RpcResponse {
  jsonrpc: string;
  id: number;
  result?: { content?: { type: string; text?: string }[]; isError?: boolean };
  error?: { message?: string };
}

class MemClient {
  private nextId = 1;
  private readonly pending = new Map<number, (resp: RpcResponse) => void>();
  private buffer = "";
  private ready: Promise<void>;

  constructor(private readonly child: ReturnType<typeof spawn>) {
    child.stdout?.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString();
      let nl: number;
      while ((nl = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (!line) continue;
        let msg: RpcResponse;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          this.pending.get(msg.id)!(msg);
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
      this.child.stdin?.write(
        JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n",
      );
    });
  }

  private send(msg: object) {
    this.child.stdin?.write(JSON.stringify(msg) + "\n");
  }

  private request(method: string, params: unknown, timeoutMs: number): Promise<RpcResponse> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, (resp) => {
        clearTimeout(timer);
        resolve(resp);
      });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  private call(method: string, params: unknown, timeoutMs = INJECT_TIMEOUT_MS): Promise<RpcResponse> {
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

// --- transcript for the session-end analyzer ----------------------------------

function transcriptFrom(ctx: ExtensionContext): string {
  const parts: string[] = [];
  let userMessages = 0;
  for (const entry of ctx.sessionManager.getEntries()) {
    if (entry.type !== "message") continue;
    const msg = entry.message;
    if (msg.role !== "user" && msg.role !== "assistant") continue;
    const content = (msg as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    const text = content
      .filter((c): c is { type: "text"; text: string } => (c as { type?: string }).type === "text")
      .map((c) => c.text)
      .join("\n")
      .trim();
    if (!text) continue;
    if (msg.role === "user") userMessages++;
    parts.push(`## ${msg.role}\n${text}`);
  }
  if (userMessages < 2) return "";
  const full = parts.join("\n\n");
  if (full.length < MIN_TRANSCRIPT_CHARS) return "";
  return full.slice(-TRANSCRIPT_TAIL_BYTES);
}

function spawnAnalyzer(transcript: string) {
  mkdirSync(dirname(ANALYZER_LOG), { recursive: true });
  const logFd = openSync(ANALYZER_LOG, "a");
  const child = spawn("pi", ["--tools", ANALYZER_TOOLS, "--print", ANALYZER_INSTRUCTIONS], {
    detached: true,
    stdio: ["pipe", logFd, logFd],
    env: { ...process.env, MEM_ANALYZER: "1" },
  });
  child.on("error", () => {
    // pi not on PATH or spawn failed; the log stays empty
  });
  child.stdin?.on("error", () => {});
  child.stdin?.end(transcript);
  child.unref();
}

// --- extension -----------------------------------------------------------------

export default function (pi: ExtensionAPI) {
  if (process.env.MEM_ANALYZER) return; // safety-net run: stay completely inert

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
        message: { customType: "mem", content: text, display: false },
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

  pi.on("session_shutdown", async (event, ctx) => {
    const current = client;
    client = null;
    current?.close();
    if (event.reason !== "quit" && event.reason !== "new" && event.reason !== "resume") return;
    const transcript = transcriptFrom(ctx);
    if (transcript) spawnAnalyzer(transcript);
  });
}