import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { VERSION } from "@earendil-works/pi-coding-agent";

// Replaces the built-in header (pi logo + keybinding hints) with the same
// landing art neovim uses, from config-shared/nvim/lua/config/landing.lua.
//
// The [Context]/[Skills]/[Extensions] listing below the header is separate:
// it is the "startup details" block, switched off with quietStartup: "header".
// Use "header" rather than true, since true would hide this header too.

// #98c379, the DEFAULT_COLOR from landing.lua. Written as a raw 24-bit escape
// so it stays that exact green regardless of the active pi theme.
const GREEN = "\x1b[38;2;152;195;121m";
const RESET = "\x1b[0m";

const LOGO = [
  " ██╗    ██╗ █████╗ ███████╗███████╗██╗   ██╗██████╗ ",
  " ██║    ██║██╔══██╗██╔════╝██╔════╝██║   ██║██╔══██╗",
  " ██║ █╗ ██║███████║███████╗███████╗██║   ██║██████╔╝",
  " ██║███╗██║██╔══██║╚════██║╚════██║██║   ██║██╔═══╝ ",
  " ╚███╔███╔╝██║  ██║███████║███████║╚██████╔╝██║     ",
  "  ╚══╝╚══╝ ╚═╝  ╚═╝╚══════╝╚══════╝ ╚═════╝ ╚═╝     ",
];

export default function (pi: ExtensionAPI) {
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    ctx.ui.setHeader((_tui, theme) => ({
      invalidate() {},
      render(_width: number): string[] {
        return [...LOGO.map((line) => `${GREEN}${line}${RESET}`), ` ${theme.fg("dim", `v${VERSION}`)}`, ""];
      },
    }));
  });
}
