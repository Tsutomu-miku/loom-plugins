import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const host = process.argv[2];
if (!host) throw new Error("Usage: npm run check:styles -- ../loom/web/src");
const pluginRoot = resolve("plugins");
const sources = (root) =>
  (existsSync(root) ? readdirSync(root, { recursive: true }) : [])
    .filter((path) => /\.(?:css|[cm]?[jt]sx?)$/.test(path))
    .map((path) => join(root, path));
const css = (paths) => paths.filter((path) => path.endsWith(".css"));
const read = (file) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const declarations = (content) => [...content.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]);
const dynamicDeclarations = (content) =>
  [...content.matchAll(/setProperty\(\s*["'](--[\w-]+)["']/g)].map((match) => match[1]);
const hostFiles = sources(resolve(host));
const hostCss = css(hostFiles);
if (!hostCss.length) throw new Error("Loom web CSS was not found at " + host);
const tokens = new Set([
  ...hostCss.flatMap((file) => declarations(read(file))),
  ...hostFiles.filter((file) => !file.endsWith(".css")).flatMap((file) => dynamicDeclarations(read(file))),
]);
const issues = new Set();
let inspected = 0;

function check(file, available) {
  const content = read(file);
  const location = relative(process.cwd(), file);
  inspected++;
  for (const [match, token] of content.matchAll(/var\(\s*(--[\w-]+)\s*,?/g)) {
    if (!available.has(token) && !(match.endsWith(",") && /^--(?:radix|tw)-/.test(token)))
      issues.add(location + " references undefined " + token);
  }
  for (const [, property, value] of content.matchAll(
    /(?:^|[;{])\s*(animation|transition)(?:-timing-function)?\s*:\s*([^;}]+)/gm,
  )) {
    if (!/^none\b/.test(value) && !/var\(--(?:ease-out(?:-snappy)?|control-transition)\)/.test(value))
      issues.add(location + " uses " + property + " without a Loom ease-out token");
  }
}

for (const file of hostCss) check(file, tokens);
for (const plugin of readdirSync(pluginRoot, { withFileTypes: true })) {
  if (!plugin.isDirectory()) continue;
  const files = sources(join(pluginRoot, plugin.name, "dist"));
  const sheets = css(files);
  const names = new Set([
    ...tokens,
    ...sheets.flatMap((file) => declarations(read(file))),
    ...files.filter((file) => !file.endsWith(".css")).flatMap((file) => dynamicDeclarations(read(file))),
  ]);
  for (const file of sheets) {
    if (
      !read(file)
        .trimStart()
        .startsWith('@scope ([data-loom-plugin="' + plugin.name + '"]) {')
    )
      issues.add(relative(process.cwd(), file) + " needs the plugin's stylesheet scope");
    check(file, names);
  }
}
if (issues.size) {
  console.error([...issues].join("\n"));
  process.exitCode = 1;
} else console.log("Checked " + inspected + " host and plugin CSS files.");
