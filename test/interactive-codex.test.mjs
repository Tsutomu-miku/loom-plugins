import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { interactiveCodex } from "../plugins/ai-engines/interactive-codex.mjs";
import { weixinShell } from "../plugins/loom-bot/weixin-shell.mjs";

function launch(approve) {
  const child = new EventEmitter(), lines = new EventEmitter(), out = [], events = [];
  child.stdin = { writable: true, write: line => out.push(JSON.parse(line)), end() {} };
  const controller = new AbortController();
  const input = message => lines.emit("line", JSON.stringify(message));
  interactiveCodex({ child, lines, read: item => events.push(item), nativeId: "previous-id",
    cwd: "/work", prompt: "hello", approve, signal: controller.signal, stop() {} });
  input({ id: 1, result: {} });
  return { input, out, controller, events };
}
const settings = { thread: { id: "previous-id" }, sandbox: { type: "readOnly", networkAccess: false },
  approvalPolicy: "on-request", approvalsReviewer: "user" };
test("refuses a thread with automatic review or network enabled", () => {
  for (const override of [{ sandbox: { type: "readOnly", networkAccess: true } },
    { approvalsReviewer: "auto_review" }, { thread: { id: "different" } }]) {
    const { input, events, out } = launch();
    input({ id: 2, result: { ...settings, ...override } });
    assert.equal(events.at(-1).type, "turn.failed");
    assert.equal(out.at(-1).method, "thread/resume");
  }
});
test("routes only this turn's commands to one-time approval and retains MCP events", async () => {
  let count = 0;
  const { input, events, out } = launch(() => { count++; return true; });
  input({ id: 2, result: settings });
  input({ id: 3, result: { turn: { id: "t" } } });
  const scope = { threadId: "previous-id", turnId: "t" };
  for (const override of [{}, { kind: "stdin" }, { turnId: "other" }, { additionalPermissions: {} }]) {
    input({ id: 7, method: "item/commandExecution/requestApproval", params: {
      ...scope, cwd: "/work", command: "hostname", ...override } });
    await tick();
    assert.equal(out.at(-1).result.decision, Object.keys(override).length ? "decline" : "accept");
  }
  assert.equal(count, 1);
  input({ method: "item/completed", params: { ...scope, item: { type: "mcpToolCall", tool: "invoke_action" } } });
  assert.equal(events.at(-1).item.type, "mcp_tool_call");
  input({ method: "turn/completed", params: { ...scope, turn: { id: "t", status: "completed" } } });
  assert.equal(events.at(-1).type, "turn.completed");
});
test("shell is opt-in and fails closed on delivery errors, unsafe previews or cancellation", async () => {
  const ctx = { config: {}, channels: { send: async () => ({ ok: false }) },
    getService: () => ({ canAuthorize: () => true }) };
  const shell = weixinShell(ctx);
  const event = { platform: "weixin" };
  const abort = new AbortController();
  const ask = command => shell.ask(event, { command, cwd: "/work" }, abort.signal, () => {});
  assert.equal(await ask("hostname"), false);
  ctx.config.weixinCodexShell = true;
  assert.equal(await ask("hostname"), false);
  ctx.channels.send = async () => ({ ok: true });
  for (const command of ["x".repeat(3001), "token=private", "x\u202efoo"]) assert.equal(await ask(command), false);
  const pending = ask("hostname");
  abort.abort();
  assert.equal(await pending, false);
});

test("unanswered confirmation expires without accepting a late reply", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  let code;
  const ctx = { config: { weixinCodexShell: true }, channels: { send: async (_, msg) => {
    code = msg.text.match(/\/ok \w+/)?.[0];
    return { ok: true };
  } }, getService: () => ({ canAuthorize: () => true }) };
  const shell = weixinShell(ctx);
  const event = { platform: "weixin", channelId: "one", senderId: "owner", messageId: "a" };
  const p = shell.ask(event, { cwd: "/work", command: "hostname" }, new AbortController().signal, () => {});
  await tick();
  assert.ok(code);
  t.mock.timers.tick(600_001);
  assert.equal(await p, false);
  assert.equal(shell.answer({ ...event, messageId: "b", text: code }), true);
});
