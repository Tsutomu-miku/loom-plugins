import globals from "globals";

export default [
  { ignores: ["plugins/**/generated-*", "plugins/{channels,scheduler}/host.mjs", "plugins/channels/ui/entry.js"] },
  {
    files: ["**/*.{js,mjs}"],
    languageOptions: { globals: globals.nodeBuiltin },
    rules: { "no-undef": "error", "no-dupe-keys": "error" },
  },
  { files: ["**/ui/**", "src/channels/ui.js"], languageOptions: { globals: globals.browser } },
];
