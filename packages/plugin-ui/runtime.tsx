import { createContext, useContext, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { LucideProvider } from "lucide-react";
export interface SDK {
  theme: "light" | "dark";
  onThemeChange: (fn: (theme: string) => void) => () => void;
  signal: AbortSignal;
  stylesManaged: boolean;
  embedded?: boolean;
  apiResponse: (
    path: string,
    options?: { method: "POST"; body: unknown },
    signal?: AbortSignal,
  ) => Promise<Response>;
  apiFetch: <T>(path: string, options?: { method: "POST"; body: unknown }) => Promise<T>;
  toast: (text: string, options?: { tone: "error" | "success" | "info" }) => void;
}
const PortalContext = createContext<HTMLElement | null>(null);
export function usePortalContainer() {
  const target = useContext(PortalContext);
  if (!target) throw Error("Missing Loom portal container");
  return target;
}
async function usePluginStyles(node: HTMLElement, sdk: SDK, id: string, url: string) {
  node.dataset.loomPlugin = id;
  if (sdk.stylesManaged) return;
  const href = new URL("./style.css", url);
  href.search = new URL(url).search;
  const existing = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].find(
    (l) => l.href === href.href,
  );
  if (existing?.sheet) return;
  const sheet = existing ?? document.createElement("link");
  await new Promise<void>((resolve, reject) => {
    sheet.addEventListener("load", () => resolve(), { once: true });
    sheet.addEventListener(
      "error",
      () => {
        sheet.remove();
        reject(Error("插件样式加载失败"));
      },
      { once: true },
    );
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
    <PortalContext.Provider value={portalContainer}>
      <LucideProvider size={16} strokeWidth={1.75}>
        {content}
      </LucideProvider>
    </PortalContext.Provider>,
  );
  return () => {
    stop();
    root.unmount();
    portalContainer.remove();
    app.remove();
  };
}
