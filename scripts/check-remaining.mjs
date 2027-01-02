/* global document */
import assert from "node:assert/strict";
export function fixtures() {
  const account = {
    id: "imap",
    label: "Demo",
    username: "mail",
    host: "example.test",
    enabled: true,
    hasPassword: true,
    noticeTags: ["ops"],
  };
  const item = {
    id: "bill",
    name: "Cloud",
    amount: 18,
    currency: "CNY",
    interval: "monthly",
    next_charge: "2030-03-04",
  };
  const channel = {
    id: "test",
    name: "测试渠道",
    type: "weixin-ilink",
    bound: true,
    ready: true,
    receive: true,
    enabled: true,
    config: {},
    stored: [],
  };
  return {
    "ai-engines": {
      engines: { engines: [{ id: "demo", name: "Demo", status: "ready" }] },
      "engines/demo/models": {
        models: [{ id: "demo", name: "Model", isDefault: true, efforts: [{ name: "High" }] }],
      },
      toolchain: {
        tools: [{ id: "demo", name: "Demo", installed: "1", latest: "2", updateAvailable: true }],
      },
    },
    subscriptions: {
      items: {
        items: [item],
        default_currency: "CNY",
        summary: { count: 1, totals: [{ currency: "CNY", monthly: 18, annual: 216 }], upcoming: [item] },
      },
    },
    "mail-source": {
      accounts: { accounts: [account], archiveAvailable: true },
      messages: {
        items: [
          {
            title: "模拟邮件",
            sender: "Demo",
            tags: ["ops"],
            content: "Test",
            occurredAt: "2026-11-01",
            id: "message",
          },
        ],
      },
    },
    channels: {
      "weixin/settings": { channels: [channel] },
      "qq/settings": { channels: [] },
      "feishu/settings": {
        channels: [{ ...channel, type: "feishu-bot", config: { appId: "test" }, stored: ["appSecret"] }],
      },
      "webhook/settings": { channels: [] },
      "weixin/weixin/test/qr": { qr: "mock-code" },
      "weixin/weixin/test/status": { status: "need_verifycode" },
    },
    "hyperos-backup": {
      snapshots: {
        status: "ready",
        busy: false,
        rows: [
          { id: "phone", device: "Demo", kind: "full", state: "pending", time: "2026-11-01", bytes: 123456 },
        ],
      },
    },
  };
}
export async function exerciseRemaining({ id, button, mount, page, writes, checkWidth }) {
  const dialog = mount.locator("[data-slot=portal] [role=dialog]"),
    confirm = mount.locator("[data-slot=portal] [role=alertdialog]");
  const close = () => page.keyboard.press("Escape");
  if (id === "subscriptions" || id === "ai-engines") {
    await button(id === "subscriptions" ? "删除 Cloud" : "升级").click();
    await confirm.waitFor();
    await close();
    await confirm.waitFor({ state: "hidden" });
    assert.equal(writes.length, 0);
  }
  if (id === "channels") {
    await button("重新绑定").click();
    await dialog.locator("canvas").waitFor();
    await dialog.locator("input[name=code]").waitFor();
    await close();
    await button("飞书").click();
    await button("编辑").click();
    await dialog.waitFor();
    assert.equal(await dialog.locator("input[type=password]").inputValue(), "");
    await button("保存").click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(writes.at(-1).body.config, { appId: "test", target: "" });
  }
  if (id === "mail-source") {
    await mount.locator("summary").first().click();
    await button("邮箱配置").click();
    await button("编辑").click();
    await dialog.waitFor();
    await checkWidth();
    await button("保存").click();
    await dialog.waitFor({ state: "hidden" });
    assert.deepEqual(writes.at(-1).body.noticeTags, ["ops"]);
    assert.equal(writes.at(-1).body.enabled, true);
  }
  if (id === "hyperos-backup") {
    await button("已校验 0").click();
    await button("查看全部备份").click();
    await button("开始校验").click();
    await page.waitForFunction(() => !document.querySelector(".hv-group button:disabled"));
    assert.deepEqual(writes[0]?.body, { id: "phone" });
  }
  await checkWidth();
}
