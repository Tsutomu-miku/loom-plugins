import http from "node:http";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const loom = resolve(process.argv[2] || "../loom");
const { createServer } = await import(pathToFileURL(join(loom, "control-plane/dist/api.js")));
const { chromium } = createRequire(join(loom, "package.json"))("playwright");
const token = "local_fixture_browser_approval_123456";
const data = await mkdtemp(join(tmpdir(), "loom-shell-browser-"));
const plugins = [];
let server, browser;
try {
  for (const id of ["scheduler", "workflows", "channels", "notification-center", "ai-engines", "loom-bot"]) {
    const source = join(data, id);
    await cp(resolve("plugins", id), source, { recursive: true });
    plugins.push({ id, source, enabled: true });
  }
  // The fixture never launches Codex or contacts an external channel.
  await writeFile(
    join(data, "ai-engines/host.mjs"),
    `export function apply(ctx){ctx.registerEngine({
id:'codex',name:'Codex',supportsResume:true,listModels:async()=>[],getStatus:()=>({status:"ready"}),
async run(req){
 req.onProgress?.({phase:"start",tool:"fixture_tool"});
 req.onPreview?.("streamed ");req.onPreview?.("fixture");
 const ok=await req.onCommandApproval?.({command:"echo '<strong>no html</strong>'",cwd:'/fixture'},req.signal)
 return {ok:true,text:ok?'accepted-fixture':ok===false?'rejected-fixture':'ordinary-fixture',nativeSessionId:'test-session'}
}
})}`,
  );
  const profile = join(data, "profile.yaml");
  await writeFile(
    profile,
    JSON.stringify({
      api_version: "hub-profile/v1",
      name: "web-shell",
      plugins,
    }),
  );
  server = createServer({
    data,
    profile,
    tools: join(loom, "control-plane/test/fixtures/tools"),
    web: join(loom, "web/dist"),
    mock: false,
    toolConfig: {},
    identities: [{ token, identity: { role: "human_admin", actor: "human:test" } }],
  });
  const origin = await server.listen({ host: "127.0.0.1", port: 0 });
  const headers = { Authorization: "Bearer " + token };
  const ui = await (await fetch(origin + "/api/v1/ui/manifest", { headers })).json();

  assert.ok(plugins.every((p) => ui.plugins.some((row) => row.id === p.id)));
  browser = await chromium.launch({
    args: ["--no-proxy-server", "--disable-gpu"],
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(25000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname);
  });
  await page.addInitScript((token) => sessionStorage.setItem("nas-hub:token", token), token);
  // Persist a send-only fixture, never contact Feishu.
  await page.goto(origin + "/p/channels");
  await page.getByRole("button", { name: /^(飞书|Feishu)$/ }).click();
  await page.getByRole("button", { name: "添加渠道" }).first().click();
  const channelForm = page.locator("[data-slot=portal] [role=dialog] form");
  await channelForm.locator('[name="name"]').fill("Feishu fixture");
  await channelForm.locator('[name="appId"]').fill("cli_0123456789abcdef");
  await channelForm.locator('[name="appSecret"]').fill("fixture-private");
  await channelForm.locator('[name="target"]').fill("ou_example");
  await channelForm.getByRole("switch", { name: "入站接收" }).click();
  await channelForm.locator('button[type="submit"]').click();
  await page.getByText("Feishu fixture", { exact: true }).waitFor();
  await page.getByRole("button", { name: "编辑" }).first().click();
  assert.equal(await channelForm.locator('[name="appSecret"]').inputValue(), "");
  await page.keyboard.press("Escape");
  const saved = await (await fetch(origin + "/api/v1/p/channels/feishu/settings", { headers })).json();
  assert.ok(!JSON.stringify(saved).includes("fixture-private"));
  assert.equal(saved.channels[0].receive, false);
  assert.equal(saved.channels[0].ready, true);
  console.log("Feishu channel form pass");
  await page.goto(origin + "/overview");
  const shortcut = page.locator(".overview-ask button[type=button]").first();
  const draft = await shortcut.innerText();
  await shortcut.click();
  await page.waitForFunction(
    (text) => globalThis.document.querySelector(".loom-bot-composer textarea")?.value === text,
    draft,
  );
  assert.equal(await page.locator(".loom-bot-message").count(), 0);
  await page.goto(origin + "/p/loom-bot");
  await page.getByRole("button", { name: "新建对话" }).first().click();
  const box = page.locator(".loom-bot-composer [role=switch]");
  await page.locator(".loom-bot-session-bar [aria-haspopup=menu]").click();
  await page.getByRole("menuitem", { name: "重命名" }).click();
  const rename = page.locator("[role=dialog] input[name=title]");
  await rename.fill("Renamed fixture");
  await rename.press("Enter");
  await page.locator(".loom-bot-session strong").filter({ hasText: "Renamed fixture" }).first().waitFor();
  if (!(await box.isChecked())) await box.click();
  await page.reload();
  await box.waitFor();
  assert.equal(await box.isChecked(), true);
  await page.locator(".loom-bot-session-bar [aria-haspopup=menu]").click();
  await page.keyboard.press("Escape");
  assert.equal(
    await page.locator(".loom-bot-session-bar [aria-haspopup=menu]").getAttribute("aria-expanded"),
    "false",
  );
  for (const [answer, text] of [
    ["deny", "rejected-fixture"],
    ["allow", "accepted-fixture"],
  ]) {
    const composer = page.locator(".loom-bot-composer textarea");
    await page
      .locator(".loom-bot-composer input[type=file]")
      .setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
    await page.locator("[data-files] button").waitFor();
    const input = await composer.elementHandle();
    const stack = await page.locator(".loom-bot-message-stack").elementHandle();
    await composer.fill("test");
    await composer.press("Enter");
    const preview = page.locator(".loom-bot-approval pre");
    await preview.waitFor();
    assert.equal(await page.locator("[data-preview]").textContent(), "streamed fixture");
    assert.equal(await preview.textContent(), "echo '<strong>no html</strong>'");
    assert.equal(await preview.locator("strong").count(), 0);
    await page
      .getByRole("button", { name: answer === "deny" ? "拒绝" : "仅允许这一次", exact: true })
      .click();
    await page.getByText(text, { exact: true }).first().waitFor();
    assert.ok(await input.evaluate((node) => node.isConnected));
    assert.ok(await stack.evaluate((node) => node.isConnected));
    console.log("card", answer, "pass");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator(".loom-bot-session").first().click();
  await page.locator("[data-back]").click();
  const search = page.waitForResponse((r) => r.url().includes("/loom-bot/search?q=accepted-fixture"));
  await page.locator("[data-history]").fill("accepted-fixture");
  assert.ok((await search).ok());
  await page.locator(".loom-bot-session").first().waitFor();
  await page.setViewportSize({ width: 1280, height: 800 });
  const api = async (path, body, method = "POST") => {
    const response = await fetch(origin + "/api/v1/p/" + path, {
      headers: {
        ...headers,
        ...(body && { "content-type": "application/json" }),
      },
      method: body ? method : "GET",
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw Error(path + " " + response.status + " " + JSON.stringify(result));
    return result;
  };
  let sends = 0;
  const webhook = http.createServer((request, response) => {
    request.resume();
    response.writeHead(++sends === 1 ? 400 : 204).end();
  });
  await new Promise((resolve) => webhook.listen(0, "127.0.0.1", resolve));
  try {
    const { channelId } = await api("channels/webhook/channels", {
      name: "Fixture",
      enabled: true,
      type: "generic-webhook",
      config: { url: "http://127.0.0.1:" + webhook.address().port + "/inbox" },
    });
    await api(
      "notification-center/preferences",
      {
        desktop: false,
        runFailed: true,
        approvalRequested: true,
        quietStart: "",
        quietEnd: "",
        cooldown: 60,
        rules: [{ category: "ops", minimum: "info", channels: [channelId] }],
      },
      "PUT",
    );
    const flow = await api("workflows/workflows", {
      name: "Diagnostic",
      enabled: true,
      steps: [
        { id: "scan", type: "action", fqn: "channels.list" },
        { id: "alert", type: "notify", title: "Report", body: "Ready" },
      ],
    });

    const job = await api("scheduler/jobs", {
      name: "Diagnostic",
      action: "workflows.run",
      nodeId: "local",
      cron: "1 1 * * *",
      timezone: "UTC",
      input: { workflowId: flow.id },
      allowWrite: true,
      enabled: false,
    });
    await api("scheduler/jobs/" + job.id + "/run", {});
    await page.goto(origin + "/p/scheduler");
    await page.getByRole("button", { name: "仅补发失败通知" }).first().waitFor();
    // Toggling a job must not close its history or replace the focused card.
    const card = page.locator(".scheduler-job").first();
    await card.locator("summary").click();
    const history = await card.locator("details[open]").elementHandle();
    for (const enabled of [true, false]) {
      const toggle = card.locator("[role=switch]");
      await toggle.click();
      await card.locator("[role=switch]:enabled").waitFor();
      assert.equal((await api("scheduler/jobs")).jobs[0].enabled, enabled);
      assert.equal(await toggle.isChecked(), enabled);
      assert.ok(await history.evaluate((node) => node.isConnected && node.open));
    }
    console.log("scheduler toggle and open history pass");
    const before = (await api("scheduler/jobs")).jobs[0].attempts[0];

    assert.equal(before.status, "succeeded");
    assert.equal(before.workflow.status, "failed");
    assert.equal(before.workflow.failures[0].id, "alert");
    await page.goto(origin + "/p/workflows");
    await page.getByRole("button", { name: "仅补发失败通知" }).first().waitFor();
    await page.goto(origin + "/p/scheduler");
    await page.getByRole("button", { name: "仅补发失败通知" }).first().click();
    await page
      .getByText(/已补发|Resent/)
      .first()
      .waitFor();
    assert.equal(sends, 2);
    assert.equal((await api("workflows/runs")).runs.length, 1);
    console.log("resend pass");
    await page.getByRole("button", { name: "删除", exact: true }).first().click();
    const confirm = page.locator("[role=alertdialog]");
    await confirm.locator(".lm-btn-destructive").waitFor();
    assert.ok((await confirm.locator("p").textContent()).includes(job.name));
    assert.equal(
      await confirm
        .getByRole("button", { name: "取消" })
        .evaluate((node) => node === node.ownerDocument.activeElement),
      true,
    );
    await page.keyboard.press("Escape");
    await confirm.waitFor({ state: "detached" });
    assert.equal((await api("scheduler/jobs")).jobs.length, 1);
    assert.deepEqual(errors, []);
    console.log("cancel delete pass");
  } finally {
    webhook.close();
  }
} finally {
  await browser?.close();
  await server?.close();
  await rm(data, { recursive: true, force: true });
}
