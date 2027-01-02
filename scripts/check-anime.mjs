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
  for (const [width, theme] of [
    [1440, "dark"],
    [1440, "light"],
    [390, "dark"],
    [390, "light"],
    [360, "dark"],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      reducedMotion: width === 360 ? "reduce" : "no-preference",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.setDefaultTimeout(6000);
    let writes = 0,
      covers = 0,
      attempts = 0;
    const slow = Promise.withResolvers();
    const corrections = [];
    const item = {
      id: 23,
      title: "示例新番",
      cover: "mock",
      day: "周一",
      updated: "2027-01-01",
      cn: [1],
      groups: [{ id: 1, name: "字幕组" }],
    };
    const rows = Array.from({ length: 75 }, (_, id) => ({
      id,
      episode: 1,
      title: "发布 " + id,
      publishedAt: "2027-01-01",
      rank: 1,
      subtitleGroupId: 1,
      subtitleGroupName: "字幕组",
    }));
    const rule = {
      wait: 6,
      minScore: 8,
      minVotes: 100,
      resolution: "1080p",
      preferredGroups: [],
      blockedGroups: [],
      excludeTypes: [],
      excludeTags: [],
    };
    const sub = {
      ...item,
      groups: [],
      groupNames: ["字幕组"],
      delivery: { state: "verified", message: "蜜柑已确认订阅 · 字幕组" },
      latest: { episode: 1, language: "简日双语", status: "selected" },
    };
    const data = {
      status: { mikan: "connected", bangumi: "offline", rule, progress: {} },
      following: { items: [], blocked: [] },
      browse_season: { items: [item] },
      get_detail: { ...item, rows, picks: [{ episode: 1, release: 1, status: "selected" }] },
      sync_mikan: { changes: [], conflicts: [] },
      preview_bangumi_rules: { matches: [], unchecked: 0 },
      group_coverage: { 1: 1 },
    };
    await page.route("**/*", async (r) => {
      const p = new URL(r.request().url()).pathname;
      if (p === "/")
        return r.fulfill({
          contentType: "text/html",
          headers: { "Content-Security-Policy": "style-src 'self'" },
          body: '<!doctype html><link rel="stylesheet" href="/styles.css"><div id="mount"></div>',
        });
      if (p === "/styles.css") return r.fulfill({ path: join(assets, style) });
      if (p.startsWith("/ui/")) {
        if (p.endsWith(".css")) await new Promise((resolve) => setTimeout(resolve, 250));
        return r.fulfill({
          path: fileURLToPath(new URL("../plugins/anime/dist/" + p.split("/").at(-1), import.meta.url)),
        });
      }
      if (p.startsWith("/poster/")) {
        covers++;
        return r.fulfill({
          contentType: "image/png",
          body: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            "base64",
          ),
        });
      }
      if (p === "/sync_mikan" && r.request().postDataJSON().direction === "chs") {
        const input = r.request().postDataJSON();
        if (input.revision) corrections.push(input);
        return r.fulfill({
          json: {
            revision: "preview",
            changes: [23, 24].map((id) => ({
              op: "chs",
              id,
              source: id === 23 ? "Bangumi" : "蜜柑",
              title: "示例" + id,
              groupNames: ["字幕组"],
            })),
            conflicts: [],
          },
        });
      }
      if (p === "/subscribe") {
        writes++;
        await slow.promise;
        data.following.items = [sub];
        data.get_detail.sub = sub;
        return r.fulfill({ json: sub });
      }
      if (p === "/search") {
        const title = r.request().postDataJSON().keyword;
        if (title === "旧") await new Promise((resolve) => setTimeout(resolve, 350));
        return r.fulfill({ json: { items: [{ ...item, title }] } });
      }
      if (p === "/get_detail") {
        attempts++;
        if (attempts === 1) await new Promise((resolve) => setTimeout(resolve, 450));
        if (attempts === 2) return r.fulfill({ json: { error: "测试读取失败" } });
      }
      if (!data[p.slice(1)]) throw Error("unexpected request " + p);
      return r.fulfill({ json: data[p.slice(1)] });
    });
    await page.goto("http://localhost/");
    await page.evaluate(async (theme) => {
      document.documentElement.dataset.theme = theme;
      const { mountPage } = await import("/ui/entry.js");
      const node = document.getElementById("mount");
      window.bad = 0;
      function frame() {
        if (node.firstChild && !window.getComputedStyle(node).getPropertyValue("--loom-ui-ready"))
          window.bad++;
        window.frame = window.requestAnimationFrame(frame);
      }
      frame();
      const request = (path, o, signal) =>
        fetch(path, { method: o?.method, body: JSON.stringify(o?.body), signal });
      window.dispose = await mountPage(node, {
        signal: new AbortController().signal,
        theme,
        onThemeChange: (fn) => {
          window.theme = (value) => {
            document.documentElement.dataset.theme = value;
            fn(value);
          };
          return () => delete window.theme;
        },
        toast: () => {},
        apiResponse: async (...args) => {
          const r = await request(...args);
          const x = args[0] === "/get_detail" ? await r.clone().json() : {};
          if (x.error) throw Error(x.error);
          return r;
        },
        apiFetch: async (...args) => (await request(...args)).json(),
      });
    }, theme);
    const tab = (i) => page.locator('nav [data-act="tab:' + i + '"]').click();
    const first = page.locator(".an-tile img.loaded").first();
    await first.waitFor();
    const url = await first.getAttribute("src");
    await page.getByText("最新发布", { exact: true }).click();
    await page.getByText("放送日历", { exact: true }).click();
    assert.equal(await first.getAttribute("src"), url);
    assert.equal(covers, 1);
    const next = theme === "light" ? "dark" : "light";
    await page.evaluate((next) => window.theme(next), next);
    assert.equal(await page.locator("#mount").getAttribute("data-plugin-theme"), next);
    const poster = page.locator(".an-poster").first();
    await Promise.all([page.waitForRequest("**/get_detail"), poster.click()]);
    await tab(1);
    await tab(0);
    await poster.click();
    await page.getByText("重试", { exact: true }).click();
    await page.locator("button.an-row").first().click();
    await page.getByText(/再显示/).click();
    assert.equal(await page.locator("[data-release]").count(), 75);
    assert.equal(await page.locator("[data-release][data-state=open]").count(), 1);
    await page.locator("[data-act=back]").click();
    const input = page.locator("#search input");
    for (const title of ["旧", "新"]) {
      await input.fill(title);
      await input.press("Enter");
    }
    await page.locator(".an-tile strong", { hasText: "新" }).waitFor();
    await page.waitForTimeout(400);
    assert.equal(await page.locator(".an-tile strong").innerText(), "新");
    await input.press("Escape");
    assert.equal(await input.inputValue(), "");
    const plus = page.locator(".an-plus").first();
    await plus.click();
    assert(await plus.isDisabled());
    await plus.evaluate((e) => e.click());
    await tab(4);
    await page.locator("#bind input").fill("draft");
    await page.getByText("写入蜜柑", { exact: true }).click();
    await page.getByText("没有待同步的变更").waitFor();
    slow.resolve();
    await page.waitForResponse("**/subscribe");
    assert.equal(await page.locator("#bind input").inputValue(), "draft");
    await page.getByText("核对简中订阅").click();
    await page.getByText("改为简中 0 部").waitFor();
    assert(await page.getByText("改为简中 0 部").isDisabled());
    await page.getByRole("switch", { name: "选择 示例23" }).click();
    await page.getByText("全选 2 部").click();
    await page.getByText("仅选 Bangumi 1 部").click();
    await page.getByText("改为简中 1 部").click();
    await page.getByRole("alertdialog").waitFor();
    assert.equal(corrections.length, 0);
    await page.getByRole("button", { name: "确认", exact: true }).click();
    await page.getByText("改为简中 1 部").waitFor({ state: "detached" });
    assert.deepEqual(corrections, [{ direction: "chs", revision: "preview", ids: [23] }]);
    assert.equal(writes, 1);
    await tab(1);
    await page.locator(".an-menu button").first().click();
    await page.locator("[data-slot=portal] [role=menuitem]").last().click();
    await page.locator("[data-slot=portal] [role=alertdialog]").waitFor();
    await page.keyboard.press("Escape");
    await tab(3);
    // Exercise the host's 44px touch targets without stretching the switch track.
    const toggle = page.getByRole("switch", { name: "自动加入在追" });
    await toggle.waitFor();
    const geometry = await toggle.evaluate((el) => {
      document.body.classList.add("workbench");
      try {
        const { width, height, left, top } = el.getBoundingClientRect();
        const hit = document.elementFromPoint(left + width / 2, top - 5);
        return [Math.round(width), Math.round(height), el.contains(hit)];
      } finally {
        document.body.classList.remove("workbench");
      }
    });
    assert.deepEqual(geometry, [38, 23, true]);
    await page.getByRole("combobox").click();
    await page.locator("[data-slot=portal] [role=option]").last().click();
    await tab(2);
    await page.getByText("查看本季开坑").click();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(
      await page.evaluate(() => {
        window.cancelAnimationFrame(window.frame);
        window.dispose();
        return window.bad;
      }),
      0,
    );
    assert.deepEqual(errors, []);
    console.log(
      width,
      theme,
      "CSP, delayed CSS, cached poster, theme, cancellation, paging, stale searches, write isolation, portals OK",
    );
    await page.close();
  }
} finally {
  await browser.close();
}
