import tseslint from "typescript-eslint";
import globals from "globals";

export default [
  ...tseslint.configs.recommended.map((config) => ({ ...config, files: ["**/*.ts", "**/*.tsx"] })),
  {
    ignores: ["plugins/**/dist/**", "plugins/**/generated-*", "plugins/{channels,scheduler}/host.mjs"],
  },
  {
    files: ["**/*.{js,mjs}"],
    languageOptions: { globals: globals.nodeBuiltin },
    rules: { "no-undef": "error", "no-dupe-keys": "error" },
  },
];
