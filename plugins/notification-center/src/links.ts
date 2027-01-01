import type { SDK } from "@loom/plugin-ui";
export const signalName = "loom:notification-center-changed";
export const inboxPath = "/p/notification-center";
export const levels = ["info", "warn", "error"];
export const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
export const signalChanged = () => window.dispatchEvent(new Event(signalName));
export function uri(raw?: string) {
  if (typeof raw !== "string" || /[\u0000-\u0020\\]/.test(raw)) return undefined;
  if (/^\/(?!\/)/.test(raw)) return { path: raw };
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" && !url.username && !url.password) return { external: url.href };
  } catch {
    /* Invalid links are omitted. */
  }
}
export function openUrl(sdk: SDK, raw?: string) {
  const target = uri(raw);
  if (target?.path && /[?#]/.test(target.path)) globalThis.location.assign(target.path);
  else if (target?.path) sdk.navigate(target.path);
  if (target?.external) window.open(target.external, "_blank", "noopener,noreferrer");
}
