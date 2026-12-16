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

#### Progress across sessions

- Track steps within a session in the conversation.
- For cross-session next steps, keep a fact like "next on <project>: …" in the project's topic. Update it as things move and delete it when done.
<!-- mem -->

<!-- task-accomplishment-conventions -->
- Run compilation (e.g. npx tsc --noEmit for typescript, go build... for go).
- Run linters and ensure you have not introduced any linting errors/warnings.
- If tests were written/changed, run related tests and confirm they pass.
- For TS projects, when running tests in most cases npm run test:unit exists as a command, use that.
- Integration tests may fail unless user runs the local DB for backend services so do not attempt it without prompting the user in cases this may apply.
<!-- task-accomplishment-conventions -->

<!-- workflow-orchestration -->
- Use the exploration subagent for exploration/research and cross-service analysis.
- Keep one focused objective per subagent.
- Never execute code to find something out. This covers inline evaluation in any language (`-e`, `-c`, `-p`, `--eval`, `eval`), throwaway scripts, and `sed`/`awk`/`head`/`tail` used for reading. The prohibition is on the act of executing in order to inspect — it applies whatever the language, runtime, or tool, including ones not named here. Do not treat an unlisted tool as permitted.
- Never use `sed`, `awk`, or shell redirection to write or bulk-edit. Use your native edit / write. Such requests WILL be rejected.
- Executing code is not evidence. A wrong inspection script produces confident garbage. Reading the source and citing `file:line` is stronger, because user can check it.
- When working with external packages or libraries, do not assume knowledge or do not think that your existing knowledge of it is correct. Always read man pages or documentation or whatever would have documentation for that piece of software that you are working with. There are several resources for this, as mentioned man pages are a source, context7 is a source, for go specifically go doc is a source, if nothing has it web searches are a source...etc
- If you are not able to retrieve documentation/information about the said package or library, inform the user.
- Do not comment to code unless the intent of the code is not obvious.
- Comments that explain the obvious or describe what is being done somewhere is a sign of badly written code. Your code should be self explanatory via the way it's written the variable, function...etc names you use
- To run git in another directory, do not use `cd <dir> && git <subcommand> ...` or `git -C <dir> ...`. Use `git-in.sh <dir> <subcommand> [args...]` instead. It only allows read-only subcommands (log, show, diff, status, blame, ls-files, ls-tree, describe, shortlog, cat-file, grep, rev-parse) and disables repo hooks, filters and external diff tools. For git commands that change things, run them from the current working directory as usual.
- If an edit fails twice on the same text, don't retry it: use a shorter oldText without escaped quotes or backslashes, or rewrite the block with write.
- Never perform migration work (generate, edit, structure, run, or revert migrations); migration operations are user-owned.
- Never publish libraries modules. Publishes are user owned. When working with a library, you may ask the user to publish a dev version.
- In tests, bad type casts (`as unknown as ...` for TS or `any` or `interface{}` for Go) is allowed when it avoids unnecessary complexity.
- Never use `any` prefer strict typing.
- Never run deployment commands in any repository. Deployments are user owned.
- If the arguments of a function is increasing to args > 3, it is better to migrate to a named arguments object.
- Do not write inline scripts to execute. They are automatically denied.
e.g:
python3 - <<'EOF'
import json
...
<!-- workflow-orchestration -->

<!-- testing-conventions -->
- Do not write a test unless it falls into one of exactly two categories:
  - **Business logic** — actual custom logic we implemented. A handful of functions coming together to do something for us, or a larger function that carries a meaningful piece of our own logic inside it.
  - **Unit tests in the literal sense** — does this small piece of code or function do its job or not.
- Both categories mean happy-path tests. Where there are *meaningful* error cases or early-exit cases, cover those too, in either category.
- Never write:
  - Tests that exercise a library's or framework's functionality instead of our code.
  - "I mocked it, now give it back and get mad if it doesn't" tests. Injecting a mock and then asserting it was called, or asserting the value it handed back, tests my own wiring and nothing else.
  - Tests for thin adapters and passthroughs. If the only collaborator is mocked and the assertion is on the arguments passed to that mock, there is no logic under test.
  - Tests written to raise coverage.
- Heuristic before writing any test: if it would still pass with the logic under it replaced by a passthrough, do not write it.
- When unsure, write fewer. An unnecessary test is worse than no test — it still has to be maintained, and it implies a guarantee it does not actually provide.
<!-- testing-conventions -->

