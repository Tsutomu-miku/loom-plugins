import { useEffect, useRef, useState } from "react";
import { Popover } from "radix-ui";
import { Bell, Inbox, ChevronLeft, Bot, ExternalLink } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PopoverPortal,
  ToggleGroup,
  mountPlugin,
  useSDK,
  type SDK,
} from "@loom/plugin-ui";
import {
  Choice,
  Failure,
  Navigation,
  Workbench,
  useActions,
  useRead,
  useText,
  type Translate,
} from "../../../packages/plugin-ui/workbench";
import { copy } from "./labels";
import { uri, openUrl, inboxPath, levels, signalChanged, signalName } from "./links";
import { openInvestigation } from "./transfer";
import { Snapshot } from "./snapshot";
import { Hooks } from "./hooks";
import { Rules } from "./rules";
type Delivery = {
  name: string;
  type: string;
  pending: boolean;
  ok: boolean;
  unconfirmed: boolean;
  error: string;
  deliveryId: string;
  latencyMs: number;
};
type Item = {
  id: string;
  title: string;
  source: string;
  body: string;
  level: string;
  status: string;
  category: string;
  triage: string;
  url?: string;
  context?: unknown;
  createdAt: number;
  deliveries: Delivery[];
  muteIds?: string[];
};
type Feed = {
  categories: string[];
  unread: number;
  nextOffset?: number;
  groups: { newest: Item; id: string; items: Item[] }[];
};
type Unread = { count: number; critical: boolean; needsAction: number; desktop: boolean; items: Item[] };
function useFeed<T>(path: string) {
  const q = useRead<T>(path, 10000);
  useEffect(() => {
    if (!path) return;
    const refresh = () => {
      void q.refetch();
    };
    window.addEventListener(signalName, refresh);
    return () => window.removeEventListener(signalName, refresh);
  }, [path, q.refetch]);
  return q;
}
function Widget() {
  const sdk = useSDK(),
    t = useText(copy),
    a = useActions(t),
    [open, set] = useState(false);
  const { data: d, error, refetch } = useFeed<Unread>("unread"),
    seen = useRef(new Set<string>()),
    cursor = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!d) return;
    for (const item of [...d.items].reverse()) {
      if (
        d.desktop &&
        cursor.current !== undefined &&
        item.createdAt >= cursor.current &&
        !seen.current.has(item.id) &&
        globalThis.isSecureContext &&
        globalThis.Notification?.permission === "granted"
      ) {
        try {
          const notice = new Notification(item.title, { body: item.body.slice(0, 200), tag: item.id });
          notice.onclick = () => {
            window.focus();
            if (uri(item.url)) openUrl(sdk, item.url);
            else sdk.navigate(inboxPath);
          };
        } catch {
          /* Inbox still available. */
        }
      }
      seen.current.add(item.id);
    }
    cursor.current = Math.max(cursor.current ?? 0, ...d.items.map((i) => i.createdAt));
    if (seen.current.size > 500) seen.current = new Set([...seen.current].slice(-500));
  }, [d, sdk]);
  function read(item?: Item, go = false) {
    a.write(
      item ? "inbox/" + item.id : "read-all",
      item ? "PATCH" : "POST",
      item ? { status: "read" } : {},
      undefined,
      () => {
        signalChanged();
        if (go) {
          set(false);
          openUrl(sdk, item?.url);
        }
      },
    );
  }
  return (
    <Popover.Root
      open={open}
      onOpenChange={(v) => {
        set(v);
        if (v) void refetch();
      }}
    >
      <Popover.Trigger asChild>
        <Button
          className="nc-bell-trigger"
          variant="ghost"
          aria-label={t("bell") + (d?.count ? " (" + d.count + ")" : "")}
        >
          <Bell />
          {!!d?.count && (
            <span className={"nc-bell-count " + (d.critical ? "is-critical" : "")}>
              {d.count > 99 ? "99+" : d.count}
            </span>
          )}
        </Button>
      </Popover.Trigger>
      <PopoverPortal>
        <Popover.Content
          className="lm-card nc-bell-panel"
          align="end"
          sideOffset={8}
          collisionPadding={8}
          aria-label={t("bell")}
        >
          <div className="lm-card-head">
            <h2>{t("bell")}</h2>
            <Badge tone={d?.critical ? "danger" : "neutral"}>
              {t("action")} · {d?.needsAction ?? 0}
            </Badge>
            {!!d?.count && <Button onClick={() => read()}>{t("readAll")}</Button>}
          </div>
          <Failure error={error} retry={refetch} />
          {d?.items.map((i) => (
            <article className="lm-row" key={i.id}>
              <div className="lm-row-main">
                {uri(i.url) ? (
                  <Button className="nc-bell-entry" variant="ghost" onClick={() => read(i, true)}>
                    {i.title}
                  </Button>
                ) : (
                  <strong>{i.title}</strong>
                )}
                <div className="lm-help">
                  {t(i.category)} · {new Date(i.createdAt).toLocaleString(sdk.locale)}
                </div>
              </div>
              <Button onClick={() => read(i)}>{t("read")}</Button>
            </article>
          ))}
          {!d?.items.length && <p>{t(d ? "noUnread" : "load")}</p>}
          <Button
            onClick={() => {
              set(false);
              sdk.navigate(inboxPath);
            }}
          >
            {t("allNotices")}
          </Button>
        </Popover.Content>
      </PopoverPortal>
    </Popover.Root>
  );
}
function Receipt({ d, t }: { d: Delivery; t: Translate }) {
  const status = d.pending ? "pending" : d.ok ? "sent" : d.unconfirmed ? "unconfirmed" : "failed";
  return (
    <Badge tone={d.pending ? "neutral" : d.ok ? "ok" : "danger"}>
      {d.name || d.type} · {t(status)}
      {/^weixin_rejected(?:_(?:ret|errcode)_-?\d{1,10}){0,2}$/.test(d.error) && " · " + d.error}
      {typeof d.latencyMs === "number" && " · " + d.latencyMs + " ms"}
      {!d.ok && /^[a-f0-9]{8}-/.test(d.deliveryId) && " · #" + d.deliveryId.slice(0, 8)}
    </Badge>
  );
}
function Page() {
  const sdk = useSDK(),
    t = useText({ ...copy, hooks: ["外部入站", "Inbound webhooks"] }),
    a = useActions(t);
  const [tab, setTab] = useState(
    new URLSearchParams(location.search).get("tab") === "rules" ? "rules" : "inbox",
  );
  const [index, setIndex] = useState(0),
    [category, setCategory] = useState(""),
    [level, setLevel] = useState(""),
    [offsets, setOffsets] = useState([0]),
    [selected, pick] = useState(""),
    [detail, show] = useState(false);
  const states = ["unread", "all", "archived"];
  const q = useFeed<Feed>(
    tab === "inbox"
      ? "inbox?" +
          new URLSearchParams({ status: states[index], category, level, offset: String(offsets.at(-1)) })
      : "",
  );
  const data = q.data,
    items = data?.groups.flatMap((g) => g.items) || [],
    item = items.find((i) => i.id === selected) ?? items.find((i) => i.triage !== "noise") ?? items[0];
  const back = useRef<HTMLButtonElement>(null),
    row = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (detail && back.current?.offsetWidth) back.current.focus();
    else if (selected && !detail) row.current?.focus({ preventScroll: true });
  }, [detail, selected]);
  function filter() {
    setOffsets([0]);
    show(false);
  }
  function mark(path: string, body = {}, method: "POST" | "PATCH" | "DELETE" = "POST", go = false) {
    a.write(path, method, body, undefined, () => {
      signalChanged();
      if (go) openUrl(sdk, item?.url);
    });
  }
  function preview(i: Item) {
    return (
      <button
        key={i.id}
        className="nc-preview"
        ref={i === item ? row : null}
        aria-pressed={i.id === item?.id}
        onClick={() => {
          pick(i.id);
          show(true);
        }}
      >
        <span>
          <i data-unread={i.status === "unread"} />
          {i.source || t(i.category)}
          <time>{new Date(i.createdAt).toLocaleString(sdk.locale)}</time>
        </span>
        <strong>{i.title}</strong>
        <small>{i.body || t(i.level)}</small>
      </button>
    );
  }
  function group(key: string) {
    const groups = data!.groups.filter((g) => (g.newest.triage ?? "fyi") === key),
      rows = groups.flatMap((g) => g.items);
    if (!rows.length) return null;
    const list = groups.map((g) =>
      g.items.length === 1 ? (
        preview(g.newest)
      ) : (
        <details key={g.id} className="nc-group">
          <summary>
            <strong>{g.newest.title}</strong> <Badge>{g.items.length}</Badge> {t(g.newest.category)} ·{" "}
            {new Date(g.newest.createdAt).toLocaleString(sdk.locale)}
          </summary>
          {g.items.map(preview)}
        </details>
      ),
    );
    if (key === "noise")
      return (
        <details key={key} className="nc-triage nc-triage-noise">
          <summary>
            {t(key)} · {t("folded")} {rows.length}
          </summary>
          {list}
        </details>
      );
    return (
      <section key={key} className={"nc-triage nc-triage-" + key}>
        <header className="nc-triage-heading">
          <h2>{t(key)}</h2>
          <Badge tone={key === "action" ? "warn" : "neutral"}>{rows.length}</Badge>
          {key === "fyi" && rows.some((i) => i.status === "unread") && (
            <Button variant="ghost" onClick={() => mark("read-all", { triage: key })}>
              {t("markFyi")}
            </Button>
          )}
        </header>
        {list}
      </section>
    );
  }
  const path = "inbox/" + item?.id;
  return (
    <section className="lm-page nc-page">
      <header className="lm-page-head">
        {!sdk.embedded && <h1 className="lm-title">{t("title")}</h1>}
        {tab === "inbox" && (
          <div className="lm-actions">
            <Button disabled={!data?.unread || a.busy} onClick={() => mark("read-all")}>
              {t("readAll")}
            </Button>
            <Button variant="primary" disabled={a.busy} onClick={() => mark("test")}>
              {t("test")}
            </Button>
          </div>
        )}
      </header>
      <Navigation tabs={["inbox", "rules", "hooks"]} value={tab} change={setTab} t={t} />
      {tab === "rules" ? (
        <Rules t={t} />
      ) : tab === "hooks" ? (
        <Hooks />
      ) : (
        <section className="nc-inbox">
          <Failure error={q.error} retry={q.refetch} />
          <div className="nc-filters">
            <ToggleGroup
              value={index}
              change={(v) => {
                filter();
                setIndex(v);
              }}
              labels={states.map((k) => t(k) + (k === "unread" ? " (" + (data?.unread ?? 0) + ")" : ""))}
              label={t("inbox")}
            />
            <Choice
              label={t("category")}
              value={category}
              change={(v) => {
                filter();
                setCategory(v);
              }}
              options={[...new Set(["", category, ...(data?.categories || [])])].map((k) => [
                k,
                t(k || "all"),
              ])}
            />
            <Choice
              label={t("level")}
              value={level}
              change={(v) => {
                filter();
                setLevel(v);
              }}
              options={["", ...levels].map((k) => [k, t(k || "all")])}
            />
          </div>
          <div className={"nc-split " + (detail && item?.id === selected ? "is-detail" : "")}>
            <Card className="nc-feed">
              {items.length ? (
                ["action", "fyi", "noise"].map(group)
              ) : (
                <EmptyState icon={Inbox} title={t(q.isLoading ? "load" : "empty")} />
              )}
              <div className="lm-actions">
                {offsets.length > 1 && (
                  <Button onClick={() => setOffsets(offsets.slice(0, -1))}>{t("previousPage")}</Button>
                )}
                {data?.nextOffset != null && (
                  <Button onClick={() => setOffsets([...offsets, data.nextOffset!])}>{t("nextPage")}</Button>
                )}
              </div>
            </Card>
            <Card className="nc-detail">
              {item && (
                <>
                  <Button ref={back} variant="ghost" data-back="" onClick={() => show(false)}>
                    <ChevronLeft />
                    {t("返回列表", "Back")}
                  </Button>
                  <article className="lm-row nc-item" key={item.id}>
                    <div className="lm-row-main">
                      <strong>{item.title}</strong>
                      <div className="nc-meta lm-actions">
                        <Badge>{t(item.category)}</Badge>
                        <Badge
                          tone={item.level === "error" ? "danger" : item.level === "warn" ? "warn" : "brand"}
                        >
                          {t(item.level)}
                        </Badge>
                        {item.source} · {new Date(item.createdAt).toLocaleString(sdk.locale)}
                      </div>
                      <p className="nc-body">{item.body}</p>
                      {item.deliveries.map((d, i) => (
                        <Receipt key={i} d={d} t={t} />
                      ))}
                      {!!item.context && <Snapshot context={item.context} title={t("snapshot")} />}
                    </div>
                    <div className="lm-actions">
                      {(!!item.context || ["warn", "error"].includes(item.level)) &&
                        document.querySelector('.nav-row[href="/p/loom-bot"]') && (
                          <Button
                            data-investigate=""
                            onClick={() => {
                              try {
                                openInvestigation(item);
                              } catch {
                                sdk.toast(t("investigationFailed"));
                              }
                            }}
                          >
                            <Bot />
                            {t("investigate")}
                          </Button>
                        )}
                      {uri(item.url) && (
                        <Button
                          onClick={() =>
                            item.status === "unread"
                              ? mark(path, { status: "read" }, "PATCH", true)
                              : openUrl(sdk, item.url)
                          }
                        >
                          <ExternalLink />
                          {t("open")}
                        </Button>
                      )}
                      {item.status === "unread" && (
                        <Button onClick={() => mark(path, { status: "read" }, "PATCH")}>
                          {t(item.triage === "action" ? "handled" : "read")}
                        </Button>
                      )}
                      {item.triage !== "noise" ? (
                        <Button onClick={() => mark(path + "/mute")}>{t("muteSimilar")}</Button>
                      ) : item.muteIds?.length === 1 ? (
                        <Button onClick={() => mark("mutes/" + item.muteIds![0], {}, "DELETE")}>
                          {t("unmute")}
                        </Button>
                      ) : (
                        <Button onClick={() => setTab("rules")}>{t("manageMutes")}</Button>
                      )}
                      {item.status !== "archived" && (
                        <Button onClick={() => mark(path, { status: "archived" }, "PATCH")}>
                          {t("archive")}
                        </Button>
                      )}
                    </div>
                  </article>
                </>
              )}
            </Card>
          </div>
        </section>
      )}
    </section>
  );
}
export function mountPage(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "notification-center",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
export function mountBell(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "notification-center",
    import.meta.url,
    <Workbench>
      <Widget />
    </Workbench>,
  );
}
