export function fixtures() {
  const now = Date.UTC(2027, 0, 1, 1, 0);
  const action = { name: "存储巡检", nodeId: "edge", nodeName: "Edge", fqn: "demo.storage", risk: "read" };
  const contract = {
    properties: { state: { enum: [1, false] }, limit: { type: "integer", title: "条数", default: 8 } },
  };
  const jobs = ["晨间存储巡检", "每周容量汇总", "服务可用性检查"].map((name, i) => ({
    name,
    id: "job" + i,
    enabled: i !== 2,
    action: ["demo.storage", "workflows.run", "demo.health"][i],
    nodeId: i ? "local" : "edge",
    risk: i === 1 ? "write" : "read",
    allowWrite: i === 1,
    input: {},
    cron: ["0 9 * * *", "30 8 * * 1", "*/15 * * * *"][i],
    timezone: "Asia/Shanghai",
    nextAt: i === 2 ? null : now + 86400000,
    attempts: [
      { id: "a", startedAt: now, source: "schedule", status: i === 2 ? "pending_approval" : "succeeded" },
    ],
  }));
  const steps = [
    {
      id: "read",
      label: "读取磁盘用量",
      type: "action",
      fqn: "demo.storage",
      nodeId: "edge",
      input: { limit: 8 },
    },
    {
      id: "gate",
      label: "检查容量阈值",
      type: "condition",
      op: "gt",
      left: "{{steps.read.data.used}}",
      right: 80,
      onFalse: "skip_next",
    },
    {
      id: "alert",
      label: "发送容量提醒",
      type: "notify",
      title: "容量预警",
      body: "当前用量 {{steps.read.data.used}}%",
    },
  ];
  const run = {
    id: "demo-run",
    workflowId: "flow0",
    steps: steps.map((s, i) => ({
      ...s,
      status: i === 2 ? "skipped" : "succeeded",
      data: i === 1 ? { matched: false } : { used: 51 },
    })),
    status: "succeeded",
    trigger: "manual",
    startedAt: now,
    finishedAt: now + 2150,
  };
  const flows = ["存储容量预警", "服务周报", "归档检查"].map((name, i) => ({
    name,
    id: "flow" + i,
    revision: "r1",
    enabled: i !== 2,
    description: ["用量超过 80% 时通知管理员", "每周一汇总应用健康状态", "核对最近一次归档结果"][i],
    stepCount: 3,
    stepPreviews: steps,
    lastRun: run,
    steps,
    inputsSchema: { type: "object" },
    triggers: [],
    schedules: [jobs[1]],
    schedulerAvailable: true,
  }));
  const connections = ["Mihomo", "MoviePilot", "Jellyfin", "qBittorrent"].map((name, i) => ({
    name,
    id: "c" + i,
    driver: name.toLowerCase(),
    baseUrl: "https://example.org",
    webUrl: "https://example.org",
    writeMode: i ? "read_only" : "managed_writes",
    enabled: true,
    showInDashboard: true,
    lastCheck: { ok: true, latencyMs: 12 + i },
    stored: [],
    config: {},
    apiCatalog: [{ name: "运行状态", path: "/status", id: "status" }],
    endpoints: [],
    actions: [],
  }));
  const apps = ["相册", "媒体中心", "家庭文档"].map((name, i) => ({
    name,
    slug: "app" + i,
    targetUrl: "https://example.org",
    enabled: true,
    allowPublic: i === 1,
    ingressMode: i === 1 ? "port" : "path",
    authMode: "loom",
    stripPrefix: i !== 1,
    entryUrl: "https://example.org",
    publicPort: 8443,
  }));
  const traffic = {
    usedBytes: 42e9,
    quotaBytes: 200e9,
    period: { id: "2027-01", daysRemaining: 25 },
    usedPct: 21,
    estimatedCloudEgressBytes: 42e9,
    remainingBytes: 158e9,
    projectedBytes: 170e9,
    apps: apps.map((a, i) => ({
      appKey: "proxy:" + a.slug,
      bytes: (15 - i) * 1e9,
      ingressBytes: 5e9,
      egressBytes: (10 - i) * 1e9,
    })),
    daily: [3, 5, 2, 7, 6, 9, 10].map((n, i) => ({ date: "2027-01-0" + (i + 1), bytes: n * 1e9 })),
    settings: {
      monthlyQuotaGb: 200,
      resetDay: 1,
      calibrationOffsetGb: 0,
      warnPct: 70,
      criticalPct: 90,
      dailySpikeGb: 20,
      autoBlockOnQuota: true,
    },
  };
  return {
    scheduler: {
      jobs: { jobs },
      actions: { actions: [action, { ...action, name: "归档报告", risk: "write", fqn: "demo.archive" }] },
      action: { input_schema: contract },
      preview: { next: [now] },
    },
    workflows: {
      workflows: { workflows: flows },
      "workflows/flow0": flows[0],
      "workflows/flow0/preview": {
        risks: [{ id: "alert", action: "notify", risk: "write" }],
        revision: "review",
      },
      "workflows/flow0/run": run,
      runs: { runs: [run] },
      "runs/demo-run": run,
      actions: { actions: [action] },
      action: { schema: contract },
      "trigger-sources": { hooks: [], matchFields: { "core.run.failed": ["text"] } },
    },
    connectors: {
      connections: { connections },
      "connections/c0/query": {
        data: [{ name: "Fixture result" }],
        scannedRows: 1,
        pagesScanned: 1,
        latencyMs: 15,
      },
      "connections/c0/mutate": { ok: true, status: 200, latencyMs: 25 },
    },
    "reverse-proxy": {
      overview: {
        publicEnabled: false,
        activeSessions: 3,
        accessScope: "lan",
        apps,
        traffic,
        notifyAvailable: true,
      },
    },
    "host-ops": {
      settings: {
        shellEnabled: true,
        commandMode: "auto",
        directories: [
          { label: "共享文档", path: "/data/docs" },
          { label: "归档", path: "/data/archive" },
        ],
        excluded: [],
        retentionDays: 7,
        image: "example:stable",
        sshTarget: "",
        docker_bin: "",
        uid: null,
        gid: null,
      },
      status: {
        state: "ready",
        hostname: "Studio",
        system: "Linux",
        directories: [{ path: "/data/docs", ready: true }],
      },
    },
  };
}
