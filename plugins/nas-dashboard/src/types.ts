export type Sample = { ts: number } & Record<string, number | null>;
export type History = {
  points: Sample[];
  since: number;
  until: number;
  count?: number;
  stats?: Record<string, { current: number; avg: number; max: number }>;
};
export type IO = {
  readBytesPerSec: number;
  writeBytesPerSec: number;
  readIops: number;
  writeIops: number;
  avgLatencyMs: number;
  utilPct: number;
  totalReadBytes: number;
  totalWriteBytes: number;
};
type Member = {
  disk: string;
  partition: string;
  up: boolean;
  spare: boolean;
  faulty: boolean;
  slot: number | null;
};
export type Raid = {
  name: string;
  role: string;
  level: string;
  degraded: number;
  health: string;
  activeDisks: number;
  raidDisks: number;
  bitmap: string;
  members: Member[];
  sizeBytes: number;
  chunkBytes: number;
  syncPct: number;
  syncAction: string;
  io: IO;
};
type Volume = { label: string; path: string };
export type Metrics = {
  ts: number;
  uptimeSeconds: number;
  host: { kernel: string };
  cpu: {
    model: string;
    cores: number;
    pct: number;
    load: number[];
    breakdown: { userPct: number; systemPct: number; iowaitPct: number };
  };
  memory?: {
    pct: number;
    total: number;
    activeUsedBytes: number;
    cacheBytes: number;
    swapUsed: number;
    swapTotal: number;
  };
  network: { rxBytesPerSec: number; txBytesPerSec: number };
  temperature: { primaryC: number; sensors: { label: string; celsius: number }[] };
  diskIo: IO;
  disks: {
    name: string;
    media: string;
    transport: string;
    firmware: string;
    vendor: string;
    model: string;
    arrays: string[];
    sizeBytes: number;
    state: string;
    temperatureC: number;
    io: IO;
  }[];
  arrays: Raid[];
  volumes: (Volume & {
    device: string;
    fsType: string;
    used: number;
    available: number;
    total: number;
    pct: number;
  })[];
};
export type Service = {
  id: string;
  name: string;
  group: string;
  url: string;
  proxySlug?: string;
  healthUrl: string;
  probeEnabled: boolean;
  alertOnDown: boolean;
};
export type Settings = {
  node: string;
  hostName: string;
  volumes: Volume[];
  interval: number;
  services: Service[];
  alerts: {
    enabled: boolean;
    services: boolean;
    raid: boolean;
    cpu: number;
    memory: number;
    temperature: number;
    disk: number;
  };
};
export type Traffic = {
  level: string;
  blocked: boolean;
  quotaBytes: number;
  usedBytes: number;
  usedPct: number;
  remainingBytes: number;
  projectedBytes: number;
  period: { daysRemaining: number };
  apps: { appKey: string; bytes: number }[];
};
export type Summary = {
  id: string;
  title: string;
  pluginId: string;
  route: string;
  status: string;
  subtitle: string;
  metrics: { label: string; value: string; tone: string }[];
  items?: { label: string; detail: string }[];
};
export type Probe = { id: string; status: string; latencyMs: number };
export type Shortcut = Pick<Service, "id" | "name" | "group" | "url" | "proxySlug"> & {
  proxyAvailable?: boolean;
  proxyGated?: boolean;
  proxyPort?: number;
  proxyUrl?: string;
  highBandwidth?: boolean;
};
export type Overview = {
  node: string;
  metrics: Metrics;
  alerts: Settings["alerts"];
  historyFault: boolean;
  samples: Sample[];
  cloudTraffic?: Traffic;
  appLabels?: Record<string, string>;
  accessScope: string;
  summaries: Summary[];
  shortcuts: Shortcut[];
  services: { services: Probe[] };
};
