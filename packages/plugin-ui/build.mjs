import { execFileSync } from "node:child_process";
import { writeFile, readFile } from "node:fs/promises";
import { build } from "esbuild";
import postcss from "postcss";

export async function buildPlugin(id) {
  const dir = "plugins/" + id;
  const styles = new Set();
  // Loom owns document scroll and disallows inline styles. Keep Radix event
  // isolation and move its two constant viewport styles into the scoped sheet.
  const csp = {
    name: "loom-styles",
    setup(builder) {
      builder.onLoad(
        { filter: /@radix-ui\/react-(scroll-area|select)\/dist\/index\.mjs$/ },
        async ({ path }) => {
          const code = await readFile(path, "utf8");
          const contents = code.replace(
            /jsx\(\s*"style",\s*\{\s*dangerouslySetInnerHTML:\s*\{\s*__html:\s*`([^`]+)`\s*\},\s*nonce\s*\}\s*\)/g,
            (_, css) => {
              styles.add(css);
              return "null";
            },
          );
          if (contents === code) throw Error("Review Radix viewport CSS after dependency update");
          return { contents };
        },
      );
      builder.onLoad({ filter: /react-remove-scroll\/dist\/es\d+\/UI\.js$/ }, async ({ path }) => {
        const code = await readFile(path, "utf8");
        const contents = code.replace("removeScrollBar: true", "removeScrollBar: false");
        if (contents === code) throw Error("Review document scroll lock after dependency update");
        return { contents };
      });
    },
  };
  const bundle = await build({
    entryPoints: [dir + "/src/entry.tsx"],
    outfile: dir + "/dist/entry.js",
    plugins: [csp],
    bundle: true,
    format: "esm",
    minify: true,
    metafile: true,
    target: "es2022",
    supported: { "template-literal": false }, // Preserve vendor CSS whitespace as escapes in Git.
    legalComments: "eof",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  // No preflight, document selectors or global Tailwind property registrations.
  const css = execFileSync(process.execPath, ["node_modules/@tailwindcss/cli/dist/index.mjs", "-i", "-"], {
    encoding: "utf8",
    input: '@import "./packages/plugin-ui/theme.css";\n@source "./' + dir + '/src";',
  });
  const root = postcss.parse(css);
  root.walkAtRules("property", (r) => {
    r.remove();
  });
  root.walkAtRules("layer", (r) => {
    if (r.params === "properties") r.remove();
  });
  root.walkAtRules("keyframes", (r) => {
    r.params = id + "-" + r.params;
  });
  root.walkDecls("animation", (d) => {
    if (!d.value.startsWith("none"))
      d.value = id + "-" + d.value.replace("var(--tw-ease,ease)", "var(--ease-out)");
  });
  root.walkRules((r) => {
    if (r.selector === ":root, :host") r.selector = ":scope";
  });
  const source = await readFile(dir + "/src/style.css", "utf8");
  await writeFile(
    dir + "/dist/style.css",
    '@scope ([data-loom-plugin="' +
      id +
      '"]) {\n' +
      root.toString() +
      "\n" +
      [...styles].sort().join("\n") +
      "\n" +
      source +
      "\n}\n",
  );
  return bundle;
}
