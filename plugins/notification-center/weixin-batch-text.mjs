const fence = "\x60\x60\x60";

export function weixinBatchCommands(code, numbers = []) {
  const args = code + (numbers.length ? " " + numbers.join(" ") : "");
  return ["快捷复制通过：", fence, "/approve " + args, fence,
    "快捷复制拒绝：", fence, "/reject " + args, fence].join("\n");
}

export function weixinBatchText({ code, items, expires, scoped }, now = Date.now()) {
  const minutes = Math.max(1, Math.ceil((expires - now) / 60000));
  const pending = items.filter(item => !item.closed);
  return [
    "【待审批 · 共 " + pending.length + " 项（" + minutes + " 分钟内有效）】",
    ...pending.map(item => item.number + ". " + item.label + (item.detail ? " · " + item.detail : "")),
    "",
    weixinBatchCommands(code, scoped ? pending.map(item => item.number) : []),
    "按项处理：/approve " + code + " " + pending.slice(0, 2).map(item => item.number).join(" ") + " · 查看全部：/approvals",
  ].join("\n");
}
