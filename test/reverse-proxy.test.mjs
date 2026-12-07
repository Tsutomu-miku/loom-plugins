import assert from "node:assert/strict";
import test from "node:test";
import { notifier } from "../plugins/reverse-proxy/alerts.mjs";
import { cloudPanel, trafficBanner } from "../plugins/nas-dashboard/ui/cloud.js";
import { overviewCards, serviceCards } from "../plugins/nas-dashboard/ui/services.js";

const gb = 1_000_000_000;
const sample = {
  period: { id: "2026-12-01", daysRemaining: 16 },
  level: "exceeded", blocked: true, usedPct: 103, usedBytes: 103 * gb, quotaBytes: 100 * gb,
  remainingBytes: 0, projectedBytes: 120 * gb,
  settings: { warnPct: 75, criticalPct: 90, dailySpikeGb: 20 },
  today: { date: "2026-12-10", bytes: 23 * gb, apps: [{ appKey: "proxy:media", bytes: 20 * gb }] },
  apps: [{ appKey: "proxy:media", bytes: 60 * gb }, { appKey: "loom:web", bytes: 40 * gb }],
};

test("traffic alerts deduplicate each monthly threshold and daily spike, then reset on their own periods", async () => {
  const sent = [], kv = new Map();
  const gateway = { traffic: () => report, list: () => [{ slug: "media", name: "Media" }] };
  let report = structuredClone(sample);
  const notify = notifier({ kv, getService: () => ({ send: async notice => sent.push(notice) }) }, gateway);
  await Promise.all([notify.check(), notify.check()]);
  assert.equal(sent.length, 4);
  assert.deepEqual(sent.map(row => row.level), ["warn", "error", "error", "warn"]);
  assert.match(sent[2].body, /已熔断/);
  assert.match(sent[3].body, /Media 20.00 GB/);
  await notify.check();
  assert.equal(sent.length, 4);
  report.today.date = "2026-12-11";
  await notify.check();
  assert.equal(sent.length, 5);
  assert.match(sent[4].dedupKey, /day:2026-12-11/);
  report.period.id = "2027-01-01";
  report.today.date = "2027-01-01";
  report.usedPct = 75;
  report.today.bytes = 0;
  await notify.check();
  assert.equal(sent.length, 6);
  assert.match(sent.at(-1).dedupKey, /month:2027-01-01:warning/);
  notify.close();
});

test("dashboard shows quota and threshold banners when gateway panel data is available", () => {
  const t = (_, en) => en;
  assert.equal(cloudPanel(t, null), "");
  assert.equal(trafficBanner(t, { ...sample, level: "normal" }), "");
  assert.match(cloudPanel(t, { quotaBytes: 0 }), /Set your Tencent Cloud monthly allowance/);
  const panel = cloudPanel(t, sample, { "proxy:media": "<Media>" });
  assert.match(panel, /103.00 GB/);
  assert.match(panel, /0.00 GB/);
  assert.match(panel, /&lt;Media&gt;/);
  assert.match(panel, /role="progressbar" aria-valuenow="100"/);
  assert.match(trafficBanner(t, sample), /Public proxying is paused/);
  assert.match(trafficBanner(t, { ...sample, level: "warning" }), /is-warn/);
});

test("dashboard shortcuts use approved public proxy paths and LAN URLs by access scope", () => {
  const t = (_, en) => en;
  const payload = {
    summaries: [],
    shortcuts: [
      { id: "media", name: "Media", group: "Video", url: "http://192.168.1.20:8096", proxySlug: "media", proxyAvailable: true, highBandwidth: true },
      { id: "private", name: "Private", group: "Video", url: "http://192.168.1.20:8097" },
      { id: "bad", name: "Bad link", group: "Video", url: "http://192.168.1.20:8098", proxySlug: "../bad", proxyAvailable: true },
    ],
    services: { services: [] },
  };
  const view = (scope, shortcuts = payload.shortcuts) => serviceCards(t,
    overviewCards({ ...payload, shortcuts, accessScope: scope }).cards, "", "");
  const publicCards = view("public");
  assert.match(publicCards, /href="\/proxy\/media\/" target="_blank" rel="noopener noreferrer"/);
  assert.match(publicCards, /May use significant cloud traffic/);
  assert.match(publicCards, /aria-disabled="true"/);
  assert.doesNotMatch(publicCards, /href="http:\/\/192|href="\/proxy\/\.\./);
  assert.doesNotMatch(view("public", [{ ...payload.shortcuts[0], proxyAvailable: false }]), /href=/);
  const lan = view("lan");
  assert.match(lan, /href="http:\/\/192.168.1.20:8096\//);
  assert.match(lan, /href="http:\/\/192.168.1.20:8097\//);
  assert.doesNotMatch(lan, /LAN only|href="\/proxy/);
  const port = { ...payload.shortcuts[0], proxyPort: 8443, proxyUrl: "https://edge.example.test:8443/" };
  assert.match(view("public", [port]), /href="https:\/\/edge\.example\.test:8443\/" target="_blank" rel="noopener noreferrer"/);
  assert.match(view("public", [port]), /Public :8443/);
  assert.match(view("lan", [port]), /href="http:\/\/192.168.1.20:8096\//);
  assert.match(view("public", [{ ...port, proxyGated: true }]), /data-proxy-app value="media"/);
  assert.doesNotMatch(view("public", [{ ...port, proxyAvailable: false }]), /href=/);
});
