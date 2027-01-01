/* global document, sessionStorage, getComputedStyle, innerWidth */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
const loom = resolve(process.argv[2] ?? "../loom");
const { createServer } = await import(pathToFileURL(join(loom, "control-plane/dist/api.js")));
const { chromium } = createRequire(join(loom, "package.json"))("playwright");
const cwd = await mkdtemp(join(tmpdir(), "loom-template-"));
const run = (...args) => execFileSync(process.execPath, args, { cwd, stdio: "pipe" });
const token = "local_template_fixture_admin";
let server, browser;
try {
  for (const name of ["scripts/create-plugin.mjs", "packages", "tsconfig.json"])
    await cp(name, join(cwd, name), { recursive: true });
  await symlink(resolve("node_modules"), join(cwd, "node_modules"), "junction");
  await mkdir(join(cwd, "plugins"));
  const id = "sample-page";
  const create = (name) => run("scripts/create-plugin.mjs", name);
  for (const invalid of ["a", "../escape", "bad name"]) assert.throws(() => create(invalid), /lowercase-id/);
  create(id);
  assert.throws(() => create(id), /EEXIST/);
  run("node_modules/typescript/bin/tsc", "--noEmit");
  run(
    "--input-type=module",
    "-e",
    `import {buildPlugin} from "./packages/plugin-ui/build.mjs"; await buildPlugin("${id}")`,
  );
  const profile = join(cwd, "profile.yaml");
  await writeFile(
    profile,
    JSON.stringify({
      api_version: "hub-profile/v1",
      name: "template-demo",
      plugins: [{ id, source: join(cwd, "plugins", id), enabled: true }],
    }),
  );
  server = createServer({
    data: cwd,
    profile,
    tools: join(loom, "control-plane/test/fixtures/tools"),
    web: join(loom, "web/dist"),
    mock: false,
    toolConfig: {},
    identities: [{ token, identity: { role: "human_admin", actor: "human:fixture" } }],
  });
  const origin = await server.listen({ host: "127.0.0.1", port: 0 });
  browser = await chromium.launch({ args: ["--no-proxy-server", "--disable-gpu"] });
  for (const width of [1440, 390])
    for (const colorScheme of ["dark", "light"]) {
      const page = await browser.newPage({
        viewport: { width, height: width === 390 ? 844 : 900 },
        colorScheme,
        reducedMotion: width === 390 ? "reduce" : "no-preference",
      });
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("console", (event) => {
        if (event.type() === "error") errors.push(event.text());
      });
      page.setDefaultTimeout(10000);
      await page.addInitScript((admin) => sessionStorage.setItem("nas-hub:token", admin), token);
      const css = Promise.withResolvers();
      await page.route("**/ui/style.css?*", async (route) => {
        await css.promise;
        await route.continue().catch(() => {});
      });
      try {
        await page.goto(origin + "/p/" + id, { waitUntil: "domcontentloaded" });
        const mount = page.locator("#content .plugin-mount");
        await mount.waitFor({ state: "attached" });
        assert.equal(await mount.getAttribute("data-ready"), "false");
        assert.equal(await mount.locator("h1").count(), 0);
        assert.equal(await mount.evaluate((el) => getComputedStyle(el).opacity), "0");
      } finally {
        css.resolve();
      }
      const ready = page.locator('#content .plugin-mount[data-ready="true"]');
      const action = ready.getByRole("button", { name: "检查运行记录" });
      await action.waitFor();
      assert.equal(await ready.getAttribute("data-plugin-theme"), colorScheme);
      assert.equal(
        await ready.evaluate((el) => getComputedStyle(el).getPropertyValue("--loom-ui-ready").trim()),
        "1",
      );
      assert.equal(
        await page.evaluate(() => getComputedStyle(document.body).getPropertyValue("--loom-ui-ready")),
        "",
      );
      assert.equal(await action.locator("svg").getAttribute("stroke-width"), "1.75");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.LOOM_SHOTS)
        await page.screenshot({
          animations: "disabled",
          path: join(process.env.LOOM_SHOTS, "template-" + width + "-" + colorScheme + ".png"),
        });
      await action.click();
      await page.getByText("最近有 0 条运行记录", { exact: true }).waitFor();
      assert.deepEqual(errors, []);
      await page.close();
      console.log(width, colorScheme, "scaffold, style gate, SDK and toast OK");
    }
} finally {
  await browser?.close();
  await server?.close();
  await rm(cwd, { recursive: true, force: true });
}
