import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Shows the running time of the current turn in the working loader line,
// e.g. "Working (1m 56s)". Resets on every turn_start (each model request).

export default function (pi: ExtensionAPI) {
  // let startedAt: number | undefined;
  // let timer: NodeJS.Timeout | undefined;
  //
  // const fmt = (ms: number) => {
  //   const s = Math.floor(ms / 1000);
  //   return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
  // };
  //
  // const tick = () => {
  //   if (startedAt !== undefined) {
  //     pi.ui.setWorkingMessage(`Working (${fmt(Date.now() - startedAt)})`);
  //   }
  // };
  //
  // pi.on("turn_start", (event, ctx) => {
  //   startedAt = Date.now();
  //   ctx.ui.setWorkingMessage(`Working (0s)`);
  //   if (!timer) timer = setInterval(tick, 1000);
  // });
  //
  // pi.on("agent_settled", (event, ctx) => {
  //   startedAt = undefined;
  //   clearInterval(timer);
  //   timer = undefined;
  //   ctx.ui.setWorkingMessage(); // restore the default "Working"
  // });
}
