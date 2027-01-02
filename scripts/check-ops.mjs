import assert from "node:assert/strict";
import { join } from "node:path";
export async function exercise({ id, page, mount, width, button, writes, checkWidth, colorScheme }) {
  const dialog = mount.locator("[data-slot=portal] [role=dialog]"),
    alert = mount.locator("[data-slot=portal] [role=alertdialog]");
  const click = async (name) => button(name).click();
  const escape = () => page.keyboard.press("Escape");
  const choose = async (name, label) => {
    await mount.getByRole("combobox", { name, exact: true }).click();
    await mount.getByRole("option", { name: label }).click();
  };
  const shot = async (suffix) => {
    await checkWidth();
    if (process.env.LOOM_SHOTS)
      await page.screenshot({
        animations: "disabled",
        path: join(process.env.LOOM_SHOTS, id + "-" + suffix + "-" + width + "-" + colorScheme + ".png"),
      });
  };
  const sent = async (key) => {
    for (let i = 0; i < 50 && writes.at(-1)?.key !== key; i++) await page.waitForTimeout(40);
    assert.equal(writes.at(-1)?.key, key);
    return writes.at(-1).body;
  };
  const cancel = async () => {
    const n = writes.length;
    await alert.waitFor();
    await escape();
    await alert.waitFor({ state: "hidden" });
    assert.equal(writes.length, n);
  };
  if (id === "scheduler") {
    await click("删除");
    await cancel();
    await click("编辑");
    await dialog.waitFor();
    await click("预览时间");
    await mount.locator("output:not(:empty)").waitFor();
    await choose("Loom 动作", /归档报告/);
    await click("保存");
    await dialog.getByRole("alert").waitFor();
    assert.equal(writes.length, 1);
    await dialog.getByRole("switch", { name: /允许/ }).click();
    await click("应用参数示例");
    await click("保存");
    const v = await sent("jobs/job0");
    assert.ok(v.allowWrite && v.nodeId === "edge" && v.input.limit === 8);
  }
  if (id === "workflows") {
    await click("打开画布");
    await mount.locator(".wf-chain").waitFor();
    await shot("canvas");
    await mount.locator(".wf-node[data-kind=action]").first().click();
    await choose("state", "false");
    await mount.getByText("参数 JSON 源码").click();
    assert.equal(JSON.parse(await mount.locator("[name=input]").inputValue()).state, false);
    if (width === 390) await click("关闭");
    await click("保存");
    assert.equal((await sent("workflows/flow0")).expectedRevision, "r1");
    await click("立即运行");
    await dialog.waitFor();
    await click("确认并运行");
    await dialog.getByRole("alert").waitFor();
    assert.equal(writes.length, 1);
    await dialog.getByRole("switch").click();
    await click("确认并运行");
    assert.equal((await sent("workflows/flow0/run")).confirmation, "review");
    await mount.locator(".wf-branch.unmatched").waitFor();
    await shot("history");
    await click("设为定时");
    await click("添加定时计划");
    await choose("常用计划", "每天 09:00");
    await dialog.getByRole("button", { name: "保存" }).click();
    assert.equal((await sent("workflows/flow0/schedules")).cron, "0 9 * * *");
    await dialog.waitFor({ state: "hidden" });
    if (width === 390) await click("关闭");
    await click("编辑画布");
    await button("添加步骤 1").click();
    await click("发送通知");
    await mount.locator("[name=title]").fill("值");
    if (width === 390) await click("关闭");
    await click("全部工作流");
    await cancel();
  }
  if (id === "connectors") {
    await click("删除 Mihomo");
    await cancel();
    await click("编辑");
    await dialog.waitFor();
    await dialog.locator('[name="secret-secret"]').fill("fixture-only");
    await choose("驱动", "MoviePilot");
    assert.equal(await dialog.locator('[name="secret-secret"]').count(), 0);
    assert.equal(await dialog.locator('[name="secret-apiToken"]').inputValue(), "");
    await dialog.locator('[name="secret-apiToken"]').fill("example");
    await click("保存连接器");
    const saved = await sent("connections/c0");
    assert.deepEqual(saved.secrets, { apiToken: "example" });
    assert.equal(saved.config.authentication, "token");
    await dialog.waitFor({ state: "hidden" });
    await click("能力面板");
    await click("运行状态");
    await click("试跑查询");
    await mount.getByRole("cell", { name: "Fixture result" }).waitFor();
    await mount.getByRole("radio", { name: "受控写操作" }).click();
    await mount.locator("input[name=path]:visible").fill("/sample");
    await click("试跑写操作");
    await cancel();
    assert.equal(writes.length, 2);
    await click("试跑写操作");
    await alert.getByText("确认", { exact: true }).click();
    assert.equal((await sent("connections/c0/mutate")).path, "/sample");
    await choose("连接器", "Jellyfin");
    assert.equal(await button("试跑写操作").count(), 0);
  }
  if (id === "reverse-proxy") {
    await click("已关闭");
    await cancel();
    await click("注销全部");
    await cancel();
    await click("删除 相册");
    await cancel();
    assert.equal(await mount.locator(".rp-app").nth(1).getByText("打开").count(), 0);
    await click("编辑");
    await dialog.waitFor();
    await choose("入口模式", "独立端口");
    await dialog.locator("[name=publicPort]").fill("8443");
    await choose("鉴权方式", "Loom 前置登录");
    await click("保存");
    const body = await sent("apps/app0");
    assert.equal(body.publicPort, 8443);
    assert.equal(body.authMode, "loom");
    await mount.getByRole("radio", { name: "云端流量与提醒" }).click();
    await mount.getByRole("radio", { name: "30 天" }).click();
    await shot("traffic");
    await click("保存设置");
    assert.equal((await sent("settings")).autoBlockOnQuota, true);
  }
  if (id === "host-ops") {
    await mount.locator("summary").click();
    await choose("执行后端", "远程 SSH Docker");
    await click("保存");
    assert.equal(writes.length, 0);
    await mount.locator("[name=sshTarget]").fill("example@host");
    await click("保存");
    await cancel();
    await click("保存");
    await alert.getByText("确认", { exact: true }).click();
    const v = await sent("settings");
    assert.equal(v.commandMode, "ssh");
    assert.equal(v.directories.length, 2);
    if (width === 1440 && colorScheme === "light") {
      await page.goto("http://localhost/p/nas-ops");
      await page.waitForURL("**/p/host-ops");
      await mount.locator(".ho-intro").waitFor();
    }
  }
}
