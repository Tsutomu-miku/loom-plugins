import { copyFile } from "node:fs/promises";
import { build } from "esbuild";

for (const kind of ["weixin", "qq", "webhook"]) {
  const dir = "plugins/channel-" + kind;
  const shared = { bundle: true, format: "esm", define: { LOOM_CHANNEL_KIND: JSON.stringify(kind) } };
  await build({ ...shared, platform: "node", target: "node24",
    entryPoints: ["src/channels/entry.mjs"], outfile: dir + "/host.mjs" });
  await build({ ...shared, platform: "browser", minify: true, legalComments: "inline",
    entryPoints: ["src/channels/ui.js"], outfile: dir + "/ui/entry.js" });
  await copyFile("src/channels/style.css", dir + "/ui/style.css");
}
