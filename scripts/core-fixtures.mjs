const io = {
  readBytesPerSec: 22102016,
  writeBytesPerSec: 3342336,
  readIops: 12,
  writeIops: 5,
  utilPct: 18,
  avgLatencyMs: 2,
  totalReadBytes: 1e9,
  totalWriteBytes: 5e8,
};
const volumes = [
  {
    label: "Workspace",
    device: "md1",
    path: "/workspace",
    fsType: "ext4",
    pct: 52,
    total: 12 * 2 ** 40,
    available: 5 * 2 ** 40,
    used: 6 * 2 ** 40,
  },
];
const alerts = { cpu: 90, memory: 85, disk: 90, temperature: 80, raid: true, services: true, enabled: true };
const disks = ["sda", "sdb", "sdc", "sdd"].map((name, i) => ({
  name,
  state: "running",
  vendor: "Example",
  model: "Archive 4T",
  media: "hdd",
  temperatureC: 34 + i,
  io,
  arrays: ["md1"],
  sizeBytes: 4 * 2 ** 40,
}));
const metrics = {
  ts: 1700000000000,
  host: { kernel: "6.6" },
  uptimeSeconds: 1280000,
  cpu: {
    cores: 8,
    model: "Demo NAS",
    pct: 36,
    load: [2.3, 1.5, 1.8],
    breakdown: { userPct: 25, systemPct: 11, iowaitPct: 2 },
  },
  memory: { pct: 48, activeUsedBytes: 8 * 2 ** 30, total: 24 * 2 ** 30, cacheBytes: 3 * 2 ** 30 },
  temperature: { primaryC: 52, sensors: [] },
  diskIo: io,
  network: { rxBytesPerSec: 31025, txBytesPerSec: 17052 },
  arrays: [
    {
      name: "md1",
      level: "raid5",
      health: "healthy",
      role: "data",
      activeDisks: 4,
      raidDisks: 4,
      members: disks.map((d, slot) => ({ slot, up: true, disk: d.name, partition: d.name + "1" })),
      sizeBytes: 12 * 2 ** 40,
      io,
    },
  ],
  disks,
  volumes,
};
const samples = Array.from({ length: 61 }, (_, i) => ({
  ts: metrics.ts + (i - 60) * 10000,
  cpu_pct: 28 + 10 * Math.cos(i / 2) + 6 * Math.sin(i * 2) + 23 * (i % 11 === 4),
  mem_pct: 45 + 3 * Math.cos(i / 7),
  temp_c: 53 + 4 * Math.sin(i / 3),
  rx_bps: 1850 * i,
  tx_bps: 10000,
  disk_read_bps: 100 * i,
  disk_write_bps: 2500,
}));
const shortcuts = ["Jellyfin", "Downloads", "Photos", "Backup"].map((name, i) => ({
  id: "app-" + i,
  name,
  group: i < 2 ? "Media" : "Storage",
  url: "https://example.test",
  probeEnabled: true,
  alertOnDown: false,
  healthUrl: "",
}));
const overview = {
  node: "Studio",
  metrics,
  alerts,
  samples,
  shortcuts,
  services: { services: shortcuts.map((i) => ({ id: i.id, status: "online" })) },
  summaries: [
    {
      pluginId: "docker-manager",
      title: "Docker",
      status: "ok",
      metrics: [{ label: "运行中", value: "4" }],
      route: "/p/docker",
    },
  ],
};
const inventory = ["gateway", "library", "worker", "backup", "archive"].map((containerName, i) => ({
  containerId: "demo" + i,
  targetKey: "service-" + i,
  containerName,
  sourceType: i < 3 ? "compose" : "standalone",
  stack: i < 3 ? "studio" : null,
  image: "studio/" + containerName + ":stable",
  imageId: "sha256:abcd00" + i,
  state: i === 4 ? "exited" : "running",
  protected: i === 1,
  selfLocked: i === 2,
  ports: [8010 + i],
}));
const session = {
  id: "one",
  source: "channel",
  platform: "weixin",
  title: "存储巡检报告",
  effectiveEngine: "codex",
  engine: null,
  model: null,
};
const engines = [
  { id: "codex", name: "Codex", pluginId: "ai-engines" },
  { id: "dsh", name: "DSH" },
];
const messages = [
  { role: "user", content: "帮我检查一下存储池的状态。", seq: 1 },
  {
    role: "assistant",
    seq: 2,
    content:
      "## 存储池运行正常\n四块硬盘均在线，当前温度在 **34 至 37 °C** 之间。\n- 数据阵列健康，冗余完整\n- 存储空间使用率为 52%\n已准备下一次备份计划，请确认后执行。",
    engine: "dsh",
    model: "prior-model",
    tools: [
      { tool: "invoke_action", actionLabel: "启动备份", runId: "run-demo0001", status: "pending_approval" },
    ],
  },
];
const defaults = { engine: "codex", model: "gpt-current", codexFullAccess: false };
const approvalStates = { "run-demo0001": { status: "pending_approval" } };
const pages = ["工作区偏好", "运维约定", "存储巡检手册", "备份与恢复", "服务目录"].map((title, i) => ({
  title,
  path: i === 0 ? "USER.md" : "wiki/operations/" + i + ".md",
  layer: i === 0 ? "core" : "wiki",
  category: i === 0 ? "core" : "operations",
  tags: ["NAS", "Loom"],
  content:
    "# 日常巡检\n每周核对存储、容器和服务状态。\n## 维护窗口\n- 先查看 **主机监控** 的磁盘趋势\n- 确认备份可用，再调整配置\n- 保留最近一次的回滚说明\n\n参阅 [[operations/2]]",
  hash: "base",
  backlinks: [],
}));
const items = [
  "备份窗口即将开始",
  "服务延迟超过阈值",
  "每日巡检已完成",
  "媒体库同步完成",
  "已合并的重复提醒",
].map((title, i) => ({
  id: "notice" + i,
  title,
  source: ["Scheduler", "Gateway", "Host Monitor", "Library", "Gateway"][i],
  category: i === 3 ? "media" : "ops",
  status: "unread",
  body: [
    "今晚 23:00 将执行增量备份。请确认目标卷有足够空间。",
    "过去 5 分钟平均延迟 320 ms。",
    "所有数据阵列正常。",
    "发现 4 个新项目。",
    "重复告警已折叠。",
  ][i],
  level: i < 2 ? "warn" : "info",
  triage: i < 2 ? "action" : i === 4 ? "noise" : "fyi",
  createdAt: 1700000000000 - i * 300000,
  deliveries: [{ ok: true, name: "Webhook", latencyMs: 25 }],
  context: { host: "Studio", status: "ready" },
  url: "/p/nas-dashboard",
}));
export function fixtures() {
  return {
    "docker-manager": {
      inventory,
      connection: {
        connectionMode: "auto",
        activeMode: "local",
        socket_path: "",
        docker_bin: "docker",
        compose_roots: [],
        agent_url: "",
      },
      settings: { capabilities: { management: true }, pullTimeoutSec: 120, useProxy: false },
      images: [
        { id: "img1", repoTags: ["studio/gateway"], sizeBytes: 1e8, created: 1700000000, inUse: true },
      ],
      networks: [],
      volumes: [],
      stats: inventory.map((i, n) => ({ ...i, cpuPercent: n * 3, memUsageBytes: 128 * 2 ** 20 })),
      logs: { state: "running", lines: ["ready", "sample-log"], cursor: 1 },
    },
    "nas-dashboard": {
      overview,
      status: overview,
      history: { points: samples, count: samples.length, since: samples[0].ts, until: metrics.ts },
      settings: {
        settings: { node: "Studio", hostName: "studio", interval: 60, volumes, alerts, services: shortcuts },
        notifyAvailable: true,
        proxyApps: [],
      },
    },
    "loom-bot": {
      sessions: {
        sessions: [session],
        thread: { session, messages: [...messages], approvalStates },
        defaults,
      },
      engines: { engines },
      "engines/codex/models": { models: [{ id: "gpt-current", name: "GPT Current" }] },
      "sessions/one/approval-states": { approvalStates },
      settings: {
        settings: {
          ...defaults,
          autoApproveActions: [],
          allowDefault: [],
          allowedSenders: [],
          enabledChannels: [],
        },
        defaultSoul: { "zh-CN": "示例", en: "Demo" },
        engines,
        channels: [],
        capabilities: [
          {
            name: "Backup",
            count: 1,
            actions: [{ name: "Run", fqn: "backup.run", risk: "confirm", confirmAlways: true }],
          },
        ],
      },
    },
    memory: {
      pages: { pages },
      page: { ...pages[0] },
      search: { items: [{ ...pages[2], id: "page-2", score: 1 }] },
      daily: { items: [] },
      sources: { sources: [] },
      revisions: { entries: [] },
      organize: { history: [], preferences: {}, engines: [], schedule: { available: false } },
    },
    "notification-center": {
      unread: { count: 5, needsAction: 2, items },
      inbox: {
        categories: ["ops", "media"],
        unread: 5,
        groups: items.map((i) => ({ id: i.id, newest: i, items: [i] })),
      },
      preferences: {
        categories: ["ops"],
        channels: [],
        settings: {
          desktop: false,
          runFailed: true,
          approvalRequested: true,
          rules: [],
          mutes: [],
          quietStart: "",
          quietEnd: "",
          cooldown: 60,
        },
      },
      "weixin-approvals": { channels: [], supported: true },
      "digest/schedule": { available: false },
      hooks: { hooks: [] },
    },
  };
}
