import { readdirSync, existsSync } from "node:fs";
import { buildPlugin } from "../packages/plugin-ui/build.mjs";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { parse } from "yaml";

const reactUI = (id) => existsSync(`plugins/${id}/src/entry.tsx`);
const hostBundles = new Map();

for (const plugin of ["memory", "loom-bot", "mail-source"])
  await copyFile("src/context/external-text.mjs", `plugins/${plugin}/external-text.mjs`);

for (const plugin of [
  "ai-engines",
  "connectors",
  "docker-manager",
  "host-ops",
  "loom-bot",
  "mail-source",
  "hyperos-backup",
  "memory",
  "nas-dashboard",
  "notification-center",
  "reverse-proxy",
  "scheduler",
  "subscriptions",
  "workflows",
]) {
  if (!reactUI(plugin)) await copyFile("src/ui/styles.js", `plugins/${plugin}/ui/generated-styles.js`);
}

for (const id of [
  "notification-center",
  "memory",
  "workflows",
  "scheduler",
  "reverse-proxy",
  "connectors",
  "mail-source",
  "host-ops",
  "ai-engines",
])
  if (!reactUI(id)) await copyFile("src/ui/patch.js", `plugins/${id}/ui/generated-patch.js`);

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
    for (const file of [
      "LICENSE",
      "LICENSE.md",
      "LICENSE.txt",
      "LICENCE",
      "license",
      "License",
      "license.md",
      "license.txt",
    ]) {
      license = await readFile(`node_modules/${name}/${file}`, "utf8").catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (license) break;
    }
    if (!license && ["agent-base", "https-proxy-agent"].includes(name)) {
      const readme = await readFile(`node_modules/${name}/README.md`, "utf8");
      license = readme.match(
        /\(The MIT License\)[\s\S]*?SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE\./,
      )?.[0];
    }
    if (!license) throw new Error("Missing license for " + name);
    notices.push(name + "\n\n" + license.trim().replace(/[ \t\r]+$/gm, ""));
  }
  if (bundles.some((b) => Object.keys(b.metafile.inputs).some((k) => k.startsWith("packages/plugin-ui/")))) {
    for (const [label, file] of [
      ["shadcn/ui", "packages/plugin-ui/LICENSE.md"],
      ["Tailwind CSS", "node_modules/tailwindcss/LICENSE"],
      ["tw-animate-css", "node_modules/tw-animate-css/LICENSE"],
    ])
      notices.push(label + "\n\n" + (await readFile(file, "utf8")).trim());
  }
  await writeFile(`plugins/${plugin}/THIRD_PARTY_NOTICES.txt`, notices.join("\n\n") + "\n");
}

// Keep the optional WebSocket SDK out of the startup path for other channels.
const feishuSdk = await build({
  ...shared,
  ...node,
  minify: true,
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url), __dirname = import.meta.dirname, __filename = import.meta.filename;',
  },
  stdin: {
    contents: 'export { WSClient, EventDispatcher } from "@larksuiteoapi/node-sdk";',
    resolveDir: process.cwd(),
  },
  outfile: "plugins/channels/generated-feishu.mjs",
});
const channelsHost = await build({
  ...shared,
  ...node,
  plugins: [
    {
      name: "feishu",
      setup(builder) {
        builder.onResolve({ filter: /^@larksuiteoapi\/node-sdk$/ }, () => ({
          path: "./generated-feishu.mjs",
          external: true,
        }));
      },
    },
  ],
  entryPoints: ["src/channels/entry.mjs"],
  outfile: "plugins/channels/host.mjs",
});
if (reactUI("channels")) hostBundles.set("channels", [channelsHost, feishuSdk]);
else {
  const channelsUi = await build({
    ...shared,
    platform: "browser",
    entryPoints: ["src/channels/ui.js"],
    outfile: "plugins/channels/ui/entry.js",
  });
  await writeNotices("channels", [channelsHost, channelsUi, feishuSdk]);
  await copyFile("src/channels/style.css", "plugins/channels/ui/style.css");
}

const schedulerHost = await build({
  ...shared,
  ...node,
  entryPoints: ["src/scheduler/host.mjs"],
  outfile: "plugins/scheduler/host.mjs",
});
hostBundles.set("scheduler", [schedulerHost]);

const memoryYaml = await build({
  ...shared,
  platform: "browser",
  minify: true,
  stdin: {
    contents: 'export { parseDocument, stringify } from "yaml";',
    sourcefile: "memory-yaml.mjs",
    resolveDir: ".",
  },
  outfile: "plugins/memory/generated-yaml.mjs",
});
hostBundles.set("memory", [memoryYaml]);

await build({
  ...shared,
  ...node,
  entryPoints: ["src/docker-manager/local.mjs"],
  outfile: "plugins/docker-manager/generated-local.mjs",
});
for (const id of readdirSync("plugins").sort()) {
  const bundles = hostBundles.get(id) ?? [];
  if (reactUI(id)) {
    const manifest = parse(await readFile(`plugins/${id}/plugin.yaml`, "utf8"));
    const { ui } = manifest;
    if (
      manifest.id !== id ||
      ui?.mode !== "module" ||
      ui.dir !== "dist" ||
      ui.entry !== "entry.js" ||
      (ui.styles && !ui.styles.includes("style.css"))
    )
      throw Error(id + ": expected module dist/entry.js and dist/style.css");
    const bundle = await buildPlugin(id);
    const exports = Object.values(bundle.metafile.outputs).flatMap((output) => output.exports);
    for (const slot of ui.slots) {
      const target =
        slot.export ??
        (["page", "result.renderer", "inspector.section", "topbar.widget"].includes(slot.slot)
          ? "mount"
          : undefined);
      if (target && !exports.includes(target)) throw Error(id + ": missing export " + target);
    }
    bundles.push(bundle);
  }
  if (bundles.length) await writeNotices(id, bundles);
}
