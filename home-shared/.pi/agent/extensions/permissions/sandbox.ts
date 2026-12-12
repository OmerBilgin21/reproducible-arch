import { SandboxManager, type SandboxRuntimeConfig } from "@anthropic-ai/sandbox-runtime";
import { type BashOperations, createLocalBashOperations } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";

// Execution only: the profile (filesystem, network lists, env) comes from `allow-chained-allowlist --sandbox-config`
// and every network host outside those lists goes to the `network` callback. No policy is decided here.

export interface Profile {
  filesystem: SandboxRuntimeConfig["filesystem"];
  network: { allowedDomains: string[]; deniedDomains: string[] };
  env: Record<string, string>;
}

export type NetworkCallback = (host: string, port: number | undefined) => Promise<boolean>;

const SECRET_ENV = /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i;
// srt runs its own helpers (apply-seccomp) from its package directory inside the sandbox, so that must stay readable.
const RUNTIME_DIR = realpathSync(
  dirname(createRequire(import.meta.url).resolve("@anthropic-ai/sandbox-runtime/package.json")),
);

const withRuntime = (filesystem: Profile["filesystem"]): Profile["filesystem"] => ({
  ...filesystem,
  allowRead: [...(filesystem.allowRead ?? []), RUNTIME_DIR],
});

export function loadProfile(core: string, mode: string, cwd: string): Promise<Profile> {
  return new Promise((done, fail) => {
    execFile(core, ["--sandbox-config", "--format", "srt", "--mode", mode, "--cwd", cwd], (error, stdout) => {
      if (error) {
        fail(new Error(error.message));
        return;
      }
      if (stdout.trim() === "") {
        fail(new Error("no sandbox section in ~/.config/agent-permissions/config.json"));
        return;
      }
      try {
        done(JSON.parse(stdout) as Profile);
      } catch (parseError) {
        fail(parseError instanceof Error ? parseError : new Error(String(parseError)));
      }
    });
  });
}

function sandboxEnv(base: NodeJS.ProcessEnv, profile: Profile): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(base)) if (!SECRET_ENV.test(name)) env[name] = value;
  return {
    ...env,
    ...profile.env,
    GOFLAGS: [env["GOFLAGS"], "-modcacherw"].filter(Boolean).join(" "),
  };
}

export class Sandbox {
  active = false;
  error: string | undefined;
  private readonly local = createLocalBashOperations();

  constructor(private readonly core: string) {}

  async start(mode: string, cwd: string, network: NetworkCallback): Promise<void> {
    await this.stop();
    try {
      if (!SandboxManager.isSupportedPlatform()) throw new Error("platform not supported by sandbox-runtime");
      const deps = SandboxManager.checkDependencies();
      if (deps.errors.length > 0) throw new Error(deps.errors.join("; "));
      const profile = await loadProfile(this.core, mode, cwd);
      await SandboxManager.initialize(
        { filesystem: withRuntime(profile.filesystem), network: profile.network },
        ({ host, port }) => network(host, port),
      );
      this.active = true;
      this.error = undefined;
    } catch (error) {
      this.active = false;
      this.error = error instanceof Error ? error.message : String(error);
    }
  }

  async stop(): Promise<void> {
    if (!this.active) return;
    this.active = false;
    await SandboxManager.reset();
  }

  operations(mode: string): BashOperations {
    return {
      exec: async (command, cwd, options) => {
        if (!this.active)
          throw new Error(`sandbox is not running, command not executed: ${this.error ?? "not started"}`);
        const profile = await loadProfile(this.core, mode, cwd);
        const commandId = randomUUID();
        const prefix = profile.env["TMPDIR"] ? `export TMPDIR=${JSON.stringify(profile.env["TMPDIR"])}\n` : "";
        // srt overrides TMPDIR with /tmp/claude, so the profile's TMPDIR is exported inside the command.
        const wrapped = await SandboxManager.wrapWithSandbox(
          prefix + command,
          undefined,
          { filesystem: withRuntime(profile.filesystem) },
          options.signal,
          { commandId, commandText: command },
        );
        try {
          const result = await this.local.exec(wrapped, cwd, {
            ...options,
            env: sandboxEnv(options.env ?? process.env, profile),
          });
          const violations = SandboxManager.annotateStderrWithSandboxFailures(commandId, "");
          if (violations.trim() !== "") options.onData(Buffer.from(`\n${violations.trim()}\n`));
          return result;
        } finally {
          SandboxManager.cleanupAfterCommand();
        }
      },
    };
  }
}
