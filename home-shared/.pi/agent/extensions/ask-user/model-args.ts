export const MAX_QUESTIONS = 4;

export const EXAMPLE_SINGLE =
  '{"questions":[{"question":"Which database should we use?","context":"Short summary of what you found.","options":[{"title":"Postgres","description":"Shared, more ops"},{"title":"SQLite"}]}]}';

export const EXAMPLE_BATCH =
  '{"questions":[{"question":"Which logging backend?","options":[{"title":"Loki"},{"title":"Datadog"}]},{"question":"Ship the admin dashboard now?","options":[{"title":"Yes"},{"title":"Defer"}],"allowFreeform":false}]}';

export const CALL_SHAPE_HINT = `ask_user takes {"questions": [...]} with 1-${String(MAX_QUESTIONS)} question objects. Example: ${EXAMPLE_SINGLE}`;

const OPTION_TITLE_KEYS = ["title", "label", "text", "value", "name", "option"];
const QUESTION_KEYS = ["question", "context", "options", "allowMultiple", "allowFreeform"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonText(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (!text.startsWith("[") && !text.startsWith("{")) return value;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return value;
  }
}

function normalizeOption(option: unknown): unknown {
  if (typeof option === "string") return { title: option };
  if (!isRecord(option) || typeof option.title === "string") return option;
  const title = OPTION_TITLE_KEYS.map((key) => option[key]).find((v) => typeof v === "string" && v.trim() !== "");
  if (typeof title !== "string") return option;
  const description = option.description;
  return typeof description === "string" ? { title, description } : { title };
}

function normalizeQuestion(entry: unknown): unknown {
  const parsed = parseJsonText(entry);
  if (typeof parsed === "string") return { question: parsed };
  if (!isRecord(parsed)) return parsed;
  const options = parseJsonText(parsed.options);
  if (!Array.isArray(options)) return parsed;
  return { ...parsed, options: options.map(normalizeOption) };
}

const LEAKED_PARAMETER = /<parameter=([A-Za-z_]\w*)>/;
const LEAKED_CLOSERS = /(\s*<\/(parameter|function|tool_call)>)+\s*$/;

function parseLeakedValue(text: string): unknown {
  const value = text.replace(LEAKED_CLOSERS, "").trim();
  if (value === "true" || value === "false") return value === "true";
  return parseJsonText(value);
}

/**
 * Qwen writes calls as `<parameter=K>V</parameter>` XML. When it forgets a `</parameter>`, the server's parser
 * puts every following parameter into the previous value, e.g. options ending in "\n<parameter=question>\nWhich…?".
 * Split such values back into their parameters.
 */
function splitLeakedParameters(input: Record<string, unknown>): Record<string, unknown> {
  const out = { ...input };
  for (const [key, value] of Object.entries(input)) {
    if (typeof value !== "string" || !LEAKED_PARAMETER.test(value)) continue;
    const parts = value.split(LEAKED_PARAMETER);
    out[key] = parseLeakedValue(parts[0] ?? "");
    for (let i = 1; i + 1 < parts.length; i += 2) {
      const name = parts[i];
      if (name !== undefined && out[name] === undefined) out[name] = parseLeakedValue(parts[i + 1] ?? "");
    }
  }
  return out;
}

function pick(source: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
}

/**
 * Brings the shapes models actually send into the one shape the schema accepts: a top-level question
 * becomes questions[0], JSON-encoded strings are parsed, a lone question object is wrapped, and plain
 * strings or label/name/value options become { title }. Display preferences are dropped so the user's
 * ask-user.json settings always win. Anything still wrong is left for schema validation to report.
 */
export function prepareAskArguments(args: unknown): unknown {
  const parsed = parseJsonText(args);
  if (!isRecord(parsed)) return parsed;
  const input = splitLeakedParameters(parsed);

  let questions = parseJsonText(input.questions);
  if (isRecord(questions) || typeof questions === "string") questions = [questions];
  const fromTopLevel = questions === undefined && QUESTION_KEYS.some((key) => input[key] !== undefined);
  if (fromTopLevel) questions = [pick(input, QUESTION_KEYS)];
  if (!Array.isArray(questions)) return input;

  const heading = input.question;
  return {
    questions: questions.map(normalizeQuestion),
    ...(!fromTopLevel && questions.length > 1 && typeof heading === "string" ? { question: heading } : {}),
  };
}
