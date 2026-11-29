import assert from "node:assert/strict";
import test from "node:test";
import { apply as docker } from "../plugins/docker-manager/host.mjs";
import { installNotificationCenter } from "../plugins/notification-center/host.mjs";
import { apply as subscriptions } from "../plugins/subscriptions/host.mjs";

function fixture(config = {}) {
  const actions = new Map(), services = new Map(), cards = new Map(), storage = new Map();
  return { actions, services, cards, storage, ctx: {
    config,
    kv: { get: key => storage.get(key), set: (key, value) => storage.set(key, value),
      list: prefix => [...storage].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value })) },
    channels: { list: () => [] },
    events: { on() {}, emit() {} },
    onActivate() {},
    onDispose() {},
    registerRoute() {},
    registerAction: row => actions.set(row.id, row),
    registerSummary: row => cards.set(row.id, row),
    provideService: (name, service) => services.set(name, service),
  } };
}

test("Docker inventory reads the NAS agent health field and caches its summary", async t => {
  const f = fixture({ agent_url: "http://docker-agent.test", agent_token: "fixture" });
  f.storage.set("settings", { protectedTargets: ["standalone:worker"] });
  let reads = 0;
  t.mock.method(globalThis, "fetch", async () => {
    reads++;
    return Response.json([
      { targetKey: "standalone:worker", containerName: "worker", image: "app:1", state: "running", healthStatus: "unhealthy" },
      { targetKey: "standalone:agent", containerName: "agent", image: "agent:1", state: "exited", selfLocked: true },
    ]);
  });
  docker(f.ctx);
  const action = f.actions.get("inventory");
  assert.equal(action.risk, "read");
  const { data } = await action.handler({}, {});
  assert.equal(data.running, 1);
  assert.equal(data.unhealthy, 2);
  assert.equal(data.protected, 2);
  assert.equal(data.containers[0].health, "unhealthy");
  assert.equal(data.containers[1].health, null);
  const card = f.cards.get("docker-containers");
  assert.equal((await card.collect({ locale: "en" })).items[0].detail, "Unhealthy");
  assert.equal((await card.collect({ locale: "zh" })).items.length, 2);
  assert.equal(reads, 2);
});

test("notification summary includes unread counts and titles without bodies", async () => {
  const f = fixture();
  installNotificationCenter(f.ctx, () => Date.parse("2026-11-29T08:00:00Z"));
  await f.services.get("notify").send({ title: "Example", body: "Private body", level: "info" });
  const card = f.cards.get("inbox").collect({ locale: "en" });
  assert.deepEqual(card.metrics.map(metric => metric.value), ["1", "1"]);
  assert.deepEqual(card.items, [{ label: "Example" }]);
});

test("subscriptions summary preserves currency and checks a 14-day window", () => {
  const f = fixture({ remind_days_before: 3 });
  const date = days => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  f.storage.set("item:first", { name: "First", amount_cents: 1200, currency: "EUR", interval: "yearly", next_charge: date(10) });
  f.storage.set("item:second", { name: "Second", amount_cents: 2500, currency: "USD", interval: "monthly", next_charge: date(20) });
  subscriptions(f.ctx);
  const card = f.cards.get("renewals").collect({ locale: "en" });
  assert.deepEqual(card.items.map(item => item.label), ["First"]);
  assert.deepEqual(card.metrics.map(item => item.value), ["2", "EUR 1 · USD 25", "1"]);
});
