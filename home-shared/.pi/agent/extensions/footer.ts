import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";

// Replaces the built-in footer with a single line:
//
//   ctx 10.1k/237.6k (4.2%)   Qwen 3.8 27B   Default
//
// Dropped from the built-in: cwd, git branch, session name, the token/cache
// counters (the up/down arrows), cache hit rate and cost. tmux and neovim
// already show the project.

export default function (pi: ExtensionAPI) {
  const fmt = (n: number) => (n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`);

  // The perm chip reads "Default (sandboxed in project dir, alt+m)  Network: filtered (alt+n)".
  // Only the leading label is wanted, and it arrives pre-coloured, so strip the escapes first.
  const modeLabel = (status: string | undefined) => {
    if (!status) return undefined;
    const plain = stripVTControlCharacters(status).trim();
    const label = plain.split(" (")[0]?.trim();
    return label === "" ? undefined : label;
  };

  const install = (ctx: ExtensionContext) => {
    ctx.ui.setFooter((_tui, theme, footerData) => ({
      invalidate() {},
      render(width: number): string[] {
        const parts: string[] = [];

        const usage = ctx.getContextUsage();
        if (usage) {
          // tokens and percent are null right after compaction, until the next response.
          const used = usage.tokens === null ? "?" : fmt(usage.tokens);
          const pct = usage.percent === null ? "?" : `${usage.percent.toFixed(1)}%`;
          const text = `ctx ${used}/${fmt(usage.contextWindow)} (${pct})`;
          const p = usage.percent ?? 0;
          parts.push(p > 90 ? theme.fg("error", text) : p > 70 ? theme.fg("warning", text) : theme.fg("dim", text));
        }

        if (ctx.model?.id) parts.push(theme.fg("dim", ctx.model.id));

        const statuses = footerData.getExtensionStatuses();
        const mode = modeLabel(statuses.get("perm"));
        if (mode) parts.push(mode);

        // Anything another extension published stays visible rather than vanishing.
        for (const [key, text] of statuses) {
          if (key !== "perm") parts.push(text);
        }

        const line = parts.join("   ");
        return [visibleWidth(line) > width ? truncateToWidth(line, width) : line];
      },
    }));
  };

  pi.on("session_start", (_event, ctx) => {
    install(ctx);
  });
}
