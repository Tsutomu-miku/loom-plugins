import { createContext, useContext, useState, useRef, useEffect, type ReactNode } from "react";
import { Badge, Card, Skeleton, Button, AlertDialog, type SDK } from "@loom/plugin-ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Tv, ChevronRight, RefreshCw, type LucideIcon } from "lucide-react";
import type { Show, Sub, Status, List } from "./model";
type Confirmation = { title: string; description: string; danger?: boolean; accept: () => void };
export const Context = createContext<{
  sdk: SDK;
  status: Status;
  list: List;
  open: (s: Show) => void;
  tab: (n: number) => void;
  confirmAction: (c: Confirmation) => void;
  run: <T>(
    key: string,
    path: string,
    body: Record<string, unknown>,
    message?: string,
  ) => Promise<T | undefined>;
  busy: (key: string) => boolean;
} | null>(null);
export function useAnime() {
  return useContext(Context)!;
}
export function read<T>(
  sdk: SDK,
  path: string,
  signal: AbortSignal,
  body?: Record<string, unknown>,
): Promise<T> {
  return sdk.apiResponse("/" + path, body ? { method: "POST", body } : undefined, signal).then(async (r) => {
    const x = await r.json();
    if (!r.ok) throw Error(x.error || "读取失败");
    return x;
  });
}
export function useActions(sdk: SDK) {
  const client = useQueryClient(),
    writes = useRef(new Set<string>()),
    [, render] = useState(0);
  const [modal, confirmAction] = useState<Confirmation>();
  async function run<T>(key: string, path: string, body: Record<string, unknown>, message?: string) {
    if (writes.current.has(key)) return;
    writes.current.add(key);
    render((n) => n + 1);
    try {
      const value = await sdk.apiFetch<T>("/" + path, { method: "POST", body });
      if (sdk.signal.aborted) return;
      const delivery = (value as Sub)?.delivery;
      sdk.toast(message || delivery?.message || "已保存", { tone: delivery ? "info" : "success" });
      if (path !== "refresh")
        void client.invalidateQueries({
          predicate: (q) => ["status", "following", "preview", "detail"].includes(String(q.queryKey[0])),
        });
      else {
        // A cached index can finish before the first status sample.
        await client.invalidateQueries({ queryKey: ["status"] });
        if (!client.getQueryData<Status>(["status"])?.indexing)
          void client.invalidateQueries({
            predicate: (q) => ["season", "preview", "group_coverage"].includes(String(q.queryKey[0])),
          });
      }
      return value;
    } catch (err) {
      if (!sdk.signal.aborted) sdk.toast((err as Error).message, { tone: "error" });
    } finally {
      writes.current.delete(key);
      render((n) => n + 1);
    }
  }
  return {
    run,
    busy: (key: string) => writes.current.has(key),
    confirmAction,
    dialog: modal ? <AlertDialog {...modal} close={() => confirmAction(undefined)} /> : null,
  };
}
export function Cover({ item }: { item: Show }) {
  const { sdk } = useAnime(),
    el = useRef<HTMLSpanElement>(null),
    [visible, show] = useState(false);
  const client = useQueryClient();
  const key = ["poster", item.id];
  const { data: url } = useQuery({
    queryKey: key,
    enabled: !!item.cover && visible,
    staleTime: Infinity,
    gcTime: 300000,
    queryFn: async () => {
      const r = await sdk.apiResponse("/poster/" + item.id, undefined, sdk.signal);
      const blob = await r.blob();
      if (!r.ok || sdk.signal.aborted) throw Error("海报不可用");
      const cache = client.getQueryCache();
      const inactive = cache.findAll({ queryKey: ["poster"], type: "inactive" }).filter((q) => q.state.data);
      while (inactive.length >= 120) cache.remove(inactive.shift()!);
      return URL.createObjectURL(blob);
    },
  });
  const [loaded, setLoaded] = useState(url);
  useEffect(() => {
    if (visible || !item.cover) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) show(true);
      },
      { rootMargin: "120px" },
    );
    observer.observe(el.current!);
    return () => observer.disconnect();
  }, [item.cover, visible]);
  return (
    <span ref={el} className="an-cover">
      <span>{item.title[0]}</span>
      {url && (
        <img
          alt=""
          data-cover={item.id}
          className={loaded === url ? "loaded" : ""}
          src={url}
          onLoad={() => setLoaded(url)}
        />
      )}
    </span>
  );
}
export function Panel({
  title,
  icon: Icon,
  children,
  extra,
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <Card className="an-card">
      <div className="an-line">
        <h2>
          <span className="an-icon">
            <Icon size={18} />
          </span>
          {title}
        </h2>
        {extra}
      </div>
      {children}
    </Card>
  );
}
export function Setting({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="lm-setting-row">
      <span>
        {title}
        <small>{hint}</small>
      </span>
      {children}
    </div>
  );
}
export function Mini({ item, hint }: { item: Show; hint: string }) {
  const { open } = useAnime();
  return (
    <button className="an-mini" onClick={() => open(item)}>
      <Cover item={item} />
      <span>
        <strong>{item.title}</strong>
        <small>{hint}</small>
      </span>
      <ChevronRight />
    </button>
  );
}
export function DeliveryBadge({ sub }: { sub: Sub }) {
  const state = sub.delivery?.state || "";
  const text: Record<string, string> = {
    verified: "蜜柑已确认订阅",
    waiting: "等待字幕",
    checking: "待核实",
    syncing: "同步中",
    manual: "待同步",
    conflict: "组别冲突",
    retry: "同步失败",
  };
  return (
    <Badge
      title={sub.delivery?.message}
      tone={
        state === "verified"
          ? "ok"
          : ["conflict", "retry"].includes(state)
            ? "danger"
            : state
              ? "warn"
              : "neutral"
      }
    >
      {text[state] || (sub.source === "蜜柑" ? "蜜柑导入" : "本地在追")}
    </Badge>
  );
}
export function useUnfollow() {
  const { run, confirmAction } = useAnime();
  return (x: Show) =>
    confirmAction({
      title: "退订并防止自动复订",
      description: x.title + " 将同时从已登录的蜜柑退订。远端若有其他改动会先保留并提示核对。",
      danger: true,
      accept: () =>
        void run("show" + x.id, "unsubscribe", { id: x.id }, "已本地退订，请在防复订名单查看同步状态"),
    });
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="an-empty">
      <Tv size={26} />
      {children}
    </div>
  );
}
export function Loading({ page }: { page: number }) {
  const rows = (
    <Card className="an-list">
      {Array.from({ length: 8 }, (_, i) => (
        <div className="an-placeholder" key={i}>
          <Skeleton className="an-ghost thumb" />
          <Skeleton className="an-ghost bar" />
          <Skeleton className="an-ghost short" />
        </div>
      ))}
    </Card>
  );
  if (page === 5)
    return (
      <>
        <Card className="an-hero">
          <Skeleton className="an-ghost poster" />
          <Skeleton className="an-ghost bar" />
        </Card>
        <div className="an-layout">
          {rows}
          <Skeleton className="an-ghost panel" />
        </div>
      </>
    );
  if (page === 0)
    return (
      <>
        <Skeleton className="an-ghost bar" />
        <Skeleton className="an-ghost short" />
        <div className="an-grid">
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} className="an-stack">
              <Skeleton className="an-ghost poster" />
              <Skeleton className="an-ghost short" />
            </div>
          ))}
        </div>
      </>
    );
  return page === 1 ? (
    rows
  ) : (
    <div className="an-columns">
      <Skeleton className="an-ghost panel" />
      <Skeleton className="an-ghost panel" />
    </div>
  );
}
export function Failure({ query }: { query: { error: Error | null; refetch: () => unknown } }) {
  return (
    <div role="alert" className="an-line">
      {query.error?.message}
      <Button onClick={() => query.refetch()}>
        <RefreshCw />
        重试
      </Button>
    </div>
  );
}
