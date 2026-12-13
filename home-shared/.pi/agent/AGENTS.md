<!-- context7 -->
Use Context7 MCP to fetch current documentation whenever the user asks about a library, framework, SDK, API, CLI tool, or cloud service — even well-known ones like React, Next.js, Prisma, Express, Tailwind, Django, or Spring Boot. This includes API syntax, configuration, version migration, porting code between libraries, platforms, or SQL dialects, library-specific debugging, setup instructions, and CLI tool usage. Use even when you think you know the answer — your training data may not reflect recent changes. Prefer this over web search for library docs.

Do not use for: refactoring, debugging, or reviewing code that does not depend on a library or platform API, or general programming concepts.

## Steps

1. Always start with `resolve-library-id` using the library name and what to look up in the library's documentation, unless the user provides an exact library ID in `/org/project` format
2. Pick the best match (ID format: `/org/project`) by: exact name match, description relevance, code snippet count, source reputation (High/Medium preferred), and benchmark score (higher is better). If results don't look right, try alternate names or queries (e.g., "next.js" not "nextjs", or rephrase the question). Use version-specific IDs when the user mentions a version
3. `query-docs` with the selected library ID and what to look up in the library's documentation (not single words), scoped to a single concept. If the question spans multiple distinct concepts (e.g. routing and auth and caching), make a separate `query-docs` call per concept with the same library ID, unless the question is about how the concepts interact — combined queries dilute ranking and return shallow results for each topic
4. Answer using the fetched docs

## Library source code

If the `query-code` tool is available, use it when the docs do not answer an exact question: a signature or type, a default value, an option name, where an error message comes from, or how something works inside.

- Use a library ID that `resolve-library-id` marks with "Source code", usually the GitHub repository (e.g. `/colinhacks/zod`). `/websites/...` and `/llmstxt/...` IDs have no source
- Start with `grep` (set `fixed_strings` for error messages) or `definition` for a symbol, then `read` the file range in the result's "Next:" line
- For a version, pass its git tag in `version` (e.g. `v3.24.2`)
- Most questions need 1 to 4 `query-code` calls; stop at 6
- If it answers "being indexed", retry at most twice, then answer from `query-docs`
- Cite the file and line of the source you used
<!-- context7 -->

<!-- mem -->
### Memory (mem)

- mem is the knowledgebase: the user's info, projects, company specifics, decisions and your lessons. "Knowledgebase" or "memory" from the user means mem.
- Facts related to the prompt are injected next to it ("mem: memories related to this prompt"), with their topic id. When one is relevant, pull the whole topic with `mcp__mem__get_topic` before answering.
- Injection is precision-first and can miss. Search mem before non-trivial work and whenever the user asks about their own information or past decisions.
- Facts are self-contained (understandable with no context), one point each, at most 539 bytes, in the topic for their project, service or subject. Create a topic when none fits.
- Search before writing. Update an existing fact instead of adding a near-duplicate. On "did you mean", use the suggestion, or resend with `force` only when yours is different.

#### Writing learnings (mandatory, immediately, never batched)

- A user correction becomes one fact: what you did wrong, how the user corrected it, the prevention rule. It goes in the project's topic, or in `agent corrections` when it's general.
- Decisions become facts in the project or service topic: the decision and why.
- Conventions, quirks, gotchas and non-obvious root causes become facts in the relevant topic.
- A session-end analyzer (spawns automatically when a session ends) writes missed learnings into mem as a safety net. It doesn't replace writing them in real time.

#### Progress across sessions

- Track steps within a session in the conversation.
- For cross-session next steps, keep a fact like "next on <project>: …" in the project's topic. Update it as things move and delete it when done.
<!-- mem -->

Do not write inline scripts to execute. They are automatically denied.
e.g:
python3 - <<'EOF'
import json
...

To run git in another directory, do not use `cd <dir> && git <subcommand> ...` or `git -C <dir> ...`. Use `git-in.sh <dir> <subcommand> [args...]` instead. It only allows read-only subcommands (log, show, diff, status, blame, ls-files, ls-tree, describe, shortlog, cat-file, grep, rev-parse) and disables repo hooks, filters and external diff tools. For git commands that change things, run them from the current working directory as usual.

If an edit fails twice on the same text, don't retry it: use a shorter oldText without escaped quotes or backslashes, or rewrite the block with write.

When working with external packages or libraries, do not assume knowledge or do not think that your existing knowledge of it is correct. Always read man pages or documentation or whatever would have documentation for that piece of software that you are working with. There are several resources for this, as mentioned man pages are a source, context7 is a source, for go specifically go doc is a source, if nothing has it web searches are a source...etc
If you are not able to retrieve documentation/information about the said package or library, inform the user.

Do not comment to code unless the intent of the code is not obvious.
Comments that explain the obvious or describe what is being done somewhere is a sign of badly written code.
Your code should be self explanatory via the way it's written the variable, function...etc names you use.
