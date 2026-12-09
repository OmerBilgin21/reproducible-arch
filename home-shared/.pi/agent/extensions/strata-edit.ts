import { createEditToolDefinition, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";

// Qwen on Strata writes tool calls as XML. pi's edit takes `edits: [{oldText, newText}]`, which Qwen has to write as
// JSON inside a parameter; copying code with escaped quotes through that extra layer, in batched edits, it silently
// rewrites string literals ("command"|"path" -> "command":"path"). For Strata models, edit takes flat string
// parameters, one replacement per call. Matching, writing, diffs and rendering stay pi's built-in edit. Other models
// get the built-in definition unchanged.

const FLAT_PROVIDERS = new Set(["strata"]);

const flatParameters = Type.Object({
  path: Type.String({ description: "Path to the file to edit (relative or absolute)" }),
  oldText: Type.String({
    description:
      "Exact text to replace, copied from the file. It must match exactly (whitespace included) and be unique.",
  }),
  newText: Type.String({ description: "Replacement text." }),
});

type FlatInput = Static<typeof flatParameters>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEdits(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

// Models trained on the built-in shape may still send `edits`; a single replacement is taken as the flat call.
function prepareFlatArguments(args: unknown): FlatInput {
  if (!isRecord(args) || typeof args["oldText"] === "string") return args as FlatInput;
  const parsed = parseEdits(args["edits"]);
  const edits = isRecord(parsed) ? [parsed] : parsed;
  if (!Array.isArray(edits) || edits.length !== 1 || !isRecord(edits[0])) return args as FlatInput;
  return { path: args["path"], oldText: edits[0]["oldText"], newText: edits[0]["newText"] } as FlatInput;
}

export default function (pi: ExtensionAPI) {
  const builtin = createEditToolDefinition(process.cwd());
  type BuiltinArgs = Parameters<typeof builtin.execute>;

  // No renderers here: an override without them inherits the built-in edit's, which also read flat oldText/newText.
  const flat = {
    name: builtin.name,
    label: builtin.label,
    renderShell: "self" as const,
    constrainedSampling: { type: "json_schema" as const, strict: "prefer" as const },
    description:
      "Edit a single file by replacing one exact piece of text. oldText must match a unique region of the file exactly. For several changes, make several edit calls.",
    promptSnippet: "Make a precise file edit by replacing one exact piece of text",
    promptGuidelines: [
      "Use edit for targeted changes: one replacement per call; make several calls for several changes.",
      "Copy oldText from a fresh read of the lines you change, right before the edit. Keep it short and unique.",
      "Keep string literals in newText exactly as they are in the file unless the change is to that string.",
    ],
    parameters: flatParameters,
    prepareArguments: prepareFlatArguments,
    execute: (
      toolCallId: string,
      input: FlatInput,
      signal: BuiltinArgs[2],
      onUpdate: BuiltinArgs[3],
      ctx: BuiltinArgs[4],
    ) =>
      builtin.execute(
        toolCallId,
        { path: input.path, edits: [{ oldText: input.oldText, newText: input.newText }] },
        signal,
        onUpdate,
        ctx,
      ),
  };

  const apply = (ctx: ExtensionContext) => {
    if (ctx.model && FLAT_PROVIDERS.has(ctx.model.provider)) pi.registerTool(flat);
    else pi.registerTool(builtin);
  };

  pi.on("session_start", (_event, ctx) => {
    apply(ctx);
  });
  pi.on("model_select", (_event, ctx) => {
    apply(ctx);
  });
}
