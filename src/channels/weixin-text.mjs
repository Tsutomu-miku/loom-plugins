import { externalText } from "../context/external-text.mjs";

function safeLink(value) {
  if (typeof value !== "string" || value.length > 2048 || !/^https?:\/\//i.test(value)) return "";
  try {
    const url = new URL(value);
    return url.username || url.password ? "" : externalText(url.href, 2048);
  } catch { return ""; }
}

function readItem(item, depth = 0) {
  if (!item || typeof item !== "object" || depth > 2) return "";
  const direct = item.type === 1 ? item.text_item?.text : undefined;
  const link = item.link_item;
  const structuredLink = link && safeLink(link.url ?? link.link);
  const reference = item.ref_msg;
  const quote = reference && (readItem(reference.message_item, depth + 1) || externalText(reference.title, 500));
  const forwarded = Array.isArray(item.forward_item?.item_list) ? item.forward_item.item_list
    .slice(0, 12).map(child => readItem(child, depth + 1)).filter(Boolean).join("\n") : "";
  const text = depth ? externalText(direct, 16000) : typeof direct === "string"
    ? direct.slice(0, 16000).replace(/[\p{Cc}\p{Cf}]/gu, char => "\t\n\r".includes(char) ? char : "").trim() : "";
  return [text, structuredLink && "[链接] " + [externalText(link.title, 200), structuredLink].filter(Boolean).join(" "),
    quote && "[引用] " + quote, forwarded && "[转发] " + forwarded].filter(Boolean).join("\n").slice(0, 16000);
}

export function weixinInboundText(items) {
  return (Array.isArray(items) ? items.slice(0, 64) : []).map(item => readItem(item)).filter(Boolean)
    .join("\n").slice(0, 16000);
}
