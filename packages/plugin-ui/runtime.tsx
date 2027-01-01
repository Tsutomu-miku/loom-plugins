import { createContext, useContext, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { LucideProvider } from "lucide-react";
import type { SDK } from "@loom/plugin-sdk";
export type * from "@loom/plugin-sdk";
const SDKContext = createContext<SDK | null>(null);
export function useSDK() {
  const sdk = useContext(SDKContext);
  if (!sdk) throw Error("Missing Loom SDK");
  return sdk;
}
export function useToast(): SDK["toast"] {
  const sdk = useSDK();
  return (text, options) => {
    if (!sdk.signal.aborted) sdk.toast(text, options);
  };
}
const PortalContext = createContext<HTMLElement | null>(null);
export function usePortalContainer() {
  const target = useContext(PortalContext);
  if (!target) throw Error("Missing Loom portal container");
  return target;
}
async function usePluginStyles(node: HTMLElement, sdk: SDK, id: string, url: string) {
  node.dataset.loomPlugin = id;
  if (sdk.stylesManaged || sdk.signal.aborted) return;
  const href = new URL("./style.css", url);
  href.search = new URL(url).search;
  const existing = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].find(
    (l) => l.href === href.href,
  );
  if (existing?.sheet) return;
  const sheet = existing ?? document.createElement("link");
  await new Promise<void>((resolve, reject) => {
    // One cancelled mount must not discard a shared in-flight stylesheet.
    function cleanup() {
      sheet.removeEventListener("load", loaded);
      sheet.removeEventListener("error", failed);
      sdk.signal.removeEventListener("abort", loaded);
    }
    function loaded() {
      cleanup();
      resolve();
    }
    function failed() {
      cleanup();
      sheet.remove();
      reject(Error("插件样式加载失败"));
    }
    sheet.addEventListener("load", loaded);
    sheet.addEventListener("error", failed);
    sdk.signal.addEventListener("abort", loaded);
    if (!existing) {
      sheet.href = href.href;
      sheet.rel = "stylesheet";
      document.head.append(sheet);
    }
  });
}
export async function mountPlugin(node: HTMLElement, sdk: SDK, id: string, url: string, content: ReactNode) {
  await usePluginStyles(node, sdk, id, url);
  if (sdk.signal.aborted) return;
  const app = document.createElement("div"),
    portalContainer = document.createElement("div");
  portalContainer.dataset.slot = "portal";
  node.append(app, portalContainer);
  const theme = (value: string) => {
    node.dataset.pluginTheme = value;
  };
  theme(sdk.theme);
  const stop = sdk.onThemeChange(theme);
  const root = createRoot(app);
  root.render(
    <SDKContext.Provider value={sdk}>
      <PortalContext.Provider value={portalContainer}>
        <LucideProvider size={16} strokeWidth={1.75}>
          {content}
        </LucideProvider>
      </PortalContext.Provider>
    </SDKContext.Provider>,
  );
  return () => {
    stop();
    root.unmount();
    portalContainer.remove();
    app.remove();
  };
}
