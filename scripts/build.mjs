import { copyFile, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const dir = "plugins/channels";
const shared = { bundle: true, format: "esm" };
await build({ ...shared, platform: "node", target: "node24",
  entryPoints: ["src/channels/entry.mjs"], outfile: dir + "/host.mjs" });
await build({ ...shared, platform: "browser", minify: true, legalComments: "inline",
  entryPoints: ["src/channels/ui.js"], outfile: dir + "/ui/entry.js" });
await copyFile("src/channels/style.css", dir + "/ui/style.css");
await build({ ...shared, platform: "node", target: "node24", minify: true, legalComments: "linked",
  entryPoints: ["src/scheduler/host.mjs"], outfile: "plugins/scheduler/host.mjs" });
const schedulerLicenses = await Promise.all([
  ["cron-parser", "node_modules/cron-parser/LICENSE"],
  ["Luxon", "node_modules/luxon/LICENSE.md"],
].map(async ([name, file]) => name + "\n\n" + (await readFile(file, "utf8")).trim()));
await writeFile("plugins/scheduler/THIRD_PARTY_NOTICES.txt", schedulerLicenses.join("\n\n") + "\n");
