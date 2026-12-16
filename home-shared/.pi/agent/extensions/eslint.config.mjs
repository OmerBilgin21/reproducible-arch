import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig([
  // Vendored from pi-ask-user (MIT); only ask-user/model-args.ts is our own code.
  globalIgnores(["ask-user/index.ts", "ask-user/tern.ts", "ask-user/settings.ts", "ask-user/single-select-layout.ts"]),
  // Vendored from pi's examples/extensions/subagent (pi 1.5.2).
  globalIgnores(["subagent/**"]),
  {
    files: ["**/*.ts"],
    extends: [js.configs.recommended, tseslint.configs.strictTypeChecked, tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-empty-function": "off",
    },
  },
]);
