---
name: atomic-commit
description: Use when asked to commit the current working-tree changes, or to commit atomically/by topic. Groups uncommitted changes into logically-cohesive commits on the current branch — one commit per purpose, not per file.
---

# Atomic Commit

Commit everything currently uncommitted to the **current branch**, split into commits that each serve a single purpose.

## Modes

The skill takes an optional argument: `default-branch`.

- **No argument (default mode):** committing to the repository's default branch is refused.
- **`default-branch` mode:** the user's personal repos commit straight to the default branch (no reviewer other than themselves). Do not refuse on the default branch; pass `--default-branch` to every commit call. Still report which branch you are on.

If the invocation includes `default-branch` (or the user explicitly asks for default-branch mode), use default-branch mode for the whole run.

## The script — the only path for git

Every git interaction in this skill goes through one script:

```
atomic-commit info                              # branch, default branch, on_default: yes/no/unknown
atomic-commit status                            # porcelain status, untracked files included
atomic-commit diff                              # unstaged diff, then staged diff
atomic-commit log [count]                       # oneline log, default 10
atomic-commit commit [--default-branch] "<message>" <path> [<path>...]
```

**Where to run it:** `info`, `status`, `diff` and `log` run in the normal sandboxed `bash`. `commit` must run with `host_bash`, because the sandbox keeps `.git` read-only and `git add` cannot take the index lock there. This is the one sanctioned git mutation through `host_bash`; nothing else goes through it.

**Never run bare `git` commands and never run `gh`.** No `git status`, no `git diff`, no `git log`, no `git branch`, no `gh repo view` — the script covers all of it. `atomic-commit commit` stages exactly the paths you name and commits exactly those paths, so a dirty index cannot contaminate a group. It refuses on the default branch (unless `--default-branch`), on empty, multi-line, over-90-character, conventional-commit-prefixed (`feat:`, `fix:`, `chore:`, …) or ticket-prefixed (`PHO-5739 …`) messages, and when the named paths stage nothing. There are no other flags — it cannot push, amend, or skip hooks. If the script refuses, read its message and fix the cause rather than reaching for raw git.

## Grouping rule

Atomicity comes from **intent**, not from size, file count, or area. One commit = one reason the change exists.

- **An area is not an intent.** Never group by layer, module, or location ("the persistence layer", "frontend changes", "config stuff"). If you cannot write the subject as one concrete action, you are grouping by area — split. `add persistence layer` is not a commit; `configure persistence db`, `add migration setup`, and `implement new repository` are three.
- **When in doubt, split.** A small coherent commit is easier to review, revert, and bisect than a bundle. Bundling is the failure mode, not splitting: two changes can be separate commits and still each be reviewable on their own.
- A commit may touch 1 file or 20 — if they all serve the same single purpose, they belong together. A purpose that spans files and layers (a new endpoint and its route registration) is one commit; three purposes in the same layer are three commits.
- A single file may serve two purposes; that is fine, put it in whichever commit it mostly belongs to. **Do not** split hunks within a file, do not use `git add -p`, do not stage partial files. No surgical work.
- The one real merge case: a change and the test that exists only because of it (bugfix + its regression test, new behavior + its test). Those share one intent.

Split test before committing a group: can you state its purpose in one short subject with one verb phrase? If the subject needs an "and" joining two unrelated actions, or you feel the need to say "various" or name a layer, split it.

## Steps

1. **Branch gate — do this first, before anything else.** Run `atomic-commit info`.

   - In default mode: if `on_default: yes`, stop. Do not commit anything. There is no permission to ask for. Report and end the skill:

     > On `<branch>`, which is this repository's default branch. Not committing. Move these changes to a feature branch first.

     Then stop. Nothing else in this skill runs.
   - In default-branch mode: never stop here. Note the branch and continue.

2. **Survey.** Run `atomic-commit status` and `atomic-commit diff` to see everything uncommitted, including untracked files. Read enough of the diff to understand *why* each change exists.

3. **Plan the groups.** Assign every changed file to exactly one group, one group per distinct intent — apply the grouping rule and its split test, and expect more groups than feels natural. Show the user the plan as a short list (group → files → intended message) before committing.

4. **Commit each group in turn** — one `host_bash` call per group:

   ```
   atomic-commit commit "<message>" <path> [<path>...]
   ```

   In default-branch mode, add `--default-branch` to every call:

   ```
   atomic-commit commit --default-branch "<message>" <path> [<path>...]
   ```

5. **Verify.** End with `atomic-commit status` (should be clean or only intentionally-left files) and `atomic-commit log <count>` showing the new commits. Report what was committed.

## Commit message style

**Write plainly. No literary flourish of any kind.** No metaphors, no dramatic framing, no "elegantly", "gracefully", "seamlessly", "robust", "comprehensive", "properly". No selling the change. State the mechanics and stop. If a sentence would sound at home in a blog post, delete it.

**Be short.** The shortest message that identifies the change is the correct one. Real examples from this codebase: `add util`, `use new func`, `bump microservice`, `remove console debugs to not disrupt tests`, `use format date`. Do not pad a small change into a big sentence.

**One line, at most 90 characters. No body.** Never write a description, a second paragraph, or an explanation under the subject, however substantial the change. If the reasoning feels important, fold the short form of it into the subject or leave it out. The script rejects multi-line messages, anything over 90 characters, conventional-commit prefixes, and ticket-id prefixes.

### Subject line

- lowercase throughout, imperative verb first, no trailing period
- **no** conventional-commit prefixes — never `feat:`, `fix:`, `chore:`, `refactor:` (the script refuses them)
- **never prefix with a ticket id.** No `PHO-5739`, no `SALE-2403`, no `SALE-000`. Such prefixes exist in the history but they were written by AI or came from squashed PR titles — they are not the user's style. The branch name already carries the ticket. (The script refuses them.)
- domain language, not type-system language. Say what the code does, not that a class or interface changed.
- identifiers inline in their real casing when they sharpen the message: `implement exponentialBackoff to read only calls of google api`
- everyday abbreviations are fine: dto, impl, func, cli, dlq, api
- joining two related changes with "and" is idiomatic here: `reject duplicate single instance document types and compose document add with delete`
- stating the reasoning inline is also idiomatic when it is short: `no need to guard by type on deletion as if we can match the id we delete is good enough`

Real subjects, for calibration:

```
enforce order document rules only on the documents a patch changes
move dto to shared model
set and remove order documents inside a locked transaction
validate documents through one validator per entity
make archimedes strategy respect the sent enforced bracket
skip order document removal when the deleted file is not the current one
improve jest setup to avoid memory issues
```

Wrong shapes:

```
feat: Add email validation          -> prefix, capital
PHO-5739 add email validation       -> ticket prefix, never
Update UserService class            -> capital, says "class", says nothing
Introduce a robust and elegant      -> adjectives, selling
  validation layer
fix stuff                           -> says nothing
```

## Reporting back

Be concise in the chat too. When done, list the commits as `<short sha> <subject>` and one line on anything intentionally left uncommitted. No preamble, no recap of the grouping rationale, no summary table, no closing offer of further help. If nothing went wrong, the report is a few lines.

## Constraints

- **Never commit to the default branch — except in default-branch mode**, where it is the normal case. In default mode: not with a warning, not with confirmation, not "just this once", not if the user asks again in the same breath. If you are on it, the answer is no — report it and stop. The fix is always a feature branch, and creating that branch is the user's call, not yours.
- Commit to the current branch as-is — do not create, switch, or rebase branches.
- Never `git push` — the script cannot do it, and neither can you. Not even if asked; pushing is a separate, explicit task.
- Never `git reset --hard`, `git checkout --`, `git stash`, or otherwise discard uncommitted work.
- Do not amend or rewrite existing commits unless asked.
- Do not combine `cd` with any command in one Bash call — `cd` first, then run the next command separately.
- Leave secrets, `.env` files, and credentials uncommitted; flag them to the user instead.
- If the working tree is clean, say so and stop.