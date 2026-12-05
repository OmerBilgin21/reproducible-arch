import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

// While a turn runs, shows its elapsed time in the working loader line,
// e.g. "Working (1m 56s)". When it settles, drops "took 1m 56s · 48.2 tok/s"
// into the transcript. Both span the whole agent run, from prompt to settle,
// so they answer "how long did I wait" rather than timing each model request.
// Swap agent_start/agent_settled for turn_start/turn_end to time each request.
//
// tok/s prefers llama.cpp's own timings, read off the stream. Any other
// provider falls back to timing decode locally from the first streamed token,
// which is close but not exact; those are prefixed with "~".

interface TurnTime {
  ms: number;
  tps?: number;
  exact?: boolean;
}

const fmt = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
};

/** llama.cpp reports cumulative per-request timings; anything else yields nothing. */
const readTimings = (data: unknown): { n: number; ms: number } | undefined => {
  const t = (data as { timings?: { predicted_n?: unknown; predicted_ms?: unknown } } | null | undefined)?.timings;
  if (!t || typeof t.predicted_n !== "number" || typeof t.predicted_ms !== "number") return undefined;
  return { n: t.predicted_n, ms: t.predicted_ms };
};

export default function (pi: ExtensionAPI) {
  let startedAt: number | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  // setWorkingMessage lives on ctx.ui, not on pi, so the ticker needs a ctx from a handler.
  let ctxRef: ExtensionContext | undefined;

  // Exact, from the server.
  let serverTokens = 0;
  let serverMs = 0;
  // Timings are cumulative within a request, so keep the latest and bank it at
  // message_end. Summing would break if the server ever emits them per token.
  let pending: { n: number; ms: number } | undefined;

  // Fallback estimate: decode time measured from the first streamed token, so
  // prompt processing is excluded. On a cold session prefill dwarfs decode and
  // would otherwise drag the rate down to a tenth of the real one.
  let genMs = 0;
  let outTokens = 0;
  let firstTokenAt: number | undefined;

  // Custom entries persist in the session but are never sent to the model.
  pi.registerEntryRenderer<TurnTime>("turn-time", (entry, _options, theme) => {
    const parts = [`took ${fmt(entry.data?.ms ?? 0)}`];
    const tps = entry.data?.tps;
    if (tps) parts.push(`${entry.data?.exact ? "" : "~"}${tps.toFixed(1)} tok/s`);
    return new Text(theme.fg("dim", parts.join(" · ")), 0, 0);
  });

  const tick = () => {
    if (startedAt !== undefined && ctxRef) {
      ctxRef.ui.setWorkingMessage(`Working (${fmt(Date.now() - startedAt)})`);
    }
  };

  const stop = () => {
    startedAt = undefined;
    if (timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };

  pi.on("agent_start", (_event, ctx) => {
    ctxRef = ctx;
    startedAt = Date.now();
    serverTokens = 0;
    serverMs = 0;
    pending = undefined;
    genMs = 0;
    outTokens = 0;
    firstTokenAt = undefined;
    ctx.ui.setWorkingMessage("Working (0s)");
    if (!timer) {
      timer = setInterval(tick, 1000);
      // Never hold the process open on its own. Cast because this directory has no
      // @types/node, so setInterval types as the DOM's number-returning overload.
      (timer as { unref?: () => void }).unref?.();
    }
  });

  pi.on("provider_stream_event", (event) => {
    // Never let a surprise payload take down the stream.
    try {
      const t = readTimings(event.data);
      if (t) pending = t;
    } catch {
      // ignore
    }
  });

  pi.on("message_start", (event) => {
    if (event.message.role === "assistant") firstTokenAt = undefined;
  });

  pi.on("message_update", (event) => {
    if (event.message.role === "assistant" && firstTokenAt === undefined) firstTokenAt = Date.now();
  });

  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant") return;
    if (pending) {
      serverTokens += pending.n;
      serverMs += pending.ms;
      pending = undefined;
    }
    if (firstTokenAt !== undefined) {
      genMs += Date.now() - firstTokenAt;
      firstTokenAt = undefined;
    }
    outTokens += (event.message as AssistantMessage).usage?.output ?? 0;
  });

  pi.on("agent_settled", (_event, ctx) => {
    const elapsed = startedAt === undefined ? undefined : Date.now() - startedAt;
    stop();
    ctx.ui.setWorkingMessage(); // restore the default "Working"
    if (elapsed === undefined) return;

    const exact = serverMs > 0 && serverTokens > 0;
    const tps = exact
      ? serverTokens / (serverMs / 1000)
      : genMs > 0 && outTokens > 0
        ? outTokens / (genMs / 1000)
        : undefined;
    pi.appendEntry<TurnTime>("turn-time", { ms: elapsed, tps, exact });
  });

  pi.on("session_shutdown", () => {
    stop();
  });
}
