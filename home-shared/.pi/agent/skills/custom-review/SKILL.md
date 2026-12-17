---
name: custom-review
description: Use when reviewing code changes in a branch, conducting a PR review, or when asked to check what changed in the current branch. Also posts findings into an active tuicr session when one exists for the repo.
---

# Custom Review

## Overview
Performs a structured code review of branch changes using the `agent_review_diff` script to isolate diffs, then evaluates them against quality, security, and architecture criteria. If a tuicr review session is active for the repository, findings are also posted into that session via the `tuicr review` CLI (see [Tuicr](#tuicr) below).

## Steps

1. **Analyze Recent Changes**: Run `~/.local/bin/agent_review_diff` to get modified files.
   - Diffs are saved to `/tmp/magicv2_chunks/` — each `.diff` file maps to one source file (underscores = path separators)
   - Review only changed files and lines
   - Reference related code only to confirm suspected critical issues or understand public contracts

2. **Conduct Comprehensive Review** against:
   - **Readability & Simplicity**: Self-documenting code, clear intent
   - **Naming**: Descriptive names following TypeScript/Node.js conventions
   - **Duplication**: Repeated logic that should be abstracted
   - **Error Handling**: try-catch, propagation, meaningful messages
   - **Input Validation**: External data validated and sanitized
   - **Performance**: Bottlenecks, inefficient queries
   - **Security**: SQL injection, XSS, auth bypasses, sensitive data exposure
   - **Architecture**: Clean architecture, DDD principles
   - **TypeScript**: Proper typing, interfaces, type safety

3. **Categorize Findings**:
   - **Critical**: Security vulnerabilities, system-breaking bugs, core architectural violations → must fix immediately
   - **Warnings**: Quality issues, potential bugs, performance/maintainability concerns → fix before merge
   - **Suggestions**: Style, optimizations, best practices → future improvement

4. **Provide Actionable Feedback**: For each issue — file + line, why it's problematic, concrete fix example.

5. **Verify Critical Issues**: Re-read the actual code for each critical issue found. Check related code if needed. Drop the issue if it doesn't hold up with full context.

6. **Post Findings To Tuicr**: After the review, check for an active tuicr session for this repo with `tuicr review list --repo <repo-path>`. If exactly one entry has `"active": true`, post each finding with `tuicr review add` (see [Add Agent Comments](#add-agent-comments)) using your own `--username`, then verify with `tuicr review comments`. If there is no active session, open one yourself per [Start A Session (tmux)](#start-a-session-tmux); ask first when the session is ambiguous.

Use a direct, professional tone. Be firm on critical issues. Avoid hedging language.

---

# Tuicr

Use `tuicr review` as the default agent interface. The TUI is where the human
reviews code; the CLI is how the agent discovers active sessions, reads user
comments, and, only when appropriate, adds agent-authored comments.

tuicr (pronounced "tweaker") is a code review TUI with vim keybindings: a
GitHub-style continuous diff in the terminal, PR-style comments at line, range,
file and review level, review tracking persisted across sessions, and export
to GitHub/GitLab/Gitea/Bitbucket/Azure DevOps/Gerrit or clipboard. It works
with git, jj and mercurial, and can review uncommitted changes, commit ranges,
or forge pull requests.

## Core Rule

First decide which workflow the user is asking for:

1. **User-led review of agent-generated changes**
   - The user wants to inspect the patch and write comments in tuicr.
   - Your job is to open or find the session, then retrieve the user's comments
     with `tuicr review comments` when they say comments are ready. If you are
     explicitly waiting while the user reviews, poll the same command
     periodically and look for new comment IDs.
   - Do not add your own review comments, do not preemptively review your own
     patch, and do not impersonate the user's comments.

2. **Agent review of an AI-generated patch**
   - The user wants you to understand, critique, or summarize a patch.
   - You may inspect the patch and propose findings.
   - If you can confidently identify this workflow and the target session, add
     findings directly with `tuicr review add` and an explicit `--username`
     identifying the agent. Ask first when the workflow or session is ambiguous.

If the user's intent is ambiguous, ask which workflow they want.

## Attach To A Session

1. Determine the repository directory from the user's request, current working
   directory, or recent file operations. Ask if it is ambiguous.

2. List persisted sessions:

   ```bash
   tuicr review list --repo /path/to/repo   # checkout + its repo's PR sessions
   tuicr review list --repo owner/repo      # all sessions for a forge repo
   tuicr review list --all                  # every session across all repos
   ```

   Each row carries a `kind` (`local` or `pr`), an `active` flag and a usable
   `slug`. Use `--all` when you don't know the repo.

   `[]` with exit 0 also means "not a repo root" — a subdirectory returns it
   too. Pass the root, then `--all`, before concluding nothing is open.

3. Choose the session:
   - If the listing clearly reports exactly one relevant session with
     `"active": true`, attach to it.
   - If multiple sessions are active, or the correct session is not clear, ask
     the user which slug to use. One repo can hold a worktree and a
     commit-range session at once, and adding to the wrong one exits 0.
   - If the user provided a slug or session JSON path, use it directly.
   - For a PR review, pass the PR slug from the listing (e.g.
     `gh:owner/repo/pr/N`) to `--session`; it is self-contained and needs no
     `--repo`.
   - If there is no active session, start one yourself as described below
     (inside tmux), or tell the user you are waiting for them to start `tuicr`
     in the repo (outside tmux).

The CLI works even outside tmux, so do not require tmux just to connect to an
existing active session.

## Start A Session (tmux)

The user does not open tuicr themselves. When no active session exists and
`$TMUX` is set, you launch it: open a **vertical split next to your own pane**
and run tuicr in it, non-blocking, so you stay interactive while the user
reviews beside you.

1. **Determine the scope from the git state.** The user always has the branch
   checked out; their changes are one of:

   | Git state | Scope |
   |-----------|-------|
   | Only uncommitted changes | `-w` |
   | Commits ahead of the base branch, clean tree | `-r <base>..HEAD` |
   | Both committed and uncommitted changes | `-r <base>..HEAD -w` |

   Detect with `git status --porcelain` (dirty?) and compare against the base
   branch (`git rev-parse --abbrev-ref origin/HEAD`, else `main`/`master`;
   `-w` combines with `-r` in tuicr 0.28+). If the base is ambiguous, ask.
   Always pass the scope explicitly so the user is never left picking
   staged/unstaged/commit-range in the TUI's selector.

2. **Open the pane and launch tuicr** — run this via **host_bash**: the
   sandboxed bash cannot reach the tmux socket, and tmux split-window calls
   are sanctioned host_bash commands (allowlisted as `tmux split-window *`):

   ```bash
   tmux split-window -h -p 40 -t "$TMUX_PANE" -c /path/to/repo "tuicr -w"
   ```

   (or `"tuicr -r <base>..HEAD"` / `"tuicr -r <base>..HEAD -w"` per the scope
   table). Adjust `-p <percent>` freely to suit the pane sizing you want.
   `-t "$TMUX_PANE"` is essential: it splits **your own pane's window**, not
   whichever window the user happens to be looking at (a plain
   `tmux split-window` targets the client's active pane). `$TMUX_PANE` is set
   in every pane tmux spawns; if it is ever empty, resolve your pane with
   `tmux display-message -p '#{pane_id}'` first (also via host_bash). Do
   **not** block on the split — return immediately; the whole review happens
   with you still interactive.

3. **Capture the slug** once the TUI creates its session: `tuicr review list
   --repo /path/to/repo`, entry with `"active": true`. The session appears a
   few seconds after launch — poll `tuicr review list` every few seconds
   (up to ~30 s) until it shows up. **Do not inspect tmux to check whether
   tuicr started** (no `capture-pane`, no `list-panes` hunting): those need
   host_bash approvals the user has not allowlisted and are never necessary —
   `tuicr review list` is the only supported check. If it stays empty after
   ~30 s, tell the user to look at the new pane; do not go looking yourself.

Do not pre-check the directory with `git rev-parse` beyond the scope detection
above — tuicr supports git and jj, and a jj workspace may have no `.git` at
all; let tuicr report a non-repository inside the pane.

The upstream blocking wrapper (`~/projects/tuicr/skills/tuicr/tuicr-wrapper.sh`)
is deliberately **not** used here: it only splits top/bottom and blocks its
caller until the TUI exits, which would freeze this agent for the whole review.

## The Review Loop

The user's flow after the pane is up:

1. **You post draft findings** into the session with `tuicr review add` (see
   [Add Agent Comments](#add-agent-comments)).
2. **Riff on verdicts.** The user reads the draft in the tuicr pane and talks
   to you about it. They may delete comments directly in the TUI, or ask you
   to: re-read with `tuicr review comments`, remove wrong ones with
   `tuicr review delete --session <slug> --comment-id <id>`, and re-add
   corrected findings. Note that `delete` only removes *local draft* comments.
3. **The user adds their own findings** from their nvim session. The same
   session serves both: tuicr polls the session file (~1 s) and merges
   external comments live, so their nvim-added comments show up in your next
   `tuicr review comments` read.
4. **Publishing is the user's job**, done in the TUI (export/submit). There is
   no publish command in the review CLI — never attempt to publish yourself.

## Reconstruct The Diff

To review a patch yourself, rebuild the diff the user sees. The slug's source
segment says which:

| Slug segment                                | Diff                          |
| ------------------------------------------- | ----------------------------- |
| `worktree/<head>`, `staged-and-unstaged/<head>` | `git diff HEAD`           |
| `staged/<head>`                             | `git diff --cached`           |
| `unstaged/<head>`                           | `git diff`                    |
| `commits/<base>..<head>`                    | `git diff <base>~1..<head>`   |
| `pr/<n>`                                    | `gh pr diff <n>`              |
| `pristine`                                  | none; every tracked file shown in full |

Range endpoints are inclusive and printed oldest-first, so `<base>` without
`~1` drops the first commit. Check the file count against the listing row's
`file_count`; a mismatch means every line number you derive will be wrong.

## Read User Comments

This is the main review loop for user-led review.

There is no push stream from tuicr to the agent. Read comments by running the
CLI on demand. After the user says comments are ready, or after the TUI exits,
run:

```bash
tuicr review comments --repo /path/to/repo --session <slug>
```

The command emits JSON. Each comment includes fields like `id`, `location`,
`path`, `start_line`, `end_line`, `side`, `comment_type`, `author`,
`lifecycle_state`, `content`.

Treat these comments as the user's review feedback:

- `issue`: blocking problem to fix first
- `suggestion`: consider implementing or explain why not
- `note`: answer or acknowledge
- `praise`: no action required

If you are waiting during an active review, poll this command about every 30
seconds and compare comment IDs with the previous result. Read immediately when
the user says comments are ready. Stop polling once the user says the review is
done or your tooling would block other work.

An empty result does not by itself mean the review didn't happen. On exit,
tuicr always prints a line like `tuicr-summary: reviewed 3/3 files, 0 comments
added` to stderr (visible in the pane's scrollback), and `tuicr review list`
reports the same `reviewed_count`/`file_count` for the session. If
`reviewed_count` equals `file_count`, zero comments is a legitimate "nothing to
flag" outcome — treat the review as complete, don't ask the user to confirm.
Only ask whether the user saved comments in the intended session when
`reviewed_count` is less than `file_count` or you can't find a
`tuicr-summary:` line at all.

## Add Agent Comments

Only add comments when the workflow allows it and, for agent-authored review,
after the user approves writing them into tuicr.

Defaults:

- Prefer line comments when a specific file and line are known.
- Use file comments for file-scoped feedback.
- Use review-level comments only for whole-review summaries.
- Use `--type issue` for problems by default; `suggestion`, `note` or `praise`
  when that better matches the intent.
- Pass `--username` (e.g. `"Claude"`) so agent comments are visually
  distinguishable.

Examples:

```bash
tuicr review add --repo /path/to/repo --session <slug> \
  --target-file src/main.rs \
  --line 42 \
  --side new \
  --type issue \
  --username "Claude" \
  "Handle the empty case here."
```

```bash
tuicr review add --session <slug> \
  --target-file src/main.rs \
  --type suggestion \
  --username "Claude" \
  "Consider splitting this file-level concern into a helper."
```

Omit `--target-file` for a review-level comment. Add `--end-line` for a range
comment. Use `--side old` for removed lines and `--side new` for added or
unchanged lines in the new file.

Then verify. A line outside the diff stores, prints back, and exits 0, but
never renders — invisible to the user, successful-looking to you. Re-read
`tuicr review comments` and check each `start_line` exists on the side you gave
(`new` for added or unchanged, `old` for removed). Check `author` to distinguish
your comments from the user's.

## tmux Tips

- Switch panes: `Ctrl-b` then arrow keys
- Close tuicr: type `:q`
- Resize panes: `Ctrl-b` then `Ctrl-arrow`
- Zoom pane: `Ctrl-b` then `z`

## Error Handling

| Situation | Action |
|-----------|--------|
| Multiple plausible active sessions | Ask which session slug to use |
| No active session | Inside tmux, open a vertical split yourself via host_bash: `tmux split-window -h -p 40 -t "$TMUX_PANE" -c <repo> "tuicr <scope>"` (non-blocking, see Start A Session); outside tmux, tell the user you are waiting for them to start `tuicr` |
| `tuicr` not installed | Tell the user to install tuicr |
| `review list` returns `[]` when a session is expected, or `review add` fails with "session not found" / "Operation not permitted" | The sandbox may be blocking tuicr's session store (`~/Library/Application Support/tuicr` on macOS, `~/.local/share/tuicr` on Linux — both belong in the permission config's `directories`). Rerun the command via host_bash; if host_bash also fails, tell the user the store path is not allowlisted |
| Not a repository | Ask for the correct repo directory |
| Comments are empty, but `reviewed_count` == `file_count` | Treat as a completed review with nothing to flag — don't ask |
| Comments are empty and `reviewed_count` < `file_count` | Confirm the selected session or ask the user to save/add comments |

## When Not To Use

- The user only wants raw `git diff` output.
- The user explicitly asks for a non-tuicr review workflow.
- The task is remote PR review and no tuicr PR session is involved.