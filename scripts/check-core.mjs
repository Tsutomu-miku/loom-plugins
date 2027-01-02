/* global document, sessionStorage, localStorage, getComputedStyle, innerWidth, requestAnimationFrame, window */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { fixtures } from "./core-fixtures.mjs";
import { fixtures as opsFixtures } from "./ops-fixtures.mjs";
import { exercise } from "./check-ops.mjs";
import { fixtures as moreFixtures, exerciseRemaining } from "./check-remaining.mjs";
const remaining = process.argv.includes("--remaining");
const operations = process.argv.includes("--ops");
const loom = resolve(process.argv.slice(2).find((arg) => !arg.startsWith("--")) || "../loom");
const { chromium } = createRequire(join(loom, "package.json"))("playwright");
const browser = await chromium.launch({
  executablePath: process.env.LOCAL_CHROMIUM,
  args: ["--disable-gpu", "--no-proxy-server"],
});
const ids = remaining
  ? Object.keys(moreFixtures())
  : operations
    ? ["scheduler", "workflows", "connectors", "reverse-proxy", "host-ops"]
    : ["nas-dashboard", "docker-manager", "loom-bot", "memory", "notification-center"];
const manifest = {
  profile: { name: "studio", title: "Studio" },
  revision: "demo",
  packs: [],
  plugins: ids.map((id) => {
    const p = parse(readFileSync("plugins/" + id + "/plugin.yaml", "utf8")),
      base = "/api/v1/p/" + id + "/ui/";
    return {
      ...p,
      enabled: true,
      status: "active",
      services: [],
      actions: [],
      ui: { ...p.ui, entry_url: base + p.ui.entry, style_urls: p.ui.styles.map((s) => base + s + "?v=demo") },
    };
  }),
};
const node = {
  id: "edge",
  kind: "remote",
  name: "Edge",
  status: "online",
  tags: [],
  pluginCount: 5,
  actionCount: 0,
};
async function check(id, width, colorScheme, remote = false, english = false) {
  const page = await browser.newPage({
    viewport: { width, height: width === 390 ? 844 : 960 },
    colorScheme,
    reducedMotion: width === 390 ? "reduce" : "no-preference",
  });
  const data = remaining ? moreFixtures() : operations ? opsFixtures() : fixtures(),
    errors = [],
    calls = [],
    writes = [],
    engine = Promise.withResolvers(),
    models = Promise.withResolvers(),
    session = Promise.withResolvers();
  const path = manifest.plugins.find((p) => p.id === id).ui.slots.find((s) => s.slot === "page").route;
  const gate = Promise.withResolvers();
  let slow = false,
    action,
    stream = false;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.setDefaultTimeout(8000);
  await page.addInitScript((en) => {
    sessionStorage.setItem("nas-hub:token", "fixture");
    if (en) localStorage.setItem("nas-hub:locale", "en");
    window.badFrames = 0;
    function frame() {
      for (const n of document.querySelectorAll(".plugin-mount[data-ready=true]"))
        if (n.childElementCount && !getComputedStyle(n).getPropertyValue("--loom-ui-ready").trim())
          window.badFrames++;
      requestAnimationFrame(frame);
    }
    frame();
  }, english);
  await page.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      p = url.pathname;
    if (url.hostname !== "localhost") return route.abort();
    if (req.resourceType() === "document")
      return route.fulfill({
        path: join(loom, "web/dist/index.html"),
        headers: { "content-security-policy": "style-src 'self'" },
      });
    if (p === "/health") return route.fulfill({ json: { ok: true } });
    if (!p.startsWith("/api/")) return route.fulfill({ path: join(loom, "web/dist", p) });
    if (p.endsWith("/catalog"))
      return route.fulfill({ json: [], headers: { "X-NasHub-Role": "human_admin" } });
    if (p.endsWith("/ui/manifest")) return route.fulfill({ json: manifest });
    if (p.endsWith("/nodes")) return route.fulfill({ json: remote ? [node] : [] });
    if (p.endsWith("/nodes/manifests"))
      return route.fulfill({
        json: remote ? [{ node_id: "edge", node_name: "Edge", ui_manifest: manifest }] : [],
      });
    if (p.endsWith("/invoke")) {
      action = req.postDataJSON();
      return route.fulfill({ json: { status: "succeeded", result: { ok: true, data: { items: [] } } } });
    }
    const match = p.match(/\/p\/([^/]+)\/(.+)/);
    if (!match) return route.fulfill({ json: [] });
    const [, plugin, key] = match;
    if (key.startsWith("ui/")) {
      if (key.endsWith(".css") && plugin === id) {
        slow = true;
        await gate.promise;
      }
      return route.fulfill({ path: resolve("plugins", plugin, "dist", key.slice(3)) });
    }
    calls.push(p + url.search);
    if (req.method() !== "GET") writes.push({ key, body: req.postDataJSON() });
    if (plugin === "loom-bot") {
      if (key === "sessions" && english) await session.promise;
      if (key === "engines") await engine.promise;
      if (key.endsWith("/models")) await models.promise;
      if (key.endsWith("/stream")) {
        stream = true;
        data[plugin].sessions.thread.messages.push({ role: "assistant", seq: 3, content: "回复完成" });
        return route.fulfill({
          contentType: "text/event-stream",
          body: 'data: {"type":"preview","text":"preview"}\n\ndata: {"type":"snapshot","text":"sample"}\n\ndata: {"type":"done"}\n\n',
        });
      }
    }
    if (plugin === "memory" && key === "page") {
      if (req.method() === "PUT") data.memory.page.content = req.postDataJSON().content;
      if (url.searchParams.get("path") === "wiki/operations/2.md")
        return route.fulfill({ json: data.memory.pages.pages[2] });
    }
    const value = data[plugin]?.[key];
    if (value === undefined && req.method() === "GET") errors.push("Unknown request " + p);
    return route.fulfill({ json: value ?? {} });
  });
  const mount = page.locator('#content .plugin-mount[data-loom-plugin="' + id + '"]');
  const button = (name) => mount.getByRole("button", { name, exact: true }).first();
  const ready = {
    "ai-engines": ".ae-engine",
    subscriptions: ".bill",
    "mail-source": ".mail-message",
    channels: ".channel",
    "hyperos-backup": ".hv-group",
    scheduler: ".scheduler-job",
    workflows: ".wf-card",
    connectors: ".con-card",
    "reverse-proxy": ".rp-app",
    "host-ops": ".ho-dir",
    "nas-dashboard": ".nas-series",
    "docker-manager": ".dm-container-row",
    "loom-bot": ".loom-bot-message-engine",
    memory: ".lm-wiki-body",
    "notification-center": ".nc-preview",
  };
  const checkWidth = async () => {
    const overflow = await mount.evaluate((n) =>
      [document.documentElement, n, n.closest("#content"), n.querySelector(".lm-page,.lm-workspace")]
        .filter((e) => e && e.scrollWidth > e.clientWidth + 1)
        .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
    );
    assert.deepEqual(overflow, [], id + " " + width + " overflow " + JSON.stringify(overflow));
    assert.equal(await page.evaluate(() => window.badFrames), 0);
    assert.deepEqual(errors, []);
  };
  try {
    await page.goto("http://localhost" + (remote ? "/n/edge" : "") + path, { waitUntil: "domcontentloaded" });
    await mount.waitFor({ state: "attached" });
    if (!remote) {
      await delay(150);
      assert.ok(slow);
      assert.equal(await mount.getAttribute("data-ready"), "false");
      assert.equal(await mount.evaluate((n) => getComputedStyle(n).opacity), "0");
    }
    gate.resolve();
    if (!english) {
      session.resolve();
      engine.resolve();
      models.resolve();
    }
    if (width === 390 && id === "loom-bot") await mount.locator(".loom-bot-session").first().click();
    if (english) {
      await mount.getByText("Loading conversations…").waitFor();
      assert.equal(await mount.getByText(/No conversations yet|Install an engine provider/).count(), 0);
      assert.ok(
        calls.some((s) => s.endsWith("sessions?thread=latest")) && calls.some((s) => s.endsWith("/engines")),
      );
      session.resolve();
    }
    await mount.locator(ready[id]).first().waitFor({ state: "visible" });
    if (english) {
      assert.equal(await mount.locator(".loom-bot-message-engine").innerText(), "dsh · prior-model");
      assert.ok(!calls.some((s) => s.endsWith("/models")));
      engine.resolve();
      await mount.getByText("WeChat · Codex", { exact: true }).waitFor();
      await mount.getByText("DSH · prior-model", { exact: true }).waitFor();
      await mount.getByText("Follow default (current: Codex)", { exact: true }).first().waitFor();
      await mount.getByText("Follow default (current: gpt-current)", { exact: true }).first().waitFor();
      assert.ok(calls.some((s) => s.endsWith("/engines/codex/models")));
      models.resolve();
    }
    await delay(250);
    assert.equal(await mount.getAttribute("data-plugin-theme"), colorScheme);
    if (remote) assert.ok(calls.some((s) => s.startsWith("/api/v1/nodes/edge/p/" + id + "/")));
    await checkWidth();
    if (process.env.LOOM_SHOTS && !english && !remote)
      await page.screenshot({
        animations: "disabled",
        path: join(process.env.LOOM_SHOTS, id + "-" + width + "-" + colorScheme + ".png"),
      });
    if (!english && !remote) {
      if (remaining) await exerciseRemaining({ id, button, mount, page, writes, checkWidth });
      if (operations) await exercise({ id, page, mount, width, button, writes, checkWidth, colorScheme });
      if (id === "nas-dashboard") {
        const chart = mount.locator(".nas-chart-surface").first();
        await chart.press("ArrowLeft");
        await chart.locator(".nas-tooltip").waitFor();
        await button("温度").click();
        await mount.locator(".nas-chart-threshold").waitFor({ state: "attached" });
        await button("1h").click();
        await mount.getByRole("tab", { name: "存储" }).click();
        await mount.locator(".nas-drive-table").waitFor();
        await checkWidth();
        await mount.getByRole("tab", { name: "趋势" }).click();
        await mount.locator(".nas-chart-card").nth(4).waitFor();
        await mount.getByRole("tab", { name: "设置" }).click();
        await button("添加服务").click();
        await mount.locator("[data-slot=portal] [role=dialog]").waitFor();
      }
      if (id === "docker-manager") {
        const search = mount.getByRole("searchbox");
        await search.fill("gateway");
        assert.equal(await mount.locator(".dm-container-row").count(), 1);
        await button("查看日志").click();
        await mount.getByText(/sample-log/).waitFor();
        await page.keyboard.press("Escape");
        await mount.locator(".dm-container-row").getByRole("button", { name: "停止", exact: true }).click();
        await mount.locator("[data-slot=portal] [role=alertdialog]").waitFor();
        assert.equal(action, undefined);
        await button("确认").click();
        await delay(150);
        assert.equal(action?.confirmed, true);
        assert.equal(action?.input.containerId, "demo0");
        await mount.getByRole("tab", { name: "镜像" }).click();
        await mount.getByText("studio/gateway", { exact: true }).waitFor();
      }
      if (id === "loom-bot") {
        await mount.locator("[data-approval-status=pending_approval]").waitFor();
        const box = mount.locator("textarea.lm-textarea");
        await box.fill("确认状态");
        await box.press("Enter");
        await mount.getByText("回复完成", { exact: true }).waitFor();
        assert.ok(stream);
        if (width === 390) await button("返回会话").click();
        await page.getByRole("button", { name: /渠道与/ }).click();
        await mount.getByText("backup.run", { exact: true }).waitFor();
        assert.ok(await mount.locator(".loom-bot-permissions [role=switch]").isDisabled());
      }
      if (id === "memory") {
        await button("编辑").click();
        await mount.locator("textarea").fill("Example edit");
        await button("情景日志").click();
        await mount.locator("[role=alertdialog]").waitFor();
        await mount.locator("[role=alertdialog]").getByText("取消").click();
        await button("保存").click();
        await mount.getByText("Example edit", { exact: true }).waitFor();
        assert.equal(writes.at(-1).body.expectedHash, "base");
        await button("检索测试").click();
        await mount.getByPlaceholder("关键词").fill("巡检");
        await mount.locator(".lm-wiki-link").first().click();
        await mount.getByRole("heading", { name: "存储巡检手册", exact: true }).waitFor();
      }
      if (id === "notification-center") {
        await mount.locator(".nc-preview").first().click();
        await button("标为已处理").click();
        await delay(150);
        assert.equal(writes.at(-1).body.status, "read");
        if (width === 390) await button("返回列表").click();
        await button("路由与规则").click();
        await button("添加规则").click();
        await mount.locator(".nc-rule").waitFor();
        await checkWidth();
        await button("外部入站").click();
        await button("新建 Webhook").click();
        await mount.locator("[data-slot=portal] [role=dialog]").waitFor();
      }
    }
    if (remote) {
      // Exercise the SDK's embedded mode independently of which pages are currently in Settings.
      const ui = manifest.plugins.find((p) => p.id === id).ui;
      await page.evaluate(
        async ({ id, ui }) => {
          const node = document.createElement("div");
          node.dataset.embedded = "true";
          node.className = "plugin-mount";
          document.getElementById("content").append(node);
          const owner = new AbortController();
          const mod = await import(ui.entry_url);
          const dispose = await mod[ui.slots.find((s) => s.slot === "page").export](node, {
            embedded: true,
            stylesManaged: true,
            locale: "zh",
            theme: "dark",
            signal: owner.signal,
            onThemeChange: () => () => {},
            onLocaleChange: () => () => {},
            apiFetch: (path) =>
              fetch("/api/v1/p/" + id + "/" + path.replace(/^\//, ""), { signal: owner.signal }).then((r) =>
                r.json(),
              ),
          });
          window.unmountEmbedded = () => {
            owner.abort();
            dispose();
            const empty = node.childElementCount === 0;
            node.remove();
            return empty;
          };
        },
        { id, ui },
      );
      const embedded = page.locator("#content .plugin-mount[data-embedded=true]");
      await embedded.locator(ready[id]).first().waitFor({ state: "attached" });
      assert.equal(await embedded.locator("h1.lm-title").count(), 0);
      assert.ok(await page.evaluate(() => window.unmountEmbedded()));
    }
    if (!remote && width === 1440 && colorScheme === "light" && id === "memory") {
      await page.locator(".nc-bell-trigger").click();
      await page.locator(".nc-bell-panel").waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".nas-pill").click();
      await page.locator("#content .nas-series").first().waitFor();
      await page.keyboard.press("Control+k");
      await page.getByText("打开 Docker 管理", { exact: true }).first().click();
      await page.locator("#content .dm-container-row").first().waitFor();
      await page.goto("http://localhost/inbox");
      await page.locator("#content .nc-preview").first().waitFor();
      await page.goto("http://localhost/p/docker-updates");
      await page.waitForURL("**/p/docker");
      await page.locator("#content .dm-container-row").first().waitFor();
      assert.equal(writes.length, 1);
      console.log("widgets, command, inbox, legacy redirect OK");
      assert.deepEqual(errors, []);
      return;
    }
    await checkWidth();
    console.log(
      id,
      width,
      colorScheme,
      remote ? "remote" : english ? "slow discovery" : "interactions",
      "OK",
    );
  } catch (e) {
    console.error(
      id,
      width,
      colorScheme,
      errors,
      calls.slice(-10),
      (await page.locator("body").innerText()).slice(-600),
    );
    throw e;
  } finally {
    gate.resolve();
    engine.resolve();
    models.resolve();
    session.resolve();
    await page.close();
  }
}
try {
  for (const width of [1440, 390])
    for (const theme of ["dark", "light"])
      for (const id of ids) if (!process.env.ONLY || process.env.ONLY === id) await check(id, width, theme);
  if (!process.env.ONLY) {
    if (!operations && !remaining) await check("loom-bot", 1440, "light", false, true);
    for (const id of ids) await check(id, 1440, "dark", true);
  }
} finally {
  await browser.close();
}
