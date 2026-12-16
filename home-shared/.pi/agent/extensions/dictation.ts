import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

// Voice dictation into the editor: alt+r or /dictate toggles a live recording.
// ffmpeg captures the mic as raw PCM and pipes it into audiocpp_cli running
// Qwen3-ASR in streaming mode. partial_text= lines (one per ~5 s of audio)
// update the editor while recording; on stop, ffmpeg gets SIGINT so the cli's
// stdin hits EOF, it transcribes the last chunk and prints the full transcript
// as text_output=, which then lands in the editor. The text is never submitted:
// review it and press Enter yourself.
//
// Buffering was tested with 33 s of paced audio through `| cat`: partials
// arrive live (~5 s apart) and text_output= ~0.1 s after EOF, so the cli
// line-flushes when piped and no stdbuf wrapper is needed.
//
// TUI gotcha: setEditorText() does not repaint (pi 1.5.2's interactive mode
// only requestRenders from setStatus and friends), so every live editor
// write is followed by a status re-set — see paint() below.
//
// Config (env vars, read when recording starts):
//   PI_DICTATE_BIN           audiocpp_cli binary      (default: ~/projects/aistuff/audio.cpp/audiocpp_cli)
//   PI_DICTATE_MODEL         GGUF model path          (default: Qwen3-ASR-1.7B q8_0)
//   PI_DICTATE_FFMPEG_INPUT  ffmpeg input args        (default: "-f pulse -i default" on linux, "-f avfoundation -i none:1" on macOS)
//   PI_DICTATE_THREADS       transcriber CPU threads  (default: 8)
// The model takes ~1-3 s to load; audio buffers in the pipe meanwhile, so the
// first partial lands ~5 s after you start speaking, not after the first word.

const DEFAULT_CLI_BIN = `${homedir()}/projects/aistuff/audio.cpp/audiocpp_cli`;
const DEFAULT_MODEL = `${homedir()}/projects/aistuff/models/Qwen3-ASR-1.7B-GGUF/qwen3-asr-1.7b-q8_0.gguf`;
const DEFAULT_FFMPEG_INPUT = process.platform === "darwin" ? "-f avfoundation -i none:1" : "-f pulse -i default";
const DEFAULT_THREADS = 8;

// How long to wait for the final transcript after the recorder stops before
// killing the transcriber and settling for the partials.
const FINAL_TIMEOUT_MS = 15_000;
const STDERR_TAIL_LINES = 10;

export default function (pi: ExtensionAPI) {
  let ctxRef: ExtensionContext | undefined;
  let ffmpeg: ChildProcessWithoutNullStreams | undefined;
  let cli: ChildProcessWithoutNullStreams | undefined;
  let base = "";
  let transcript = "";
  let finalText: string | undefined;
  let stopping = false;
  let outBuf = "";
  let stderrTail: string[] = [];
  let finalTimer: ReturnType<typeof setTimeout> | undefined;
  let cliExitedResolve: (() => void) | undefined;

  const sep = () => (base !== "" && !/\s$/.test(base) ? " " : "");

  // In the TUI, setEditorText updates the editor state but never repaints —
  // only setStatus internally calls requestRender(). Re-setting the same
  // status after each editor write makes partials visible live; it is a
  // visual no-op. (The final write on stop is painted by the status clear
  // in cleanup().)
  const paint = (text: string) => {
    ctxRef?.ui.setEditorText(text);
    ctxRef?.ui.setStatus("dictation", "● rec");
  };

  const kill = (p: ChildProcessWithoutNullStreams | undefined, sig: NodeJS.Signals) => {
    if (p?.exitCode === null && p.signalCode === null) {
      try {
        p.kill(sig);
      } catch {
        // already gone; nothing to do
      }
    }
  };

  // session_shutdown does not run when pi dies from an uncaught exception, so
  // the children are also killed synchronously on process exit.
  const killOnExit = () => {
    kill(ffmpeg, "SIGKILL");
    kill(cli, "SIGKILL");
  };

  // Idempotent: safe from stop(), error handlers and session_shutdown alike.
  const cleanup = () => {
    process.off("exit", killOnExit);
    if (finalTimer) {
      clearTimeout(finalTimer);
      finalTimer = undefined;
    }
    cliExitedResolve = undefined;
    kill(ffmpeg, "SIGKILL");
    kill(cli, "SIGKILL");
    ffmpeg = undefined;
    cli = undefined;
    ctxRef?.ui.setStatus("dictation", undefined);
    ctxRef = undefined;
    base = "";
    transcript = "";
    finalText = undefined;
    stopping = false;
    outBuf = "";
    stderrTail = [];
  };

  const notifyFailure = (what: string, code: number | null) => {
    const tail = stderrTail.length > 0 ? `: ${stderrTail.join(" | ")}` : "";
    ctxRef?.ui.notify(`dictation: ${what} (exit ${String(code)})${tail}`, "error");
    cleanup();
  };

  const tapStderr = (p: ChildProcessWithoutNullStreams) => {
    let buf = "";
    p.stderr.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      let idx = buf.indexOf("\n");
      while (idx !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line !== "") {
          stderrTail.push(line);
          if (stderrTail.length > STDERR_TAIL_LINES) stderrTail.shift();
        }
        idx = buf.indexOf("\n");
      }
    });
  };

  const start = (ctx: ExtensionContext) => {
    if (cli) return; // one session at a time
    const cliBin = process.env["PI_DICTATE_BIN"] ?? DEFAULT_CLI_BIN;
    const model = process.env["PI_DICTATE_MODEL"] ?? DEFAULT_MODEL;
    const inputArgs = (process.env["PI_DICTATE_FFMPEG_INPUT"] ?? DEFAULT_FFMPEG_INPUT)
      .split(/\s+/)
      .filter((s) => s !== "");
    const threads = Number(process.env["PI_DICTATE_THREADS"] ?? DEFAULT_THREADS);
    if (!Number.isInteger(threads) || threads < 1) {
      ctx.ui.notify(`dictation: PI_DICTATE_THREADS must be a positive integer`, "error");
      return;
    }
    if (!existsSync(model)) {
      ctx.ui.notify(`dictation: model not found: ${model}`, "error");
      return;
    }

    ctxRef = ctx;
    base = ctx.ui.getEditorText();
    transcript = "";
    finalText = undefined;
    stopping = false;
    outBuf = "";
    stderrTail = [];
    ctx.ui.setStatus("dictation", "● rec");

    ffmpeg = spawn("ffmpeg", ["-loglevel", "quiet", ...inputArgs, "-ar", "16000", "-ac", "1", "-f", "s16le", "-"]);
    cli = spawn(cliBin, [
      "--task",
      "asr",
      "--family",
      "qwen3_asr",
      "--model",
      model,
      "--backend",
      "cpu",
      "--threads",
      String(threads),
      "--mode",
      "streaming",
      "--audio",
      "-",
      "--request-option",
      "audio_chunk_duration_sec=5",
    ]);
    const myFfmpeg = ffmpeg;
    const myCli = cli;
    process.on("exit", killOnExit);
    // Without a listener, an EPIPE from writing to a dead transcriber is
    // thrown as an uncaught exception and takes pi down with it.
    myCli.stdin.on("error", () => {});
    myFfmpeg.stdout.pipe(myCli.stdin);
    tapStderr(myFfmpeg);
    tapStderr(myCli);

    myFfmpeg.on("error", (err) => {
      if (ffmpeg !== myFfmpeg) return;
      ctxRef?.ui.notify(`dictation: recorder failed to start: ${err.message}`, "error");
      cleanup();
    });
    myCli.on("error", (err) => {
      if (cli !== myCli) return;
      ctxRef?.ui.notify(`dictation: transcriber failed to start: ${err.message}`, "error");
      cleanup();
    });
    myFfmpeg.on("exit", (code) => {
      if (ffmpeg !== myFfmpeg || stopping) return; // dying with the session or on stop is fine
      notifyFailure("recorder died mid-recording", code);
    });
    // Line-buffered reader: chunks can split lines across events.
    myCli.stdout.on("data", (chunk: Buffer) => {
      if (cli !== myCli) return;
      outBuf += chunk.toString("utf8");
      let idx = outBuf.indexOf("\n");
      while (idx !== -1) {
        const line = outBuf.slice(0, idx);
        outBuf = outBuf.slice(idx + 1);
        idx = outBuf.indexOf("\n");
        if (line.startsWith("partial_text=")) {
          transcript += line.slice("partial_text=".length);
          paint(base + sep() + transcript.trim());
        } else if (line.startsWith("text_output=")) {
          finalText = line.slice("text_output=".length);
        }
        // audio_input=/family=/task=/mode= lines are ignored.
      }
    });
    myCli.on("exit", (code) => {
      // A previous session's late exit must not resolve this session's stop().
      if (cli !== myCli) return;
      if (cliExitedResolve) {
        const resolve = cliExitedResolve;
        cliExitedResolve = undefined;
        resolve();
        return;
      }
      notifyFailure("transcriber died mid-recording", code);
    });
  };

  const stop = async () => {
    const myCli = cli;
    const myFfmpeg = ffmpeg;
    if (!myCli || !myFfmpeg || stopping) return;
    stopping = true;
    // SIGINT lets ffmpeg flush and close stdout, so the cli's stdin sees EOF.
    // Never kill the cli here: it transcribes the last chunk on EOF and
    // prints the full transcript as text_output=.
    kill(myFfmpeg, "SIGINT");
    // Resolves true if the final-transcript window expired, false if the cli exited.
    const exited = new Promise<boolean>((resolve) => {
      cliExitedResolve = () => {
        resolve(false);
      };
      finalTimer = setTimeout(() => {
        resolve(true);
      }, FINAL_TIMEOUT_MS);
    });
    const timedOut = await exited;
    if (finalTimer) {
      clearTimeout(finalTimer);
      finalTimer = undefined;
    }
    cliExitedResolve = undefined;
    if (timedOut) {
      kill(myCli, "SIGKILL");
      kill(myFfmpeg, "SIGKILL");
      ctxRef?.ui.notify("dictation: no final transcript, kept partial text", "warning");
    }
    const text = (finalText ?? transcript).trim();
    if (text !== "") ctxRef?.ui.setEditorText(base + sep() + text);
    cleanup();
  };

  const toggle = (ctx: ExtensionContext) => {
    if (!ctx.hasUI) {
      ctx.ui.notify("dictation: requires the pi TUI or RPC mode", "warning");
      return;
    }
    if (cli) void stop();
    else start(ctx);
  };

  pi.registerShortcut("alt+r", {
    description: "Toggle voice dictation into the editor",
    handler: (ctx) => {
      toggle(ctx);
    },
  });

  pi.registerCommand("dictate", {
    description: "Toggle voice dictation into the editor (Qwen3-ASR streaming)",
    handler: (_args, ctx) => {
      toggle(ctx);
      return Promise.resolve();
    },
  });

  // Fires on quit, reload, /new, /resume and /fork; cleanup is idempotent.
  pi.on("session_shutdown", () => {
    cleanup();
  });
}
