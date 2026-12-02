const inputSchema = { type: "object", additionalProperties: false };
const action = (id, fqn, label, labelEn, input = {}, timeoutSeconds = 120) => ({ id, type: "action", fqn, label, labelEn, input, timeoutSeconds });
const message = (label, labelEn, title, body) => ({ id: "notice", type: "notify", label, labelEn, title, body, level: "info", category: "ops" });

export const templates = [
  {
    id: "nas-morning", name: "每日 NAS 健康与云端流量晨报", nameEn: "Daily NAS and cloud traffic report",
    description: "读取 NAS 负载、内存、存储与腾讯云用量。", descriptionEn: "Summarize CPU, memory, storage and cloud traffic.",
    steps: [
      action("nas", "nas-dashboard.overview", "读取 NAS 硬件概览", "Read NAS overview", { includeSummaries: false }),
      action("traffic", "reverse-proxy.cloud_traffic", "查询云端流量", "Check cloud traffic"),
      message("发送 NAS 晨报", "Send NAS report", "NAS 运行晨报",
        "CPU {{steps.nas.data.metrics.cpu.pct | pct | default}} · 内存 {{steps.nas.data.metrics.memory.pct | pct | default}}\n" +
        "首个存储卷 {{steps.nas.data.metrics.volumes.0.pct | pct | default}}\n" +
        "本月云端 {{steps.traffic.data.usedBytes | gb | default}} / {{steps.traffic.data.quotaBytes | gb | default}}"),
    ],
  },
  {
    id: "docker-weekly", name: "每周 Docker 镜像巡检", nameEn: "Weekly Docker image check",
    description: "仅在有镜像更新时发出提醒。", descriptionEn: "Notify only when an image update is available.",
    steps: [
      action("images", "docker-manager.check_updates", "检查 Docker 镜像更新", "Check Docker image updates", {}, 900),
      { id: "available", type: "condition", label: "是否存在可更新镜像", labelEn: "Updates available?", op: "contains",
        left: "{{steps.images.data.items.status}}", right: "update_available", onFalse: "stop_ok" },
      message("发送更新提醒", "Send update alert", "Docker 镜像有更新", "有容器镜像可更新。请打开 Loom 的 Docker 管理查看明细。"),
    ],
  },
  {
    id: "media-overview", name: "影音连接器状态速览", nameEn: "Media connector overview",
    description: "汇总已启用连接器的名称与状态。", descriptionEn: "Summarize enabled connectors and their status.",
    steps: [
      action("media", "connectors.list", "读取连接器状态", "Read connector status"),
      message("发送连接器速览", "Send connector overview", "影音连接器速览", "{{steps.media.data.connectors | len | default:0}} 个启用\n" +
        "名称 {{steps.media.data.connectors.name | join | default}}\n最近探活结果（true/false） {{steps.media.data.connectors.lastCheck.ok | join | default}}"),
    ],
  },
];

export function fromTemplate(id, locale) {
  const template = templates.find(row => row.id === id);
  if (!template) return;
  const en = locale === "en";
  return {
    name: en ? template.nameEn : template.name, description: en ? template.descriptionEn : template.description,
    enabled: false, inputsSchema: structuredClone(inputSchema),
    steps: structuredClone(template.steps).map(({ labelEn, ...step }) => ({ ...step, label: en ? labelEn : step.label })),
  };
}
