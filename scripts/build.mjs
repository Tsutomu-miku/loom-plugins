import { copyFile, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";

for (const plugin of ["memory", "loom-bot", "mail-source"])
  await copyFile("src/context/external-text.mjs", `plugins/${plugin}/external-text.mjs`);

for (const plugin of ["ai-engines", "connectors", "docker-manager", "host-ops", "loom-bot", "mail-source",
  "memory", "nas-dashboard", "notification-center", "reverse-proxy", "scheduler", "subscriptions", "workflows"]) {
  await copyFile("src/ui/styles.js", `plugins/${plugin}/ui/generated-styles.js`);
}

for (const id of ["notification-center","memory","workflows","scheduler","reverse-proxy","connectors","mail-source","host-ops","ai-engines"])
  await copyFile("src/ui/patch.js", `plugins/${id}/ui/generated-patch.js`);

const shared = { bundle: true, format: "esm", metafile: true, legalComments: "none" };
const node = { platform: "node", target: "node24" };

async function writeNotices(plugin, bundles) {
  const packages = new Set();
  for (const { metafile } of bundles) {
    for (const path of Object.keys(metafile.inputs)) {
      const match = path.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//);
      if (match) packages.add(match[1]);
    }
  }
  const notices = [];
  for (const name of [...packages].sort()) {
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
  await writeFile(`plugins/${plugin}/THIRD_PARTY_NOTICES.txt`, notices.join("\n\n") + "\n");
}

const channelsHost = await build({ ...shared, ...node,
  entryPoints: ["src/channels/entry.mjs"], outfile: "plugins/channels/host.mjs" });
const channelsUi = await build({ ...shared, platform: "browser",
  entryPoints: ["src/channels/ui.js"], outfile: "plugins/channels/ui/entry.js" });
await writeNotices("channels", [channelsHost, channelsUi]);
await copyFile("src/channels/style.css", "plugins/channels/ui/style.css");

const schedulerHost = await build({ ...shared, ...node,
  entryPoints: ["src/scheduler/host.mjs"], outfile: "plugins/scheduler/host.mjs" });
await writeNotices("scheduler", [schedulerHost]);

const memoryYaml = await build({ ...shared, platform: "browser", minify: true,
  stdin: { contents: 'export { parseDocument, stringify } from "yaml";', sourcefile: "memory-yaml.mjs", resolveDir: "." },
  outfile: "plugins/memory/generated-yaml.mjs" });
await writeNotices("memory", [memoryYaml]);

await build({ ...shared, ...node, entryPoints: ["src/docker-manager/local.mjs"],
  outfile: "plugins/docker-manager/generated-local.mjs" });
