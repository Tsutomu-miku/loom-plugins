import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const id = process.argv[2];
if (!id || !/^[a-z][a-z0-9-]{1,48}$/.test(id)) throw Error("Use npm run create:plugin -- <lowercase-id>");
const target = fileURLToPath(new URL("../plugins/" + id, import.meta.url));
const files = await Promise.all(
  ["entry.tsx", "style.css", "plugin.yaml"].map(async (file) => {
    const contents = await readFile(
      new URL("../packages/plugin-ui/template/" + file, import.meta.url),
      "utf8",
    );
    return [file, contents.replaceAll("__ID__", id)];
  }),
);
await mkdir(target);
await mkdir(join(target, "src"));
for (const [file, contents] of files)
  await writeFile(join(target, file === "plugin.yaml" ? "" : "src", file), contents, { flag: "wx" });
console.log("Created plugins/" + id + ". Run npm run build, then npm run typecheck.");
