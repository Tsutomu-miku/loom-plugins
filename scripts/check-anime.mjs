/* global window, document, innerWidth */
// node scripts/check-anime.mjs [path to built Loom checkout]
// Fully isolated: no credentials or real account/network requests.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const loom = resolve(process.argv[2] || fileURLToPath(new URL("../../loom", import.meta.url)));
const { chromium } = createRequire(join(loom, "package.json"))("playwright");
const assets = join(loom, "web/dist/assets");
const style = readdirSync(assets).find((x) => /^styles-.*\.css$/.test(x));
const browser = await chromium.launch({ args: ["--no-proxy-server", "--disable-gpu"] });
try {
  for (const width of [1120, 360]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(5000);
    await page.route("**/*", (r) => {
      const p = new URL(r.request().url()).pathname;
      if (p === "/")
        return r.fulfill({
          contentType: "text/html",
          body: '<!doctype html><link rel="stylesheet" href="/styles.css"><div id="mount"></div>',
        });
      if (p === "/styles.css") return r.fulfill({ path: join(assets, style) });
      if (p.startsWith("/ui/"))
        return r.fulfill({ path: fileURLToPath(new URL("../plugins/anime" + p, import.meta.url)) });
      return r.abort();
    });
    await page.goto("http://localhost/");
    await page.evaluate(async () => {
      const { mountPage } = await import("/ui/entry.js");
      const item = { id: 23, title: "示例新番", day: "周一", type: "TV", following: false };
      const rows = Array.from({ length: 75 }, (_, id) => ({
        id,
        episode: 1,
        title: "发布 " + id,
        publishedAt: "2027-01-01",
        rank: 1,
        subtitleGroupName: "字幕组",
      }));
      const detail = { ...item, groups: [], rows, picks: [{ episode: 1, release: 1, status: "selected" }] };
      const fixture = {
        "/status": { rule: { wait: 6, minScore: 8, minVotes: 100 }, mikan: "connected" },
        "/browse_season": { items: [item], year: 2027, season: "winter" },
        "/following": { items: [], blocked: [] },
        "/get_detail": detail,
        "/sync_mikan": { changes: [], conflicts: [] },
      };
      window.tasks = [];
      window.pauseDetail = true;
      window.dispose = mountPage(document.getElementById("mount"), {
        apiResponse: async (path, options, signal) => {
          // Deliberately resolve even after abort to exercise the stale-response guard.
          if ((path === "/get_detail" && window.pauseDetail) || path === "/search")
            return new Promise((resolve, reject) =>
              window.tasks.push({
                signal,
                done: () =>
                  resolve(
                    Response.json(fixture[path] ?? { items: [{ ...item, title: options.body.keyword }] }),
                  ),
                fail: () => reject(Error("读取失败")),
              }),
            );
          return Response.json(fixture[path]);
        },
        apiFetch: async (path) => {
          if (path !== "/subscribe") throw Error("unexpected write " + path);
          return new Promise((resolve) => {
            window.posted = (window.posted || 0) + 1;
            window.finish = () => resolve({ ...item, groups: [], delivery: { message: "已确认" } });
          });
        },
      });
    });
    const action = (k) => page.locator('[data-act="' + k + '"]').first();
    const tab = (n) => page.locator('nav [data-act="tab:' + n + '"]').click();
    const run = (i, method = "done") => page.evaluate(([i, m]) => window.tasks[i][m](), [i, method]);
    await action("open:23").click();
    await page.locator("#show-detail h1", { hasText: "示例新番" }).waitFor();
    await tab(1);
    await action("scope:1").click();
    assert(await page.evaluate(() => window.tasks[0].signal.aborted));
    await run(0);
    assert.equal(await page.locator("nav .is-active").innerText(), "在追");
    await tab(0);
    await action("open:23").click();
    await run(1, "fail");
    await action("try").click();
    await run(2);
    await page.locator("#compare details").first().waitFor();
    assert.equal(await page.locator("#compare details").count(), 50);
    await page.locator("#compare summary").first().click();
    await action("more").click();
    assert.equal(await page.locator("#compare details").count(), 75);
    assert.equal(await page.locator("#compare details[open]").count(), 1);
    await action("back").click();
    await action("open:23").click();
    await page.locator("#compare details").first().waitFor();
    await page.locator("#prefs input").fill("5");
    await run(3);
    await page.locator("#read-note").waitFor({ state: "hidden" });
    assert.equal(await page.locator("#prefs input").inputValue(), "5");
    await action("back").click();
    const input = page.locator("#search input");
    const search = async (text) => {
      await input.fill(text);
      await input.press("Enter");
    };
    await search("慢");
    await action("cancel").click();
    await search("旧");
    await search("新");
    await run(6);
    await run(5);
    await run(4);
    await page.locator(".an-tile strong", { hasText: "新" }).first().waitFor();
    assert(await input.evaluate((e) => e === document.activeElement));
    await action("follow:23").click();
    assert(await action("follow:23").isDisabled());
    await page.evaluate(() => document.querySelector(".an-plus").click());
    await tab(4);
    await page.locator("#bind input").fill("fixture");
    await action("sync:push").click();
    await page.getByText("没有待同步的变更").waitFor();
    assert.equal(await page.locator("#bind input").inputValue(), "fixture");
    await page.evaluate(() => window.finish());
    await page.getByText("已确认", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.posted), 1);
    assert.equal(await page.locator("nav .is-active").innerText(), "账号与同步");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await tab(0);
    const keyword = page.locator("#search input");
    await keyword.fill("测试");
    await keyword.press("Escape");
    assert.equal(await keyword.inputValue(), "");
    assert.equal(await page.locator('#search [data-act="reset"]').isVisible(), false);
    await page.locator('select[name="filter"]').selectOption("1");
    await page.locator(".an-tile").waitFor();
    assert.equal(await page.locator('.an-plus svg[viewBox="0 0 24 24"]').count(), 1);
    assert.equal(await page.locator(".an-frame .an-plus").count(), 1);
    assert.equal(
      await page
        .locator(".an-cover")
        .first()
        .evaluate((el) => window.getComputedStyle(el).aspectRatio),
      "3 / 4",
    );
    await page.evaluate(() => window.dispose());
    assert.deepEqual(errors, []);
    console.log(width, "slow navigation, retry, paging, stale searches, single write, account draft OK");
    await page.close();
  }
} finally {
  await browser.close();
}
