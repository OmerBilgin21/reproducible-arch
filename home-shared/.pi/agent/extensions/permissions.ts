import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

// Permission modes for pi, decided by the shared allow-chained-allowlist core
// (rules: ~/.config/agent-permissions/config.json), the same engine Claude Code's hook uses.
//
//   default  reads in allowed directories, allowlisted bash and tools pass; the rest prompts
//   plan     like default, but only markdown files under ~/.pi/agent/plans may be written
//   build    like default, plus edits and redirects inside allowed directories and every tool

type Mode = "default" | "plan" | "build";
type Kind = "bash" | "read" | "write" | "tool";
interface CoreInput {
  kind: Kind;
  command?: string;
  path?: string;
  name?: string;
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

const READ_TOOLS = new Set(["read", "grep", "find", "ls"]);
const WRITE_TOOLS = new Set(["edit", "write"]);

const PLAN_PROMPT = `

# Plan mode

You are in plan mode. Investigate with read-only tools, then write the implementation plan as one markdown file in ${PLANS_DIR}/ (short kebab-case name). Do not change any other file and do not run commands that modify state. After the plan file is written, stop and wait: the user approves it or sends feedback.`;

const isMode = (value: unknown): value is Mode => typeof value === "string" && (MODES as string[]).includes(value);

function coreInput(toolName: string, input: Record<string, unknown>): CoreInput {
  const text = (value: unknown) => (typeof value === "string" ? value : "");

  if (toolName === "bash") return { kind: "bash", command: text(input["command"]) };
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
  let planPath: string | undefined;

  pi.registerFlag("perm", { description: "Start in this permission mode (default, plan, build)", type: "string" });

  const showMode = (ctx: ExtensionContext) => {
    if (ctx.hasUI) ctx.ui.setStatus("perm", `${LABELS[mode]} (alt+m)`);
  };

  const setMode = (next: Mode, ctx: ExtensionContext) => {
    mode = next;
    process.env[MODE_ENV] = next;
    pi.appendEntry(MODE_ENTRY, { mode: next });
    showMode(ctx);
  };

  pi.on("session_start", (_event, ctx) => {
    grants = new Set();
    planPath = undefined;
    mkdirSync(PLANS_DIR, { recursive: true });

    const saved = ctx.sessionManager
      .getBranch()
      .filter((entry) => entry.type === "custom" && entry.customType === MODE_ENTRY)
      .map((entry) => (entry.type === "custom" ? (entry.data as { mode?: unknown } | undefined)?.mode : undefined))
      .at(-1);
    const flag = pi.getFlag("perm");

    mode = [flag, saved, process.env[MODE_ENV]].find(isMode) ?? "default";
    process.env[MODE_ENV] = mode;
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
    const key = `${input.kind}:${input.command ?? input.path ?? input.name ?? ""}`;
    if (grants.has(key)) return undefined;
    if (!ctx.hasUI) return { block: true, reason: `Not allowed without a user to ask (${why})` };

    const what = input.kind === "tool" ? `tool ${input.name ?? ""}` : input.kind;
    const choice = await ctx.ui.select(`Allow ${what}? ${why}\n${subject(input)}`, [
      "Allow once",
      "Allow for session",
      "Deny",
      "Deny with message",
    ]);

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

  pi.on("tool_call", async (event, ctx) => {
    const input = coreInput(event.toolName, event.input);

    if (mode === "plan" && input.kind === "write") {
      const target = resolve(ctx.cwd, (input.path ?? "").replace(/^~(?=\/|$)/, homedir()));
      if (!/\.(md|markdown)$/i.test(target)) {
        return { block: true, reason: `Plan mode only allows writing the plan file (markdown in ${PLANS_DIR})` };
      }
      if (target.startsWith(PLANS_DIR + "/")) {
        planPath = target;
        return undefined;
      }
    }

    const decision = await askCore(input, ctx.cwd, mode);

    if (decision?.verdict === "deny") return { block: true, reason: decision.reason };
    if (decision?.verdict === "allow") return undefined;
    if (mode === "build" && input.kind === "tool") return undefined;

    return prompt(ctx, input, decision?.reason ?? "not covered by the allowlist");
  });

  pi.on("before_agent_start", (event) => {
    if (mode !== "plan") return undefined;
    return { systemPrompt: event.systemPrompt + PLAN_PROMPT };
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
    if (mode !== "plan" || !planPath || !ctx.hasUI) return;

    const path = planPath;
    planPath = undefined;
    void reviewPlan(ctx, path);
  });
}
