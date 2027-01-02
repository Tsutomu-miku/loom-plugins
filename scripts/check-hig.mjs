import ts from "typescript";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { checkCss, checkScript } from "./hig.mjs";
const roots = readdirSync("plugins")
  .map((id) => join("plugins", id))
  .concat(process.argv.slice(2));
const findings = {};
for (const root of roots) {
  const id = basename(root),
    react = existsSync(join(root, "src/entry.tsx")),
    ui = join(root, "dist");
  if (!react || existsSync(join(root, "ui"))) throw Error("Expected React source without legacy UI: " + id);
  {
    for (const dir of ["packages/plugin-ui", join(root, "src")]) {
      for (const file of readdirSync(dir, { recursive: true }).filter((p) => /\.tsx?$/.test(p))) {
        const code = readFileSync(join(dir, file), "utf8");
        const js = ts.transpile(code, {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        });
        const errors = checkScript(js, file === "runtime.tsx");
        if (/innerHTML|<svg\b|[⌕＋✓﹀★←›→↗]/u.test(code))
          errors.push("use React components and Lucide icons");
        if (/<input\b[^>]*type=["']checkbox/.test(code)) errors.push("bare checkbox");
        if (file === "entry.tsx" && !/\bmountPlugin\(/.test(code)) errors.push("missing mountPlugin");
        if (errors.length) findings[join(dir, file)] = errors;
      }
    }
  }
  if (!existsSync(ui)) throw Error("Missing UI directory " + id);
  for (const required of ["entry.js", "style.css"])
    if (!existsSync(join(ui, required))) findings[id + "/" + required] = ["missing file"];
  for (const path of readdirSync(ui, { recursive: true }).filter((p) => /\.(?:css|[cm]?js)$/.test(p))) {
    if (path === "entry.js") continue; // Check authored TSX above, not bundled vendor internals.
    const text = readFileSync(join(ui, path), "utf8");
    const errors = path.endsWith(".css") ? checkCss(text, id) : checkScript(text, path === "entry.js");
    if (errors.length) findings[id + "/" + path] = errors;
  }
}
for (const [name, issues] of Object.entries(findings)) {
  for (const issue of issues) {
    console.error(name, issue);
    process.exitCode = 1;
  }
}
console.log("HIG", roots.length, "plugins,", Object.values(findings).flat().length, "findings");
