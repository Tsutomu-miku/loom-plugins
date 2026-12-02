export function weixinBatchText({ code, items }) {
  return [
    "【待你确认 · 共 " + items.length + " 项（10 分钟内有效）】",
    ...items.map(item => item.number + ". " + item.label + (item.detail ? " · " + item.detail : "")),
    "",
    "只有一个待审批批次时，回复「同意」「拒绝」处理整批，或回复「同意 1 2」处理指定项。多批次时请带上批次码。",
    "快速复制：",
    "```",
    "同意 " + code,
    "```",
  ].join("\n");
}
