import { createBashToolDefinition, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Sandbox } from "./sandbox";

// Thin client of allow-chained-allowlist (rules: ~/.config/agent-permissions/config.json). Every tool call, sandboxed
// or not, and every network host the sandbox meets is sent to the engine; this file only acts on its verdict, runs
// bash in the sandbox profile the engine generates, and shows prompts. Without a running sandbox, bash does not run.

type Mode = "default" | "plan" | "build";
type Kind = "bash" | "read" | "write" | "tool" | "network";
interface CoreInput {
  kind: Kind;
  command?: string;
  path?: string;
  name?: string;
  host?: string;
  port?: number | undefined;
  sandboxed?: boolean;
  planFile?: string;
}
interface CoreDecision {
  verdict: "allow" | "ask" | "deny";
  reason: string;
}

const MODES: Mode[] = ["default", "plan", "build"];
const LABELS: Record<Mode, string> = { default: "Default", plan: "Plan", build: "Build" };
const CORE_MODES: Record<Mode, string> = { default: "default", plan: "plan", build: "edit" };
const CORE = join(homedir(), ".local", "bin", "allow-chained-allowlist");
const PLANS_DIR = join(homedir(), ".pi", "agent", "plans");
const MODE_ENTRY = "permission-mode";
const MODE_ENV = "PI_PERMISSION_MODE";

const HOST_BASH = "host_bash";
const READ_TOOLS = new Set(["read", "grep", "find", "ls"]);
const WRITE_TOOLS = new Set(["edit", "write"]);
const CHOICES = ["Allow once", "Allow for session", "Deny", "Deny with message"];
const NETWORK_CHOICES = ["Allow once", "Allow for session", "Deny"];

const planPrompt = (planFile: string) => `

# Plan mode

You are in plan mode. Investigate with read-only tools, then write the implementation plan to exactly this file: ${planFile}. No other file can be written and bash cannot change anything. After the plan file is written, stop and wait: the user approves it or sends feedback.`;

const isMode = (value: unknown): value is Mode => typeof value === "string" && (MODES as string[]).includes(value);

function coreInput(toolName: string, input: Record<string, unknown>): CoreInput {
  const text = (value: unknown) => (typeof value === "string" ? value : "");

  if (toolName === "bash") return { kind: "bash", command: text(input["command"]), sandboxed: true };
  if (toolName === HOST_BASH) return { kind: "bash", command: text(input["command"]), sandboxed: false };
  if (READ_TOOLS.has(toolName)) return { kind: "read", path: text(input["path"]) };
  if (WRITE_TOOLS.has(toolName)) return { kind: "write", path: text(input["path"]) };
  return { kind: "tool", name: toolName };
}

function askCore(input: CoreInput, cwd: string, mode: Mode): Promise<CoreDecision | undefined> {
  return new Promise((done) => {
    const child = spawn(CORE, ["--cwd", cwd, "--mode", CORE_MODES[mode]], { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";

    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.on("error", () => {
      done(undefined);
    });
    child.on("close", () => {
      try {
        done(out.trim() === "" ? undefined : (JSON.parse(out) as CoreDecision));
      } catch {
        done(undefined);
      }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

function subject(input: CoreInput): string {
  const raw = input.command ?? input.path ?? input.name ?? "";
  const line = raw.replace(/\s+/g, " ").trim();
  return line.length > 100 ? `${line.slice(0, 99)}…` : line;
}

export default function (pi: ExtensionAPI) {
  let mode: Mode = "default";
  let grants = new Set<string>();
  let hostGrants = new Set<string>();
  let pendingHosts = new Map<string, Promise<boolean>>();
  let planFile = join(PLANS_DIR, "plan.md");
  let planWritten = false;
  let current: ExtensionContext | undefined;
  const sandbox = new Sandbox(CORE);

  pi.registerFlag("perm", { description: "Start in this permission mode (default, plan, build)", type: "string" });

  const showMode = (ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    ctx.ui.setStatus("perm", `${LABELS[mode]} (alt+m)`);
    ctx.ui.setStatus("sandbox", sandbox.active ? "sandbox on" : "sandbox OFF");
  };

  const promptHost = async (host: string, port: number | undefined): Promise<boolean> => {
    const ctx = current;
    if (!ctx?.hasUI) return false;
    const target = port === undefined ? host : `${host}:${String(port)}`;
    const choice = await ctx.ui.select(`Sandbox network access: ${target}`, NETWORK_CHOICES);
    if (choice === "Allow for session") hostGrants.add(host);
    return choice === "Allow once" || choice === "Allow for session";
  };

  const network = async (host: string, port: number | undefined): Promise<boolean> => {
    if (hostGrants.has(host)) return true;
    const decision = await askCore({ kind: "network", host, port }, current?.cwd ?? process.cwd(), mode);
    if (decision?.verdict === "allow") return true;
    if (decision?.verdict === "deny") return false;

    const waiting = pendingHosts.get(host);
    if (waiting) return waiting;
    const asked = promptHost(host, port).finally(() => pendingHosts.delete(host));
    pendingHosts.set(host, asked);
    return asked;
  };

  const sandboxDown = () =>
    `The sandbox is not running, so bash cannot run (${sandbox.error ?? "not started"}). ` +
    "Tell the user; do not work around it with host_bash unless they say so.";

  const bash = createBashToolDefinition(process.cwd());
  pi.registerTool({
    ...bash,
    promptGuidelines: [
      ...(bash.promptGuidelines ?? []),
      "bash runs in a sandbox: project directories are writable only in build mode, the rest of the home " +
        "directory is not readable, network only to approved hosts, .git is read-only (the user does all git " +
        "mutations, except `atomic-commit commit` from the atomic-commit skill, which runs via host_bash). A <sandbox_violations> block in the output says what was blocked; do not retry blocked " +
        "actions in another form.",
    ],
    execute: (id, params, signal, onUpdate, ctx) => {
      current = ctx;
      if (!sandbox.active) throw new Error(sandboxDown());
      const operations = sandbox.operations(CORE_MODES[mode]);
      return createBashToolDefinition(ctx.cwd, { operations }).execute(id, params, signal, onUpdate, ctx);
    },
  });

  const hostBash = createBashToolDefinition(process.cwd());
  pi.registerTool({
    ...hostBash,
    name: HOST_BASH,
    label: "host bash",
    description:
      "Run a bash command OUTSIDE the sandbox, directly on the host. Every call is checked by the permission " +
      "engine and usually needs user approval. Use only when sandboxed bash cannot do the job (for example it " +
      "needs a file or network host the sandbox blocks). Never use it for git mutations, except " +
      "`atomic-commit commit` when running the atomic-commit skill.",
    promptSnippet: "Run a bash command on the host outside the sandbox (needs approval; last resort)",
    promptGuidelines: ["Prefer bash. Use host_bash only after bash was blocked by the sandbox and the task needs it."],
    execute: (id, params, signal, onUpdate, ctx) =>
      createBashToolDefinition(ctx.cwd).execute(id, params, signal, onUpdate, ctx),
  });

  const setMode = (next: Mode, ctx: ExtensionContext) => {
    mode = next;
    process.env[MODE_ENV] = next;
    pi.appendEntry(MODE_ENTRY, { mode: next });
    showMode(ctx);
  };

  pi.on("session_start", async (_event, ctx) => {
    current = ctx;
    grants = new Set();
    hostGrants = new Set();
    pendingHosts = new Map();
    planWritten = false;
    mkdirSync(PLANS_DIR, { recursive: true });
    planFile = join(PLANS_DIR, `${ctx.sessionManager.getSessionId().slice(0, 8)}.md`);

    const saved = ctx.sessionManager
      .getBranch()
      .filter((entry) => entry.type === "custom" && entry.customType === MODE_ENTRY)
      .map((entry) => (entry.type === "custom" ? (entry.data as { mode?: unknown } | undefined)?.mode : undefined))
      .at(-1);
    const flag = pi.getFlag("perm");

    mode = [flag, saved, process.env[MODE_ENV]].find(isMode) ?? "default";
    process.env[MODE_ENV] = mode;

    await sandbox.start(CORE_MODES[mode], ctx.cwd, network);
    if (!sandbox.active && ctx.hasUI) {
      ctx.ui.notify(`Sandbox OFF, bash will not run: ${sandbox.error ?? "unknown error"}`, "error");
    }
    showMode(ctx);
  });

  pi.registerShortcut("alt+m", {
    description: "Cycle permission mode",
    handler: (ctx) => {
      setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length] ?? "default", ctx);
    },
  });

  pi.registerCommand("perm", {
    description: "Show or set the permission mode: /perm [default|plan|build]",
    getArgumentCompletions: (prefix) =>
      MODES.filter((name) => name.startsWith(prefix)).map((name) => ({ value: name, label: name })),
    handler: (args, ctx) => {
      const wanted = args.trim();
      if (wanted === "") {
        ctx.ui.notify(`Permission mode: ${LABELS[mode]}`, "info");
      } else if (isMode(wanted)) {
        setMode(wanted, ctx);
      } else {
        ctx.ui.notify(`Unknown mode "${wanted}", use one of: ${MODES.join(", ")}`, "error");
      }
      return Promise.resolve();
    },
  });

  const prompt = async (ctx: ExtensionContext, input: CoreInput, why: string) => {
    const key = `${input.kind}:${String(input.sandboxed ?? "")}:${input.command ?? input.path ?? input.name ?? ""}`;
    if (grants.has(key)) return undefined;
    if (!ctx.hasUI) return { block: true, reason: `Not allowed without a user to ask (${why})` };

    const what =
      input.kind === "tool" ? `tool ${input.name ?? ""}` : input.sandboxed === false ? "host bash" : input.kind;
    const choice = await ctx.ui.select(`Allow ${what}? ${why}\n${subject(input)}`, CHOICES);

    if (choice === "Allow once") return undefined;
    if (choice === "Allow for session") {
      grants.add(key);
      return undefined;
    }
    if (choice === "Deny with message") {
      const message = (await ctx.ui.input("Why not / what instead?"))?.trim();
      if (message) return { block: true, reason: `The user denied this call: ${message}` };
    }
    return { block: true, reason: "The user denied this call. Do not retry it in another form; ask how to proceed." };
  };

  pi.on("session_shutdown", async () => {
    await sandbox.stop();
  });

  pi.on("tool_call", async (event, ctx) => {
    current = ctx;
    const input = coreInput(event.toolName, event.input);
    if (input.sandboxed === true && !sandbox.active) return { block: true, reason: sandboxDown() };
    if (mode === "plan") input.planFile = planFile;

    const decision = await askCore(input, ctx.cwd, mode);
    const notePlanWrite = () => {
      const target = resolve(ctx.cwd, (input.path ?? "").replace(/^~(?=\/|$)/, homedir()));
      if (mode === "plan" && input.kind === "write" && target === planFile) planWritten = true;
    };

    if (decision?.verdict === "deny") return { block: true, reason: decision.reason };
    if (decision?.verdict === "allow") {
      notePlanWrite();
      return undefined;
    }
    if (mode === "build" && input.kind === "tool") return undefined;

    const answer = await prompt(ctx, input, decision?.reason ?? "not covered by the allowlist");
    if (!answer) notePlanWrite();
    return answer;
  });

  pi.on("before_agent_start", (event) => {
    if (mode !== "plan") return undefined;
    return { systemPrompt: event.systemPrompt + planPrompt(planFile) };
  });

  const whenIdle = async (ctx: ExtensionContext) => {
    while (!ctx.isIdle()) await new Promise((wake) => setTimeout(wake, 100));
  };

  // agent_end fires while the run is still active: sendUserMessage would throw and the
  // spinner would keep running, so the review starts once pi is idle.
  const reviewPlan = async (ctx: ExtensionContext, path: string) => {
    await whenIdle(ctx);

    try {
      pi.sendMessage({ customType: "plan", content: readFileSync(path, "utf8"), display: true });
    } catch {
      ctx.ui.notify(`Cannot read ${path}`, "warning");
    }

    const choice = await ctx.ui.select(`Plan ready: ${path}`, ["Approve and build", "Reject with feedback"]);

    if (choice === "Approve and build") {
      setMode("build", ctx);
      pi.sendUserMessage(`The plan is approved. Implement it now: ${path}`);
      return;
    }

    if (choice === "Reject with feedback") {
      const feedback = (await ctx.ui.input("What should change in the plan?"))?.trim();
      if (feedback) pi.sendUserMessage(`The plan in ${path} is rejected. Revise it with this feedback:\n\n${feedback}`);
    }
  };

  pi.on("agent_end", (_event, ctx) => {
    if (mode !== "plan" || !planWritten || !ctx.hasUI) return;

    planWritten = false;
    void reviewPlan(ctx, planFile);
  });
}
