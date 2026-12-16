# AGENTS.md

This file provides guidance to AI agents when working with code in this repository.

## What this repo is

Personal Arch Linux dotfiles for a KDE Plasma + Krohnkite (tiling), plus the development tooling that goes with it (Neovim, zsh, Go CLIs, agent configs). The repo lives at `~/reproducible-arch` and is deployed into `$HOME` with GNU stow — several files reference that absolute path, so it is effectively a fixed location.

It is a dotfiles repo, not an application: there is no build system, no test suite, and no CI. Editing a file here only affects the live system after a (re-)stow, or immediately if the file is already symlinked.

## Commands

```bash
./setup.sh              # full bootstrap: pacman + AUR + mise + stow
./stow.sh               # link configs into $HOME (idempotent-ish, used on fresh machines)
./re-stow.sh            # unstow + restow everything — use this after changes
./kde-krohnkite-setup.sh # one-off, hand-invoked: applies Krohnkite/KWin keybinds and input niceties via kwriteconfig6 (not wired into stow/setup; see its header for re-run caveats)
./go-tools/build.sh     # build every go-tools/*/ with a go.mod into ~/.local/bin/<dirname>
```

`stow.sh` and `re-stow.sh` both call `go-tools/build.sh` at the end (skipped if `go` is missing).

Formatting/linting is editor-driven (conform.nvim + nvim-lint), not script-driven. If you change files here, match the tool that would run on them:

- shell → `shfmt` (zsh files use `shfmt -ln=zsh`); `shellcheck` directives are already sprinkled through `zsh/*`
- lua → `stylua` · go → `gofmt` · ts/js → `prettier` + `eslint_d` · json → `jq`
- `.editorconfig` applies repo-wide: LF, UTF-8, spaces, 2-space indent

The only package-manager project is `home-shared/.pi/agent/extensions` (`npm run lint`, `npm run tsc`, `npm run format`). It is dev-only: pi aliases its own packages for extensions at runtime, so `node_modules` exists purely for types/lint, and `home-shared/.stow-local-ignore` keeps it and the tooling configs out of `~/.pi`. `home-shared` is stowed with `--no-folding` so app dotdirs under `~` are real directories.

## Changing KDE/KWin/Krohnkite settings

Any request to change a KWin global shortcut, window rule, Krohnkite setting, or other
live-system KDE config is a two-step job, in this order:

1. **Apply and verify it live first**, via whatever actually works for that setting
   (`kwriteconfig6` + `qdbus6 org.kde.KWin /KWin reconfigure`, `gdbus call ... setForeignShortcut`
   for shortcuts that are already registered, a throwaway KWin JS script loaded via
   `org.kde.KWin.Scripting.loadScript` to inspect live window/rule state, etc.). Confirm it
   actually took effect on the running session — don't assume a config write alone is enough;
   several of these (kglobalaccel especially) silently no-op on a plain ini edit. Report success
   or failure to the user based on the live result, not the file write.
2. **Once confirmed working, add that exact working version to `kde-krohnkite-setup.sh`** (new
   function/section as needed) so it's reproducible on a fresh install or after a re-run, not
   just a one-off hand fix. Don't add a version you haven't verified live - if the straightforward
   approach silently no-ops (common with kglobalaccel), find the one that actually works before
   writing it into the script.

## Stow layout — the central convention

Directory name encodes both the target and the platform. `stow.sh`/`re-stow.sh` map them as:

| Source dir         | Target          | Platform |
| ------------------ | --------------- | -------- |
| `config-shared`    | `~/.config`     | all      |
| `config-linux`     | `~/.config`     | Linux    |
| `config-mac`       | `~/.config`     | Darwin   |
| `localbin-shared`  | `~/.local/bin`  | all      |
| `localbin-linux`   | `~/.local/bin`  | Linux    |
| `localbin-mac`     | `~/.local/bin`  | Darwin   |
| `home-shared`      | `~/`            | all      |
| `home-linux`       | `~/`            | Linux    |
| `zsh`              | `~/`            | all      |
| `emacs`            | `~/.emacs.d`    | all      |
| `claude-code`      | `~/.claude`     | all      |

Consequences when adding something:

- A new file goes in the dir matching where it must land, with the in-target path mirrored underneath (e.g. `home-shared/.psqlrc` → `~/.psqlrc`, `claude-code/settings.json` → `~/.claude/settings.json`). `claude-code` is stowed with `--no-folding` so `~/.claude` stays a real directory and Claude's runtime state never lands in the repo.
- Anything in `localbin-*` must be executable and have no extension (it becomes a command on `$PATH`); `~/.local/bin` is prepended to `PATH` in `zsh/.zshenv`.
- Compiled Go binaries land in the same `~/.local/bin` but are *not* stowed — they are gitignored build output.
- `*-mac` dirs are mostly placeholders (`.gitkeep`); this machine is the Linux one.

## Directory map

- **`zsh/`** — `.zshrc` sources `.zshenv`, `.zshsecrets` (gitignored), `.zsh_vi_mode`, `.zsh_aliases` from `$HOME/reproducible-arch` directly, so edits to aliases/env take effect on `source ~/.zshrc` with no restow. zinit for plugins, mise for tool versions, starship prompt.
- **`config-shared/nvim/`** — see Neovim section below.
- **`localbin-linux/`** — the desktop's glue scripts, named by verb-prefix: `launch-*` (start/focus an app), `restart-*`, `pkg-*` (fzf-driven pacman/yay pickers), `cmd-*`, `drive-*`, `font-*`. Follow the existing prefix when adding one.
- **`localbin-shared/`** — cross-platform dev helpers: `atomic-commit` (the only git path for the atomic-commit skill: `info`/`status`/`diff`/`log`/`commit [--default-branch] <message> <path>…`; cannot push, amend, skip hooks; refuses default-branch commits unless `--default-branch`, plus conventional/ticket/multi-line/over-90-char messages; no `gh` fallback — default branch comes from `origin/HEAD` or an existing `main`/`master` branch), `agent_review_diff` (splits the diff vs the merge-base with `origin/HEAD` into per-file chunks in `/tmp`), `project-lister.sh`, `tmux-window-picker`, `rg-finder`, `git-in.sh` (`git-in.sh <dir> <subcommand> …`: read-only git in another directory with repo hooks/filters/ext-diff disabled; the allowlist suggests it instead of `cd X && git …`).
- **`go-tools/`** — one Go module per subdirectory, each built into a same-named binary:
  - `allow-chained-allowlist` — agent-agnostic permission engine shared by Claude Code and pi. Rules live in `config-shared/agent-permissions/config.json` (→ `~/.config/agent-permissions/config.json`, fixed path, created empty if missing): `directories` (read/write roots, `~` expanded, missing ones skipped), `allow`/`deny` each with `bash` patterns (exact, or trailing ` *` = prefix) and `tools` globs. Anything not listed is left to the agent to ask. Bash is parsed with `mvdan.cc/sh` (loops, functions, heredocs, `$()`, `sh -c` recursion); every call must be allowed, any deny wins, `eval`/dynamic command names ask, redirect targets must stay inside cwd + `directories`. Default mode reads `{"kind":"bash|read|write|tool", "command"|"path"|"name"}` on stdin with `--cwd` and `--mode default|plan|edit` (writes auto-allowed only in `edit`) and prints `{"verdict","reason"}` (nothing = no opinion). Debug: `--decide`, `--split`, `--dump-rules`. Tests: `go test ./...`. Adapters: `localbin-shared/claude-chained-allowlist` (PreToolUse hook on every tool, maps tool names and `permission_mode`; with args it forwards them, e.g. `claude-chained-allowlist --decide "…"`) and `home-shared/.pi/agent/extensions/permissions.ts`.
  - `prPicker` — lists GitHub PRs awaiting the user's review (config at `home-shared/.prPicker/config.json` → `~/.prPicker/config.json`); hands selections to the Neovim `custom.pr-review` module.
- **`claude-code/`** (→ `~/.claude/`), **`home-shared/.pi/`** — agent configs (models, MCP servers, hooks). Permissions for both come from `config-shared/agent-permissions/config.json` via allow-chained-allowlist; Claude's `settings.json` keeps only rules the shared format can't express (`WebFetch(domain:…)`, `Skill(…)`). pi's permission modes are `extensions/permissions.ts`: `default`/`plan`/`build` (`alt+m`, `/perm`, `--perm`, exported as `PI_PERMISSION_MODE`), prompts with Allow once/for session/Deny (with message), plan mode writes only markdown to `~/.pi/agent/plans/` and asks to approve (→ build) or reject with feedback; there is no OS sandbox. The pi config (`home-shared/.pi/agent/` → `~/.pi/agent/`) also carries the **mem** agent-memory wiring: an `mcp.json` server entry and `extensions/mem.ts` (per-prompt injection, compaction reset), talking to the `mem` binary built from `~/projects/persistent-memory` — installed by hand to `~/.local/bin/mem`, not stowed.
- **`installed-packages.txt`, `installed-aur.txt`, `enabled-services.txt`** — hand-maintained snapshots read line-by-line by `setup.sh` (services file is informational only, it isn't applied). They are not auto-regenerated; update them when adding a package you want to survive a reinstall.

## Neovim

lazy.nvim with `root` pointed at `config-shared/nvim/plugin-code/`: **all plugins are vendored into this repo** (see README for the credit list), and a `LazyUpdate` autocmd strips their `.git` dirs so they stay plain files. So a plugin update is a content change in this repo, and `plugin-code/` is excluded from telescope searches (`!plugin-code/`) and from lua-ls (`ignoreDir`). Don't treat files under `plugin-code/` as this repo's code and don't reformat them.

Own code: `lua/config/` (presets, keymaps, snippets, landing screen), `lua/plugins/` (one file per concern, returning lazy specs), `lua/custom/` (first-party modules — `tuicr.lua`, a `<leader>crs` tab running tuicr beside a fresh claude that runs `/custom-review` and posts findings into the tuicr session; `lsp-idle.lua`, currently commented out).
