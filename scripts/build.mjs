import { copyFile, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

const dir = "plugins/channels";
const shared = { bundle: true, format: "esm" };
await build({ ...shared, platform: "node", target: "node24",
  entryPoints: ["src/channels/entry.mjs"], outfile: dir + "/host.mjs" });
const browser = await build({ ...shared, platform: "browser", metafile: true, legalComments: "none",
  entryPoints: ["src/channels/ui.js"], outfile: dir + "/ui/entry.js" });
const packages = [...new Set(Object.keys(browser.metafile.inputs).flatMap(path => {
  const match = path.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//);
  return match ? [match[1]] : [];
}))].sort();
const notices = [];
for (const name of packages) {
  let license;
  for (const file of ["LICENSE", "LICENSE.md", "LICENSE.txt", "LICENCE", "license"]) {
    license = await readFile(`node_modules/${name}/${file}`, "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (license) break;
  }
  if (!license) throw new Error("Missing license for " + name);
  notices.push(name + "\n\n" + license.trim());
}
await writeFile(dir + "/THIRD_PARTY_NOTICES.txt", notices.join("\n\n") + "\n");
await copyFile("src/channels/style.css", dir + "/ui/style.css");
await build({ ...shared, platform: "node", target: "node24", minify: true, legalComments: "linked",
  entryPoints: ["src/scheduler/host.mjs"], outfile: "plugins/scheduler/host.mjs" });
const schedulerLicenses = await Promise.all([
  ["cron-parser", "node_modules/cron-parser/LICENSE"],
  ["Luxon", "node_modules/luxon/LICENSE.md"],
].map(async ([name, file]) => name + "\n\n" + (await readFile(file, "utf8")).trim()));
await writeFile("plugins/scheduler/THIRD_PARTY_NOTICES.txt", schedulerLicenses.join("\n\n") + "\n");
