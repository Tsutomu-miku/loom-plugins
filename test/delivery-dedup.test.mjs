import assert from "node:assert/strict";
import test from "node:test";
import { installNotificationCenter } from "../plugins/notification-center/host.mjs";

test("persistent delivery claims survive inbox eviction and reload mid-send", async () => {
  const data = new Map(), outgoing = [];
  let now = 1_800_000_000_000, finish;
  const channel = { id: "weixin:test", platform: "weixin", capabilities: { send: true } };
  const kv = {
    get: key => structuredClone(data.get(key)), set: (key, value) => data.set(key, structuredClone(value)),
    delete: key => data.delete(key),
    list: prefix => [...data].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value: structuredClone(value) })),
  };
  function install() {
    let provider, activate;
    const disposers = [];
    installNotificationCenter({
      kv, events: { on() {} }, registerRoute() {}, registerAction() {}, registerSecret() {},
      channels: { list: () => [channel], send: (id, message) => {
        outgoing.push({ id, message });
        if (outgoing.length === 1) return new Promise(resolve => { finish = resolve; });
        return { ok: true };
      } },
      provideService: (name, value) => { if (name === "notify") provider = value; },
      onActivate: callback => { activate = callback; }, onDispose: callback => disposers.push(callback),
    }, () => now);
    activate();
    return { send: provider.send, dispose: () => disposers.forEach(dispose => dispose()) };
  }
  const notice = { title: "Fixture", body: "Message", dedupKey: "alert-1", channels: [channel.id] };
  const old = install(), first = old.send(notice);
  assert.equal(outgoing.length, 1);
  old.dispose();
  for (const key of data.keys()) if (key.startsWith("notice:")) data.delete(key);
  const current = install();
  assert.deepEqual((await current.send(notice)).delivered, []);
  finish({ ok: true });
  await first;
  assert.deepEqual((await current.send(notice)).delivered, []);
  assert.equal(outgoing.length, 1);
  const { dedupKey, ...manual } = notice;
  await current.send(manual);
  await current.send(manual);
  assert.equal(outgoing.length, 3);
  now += 60001;
  await current.send(notice);
  assert.equal(outgoing.length, 4);
  current.dispose();
});
