import { useEffect, useState, useRef } from "react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Tabs, Input, mountPlugin, type SDK } from "@loom/plugin-ui";
import { ArrowLeft, Search, X } from "lucide-react";
import { tabs, type Show, type Status, type List } from "./model";
import { Context, read, Loading, Failure, useActions } from "./shared";
import { Discover, Following, Groups } from "./library";
import { DetailPage } from "./detail";
import { Rules, Accounts } from "./settings";

function App({ sdk, container }: { sdk: SDK; container: HTMLElement }) {
  const [page, setPage] = useState(0),
    [show, setShow] = useState<Show>(),
    [q, setQ] = useState(""),
    [keyword, search] = useState("");
  const [filter, filterBy] = useState({ mode: 0, day: 0, quarter: "", sort: 0, scope: 0, kind: 0 });
  const actions = useActions(sdk);
  const state = useQuery({
    queryKey: ["status"],
    queryFn: ({ signal }) => read<Status>(sdk, "status", signal),
    refetchInterval: (q) => (q.state.data?.indexing ? 1500 : false),
  });
  const list = useQuery({
    queryKey: ["following"],
    queryFn: ({ signal }) => read<List>(sdk, "following", signal),
    refetchInterval: (q) => {
      const l = q.state.data;
      return l &&
        [...l.items, ...l.blocked].some(
          (s) => s.delivery?.state === "syncing" || s.delivery?.state === "checking",
        )
        ? 2000
        : false;
    },
  });
  const scroll = () => container.closest(".stage") ?? document.documentElement;
  const origin = useRef<{ top: number; id?: number }>({ top: 0, id: undefined });
  function open(x: Show) {
    origin.current = { top: scroll().scrollTop, id: x.id };
    setShow(x);
    scroll().scrollTop = 0;
  }
  function back() {
    setShow(undefined);
    requestAnimationFrame(() => {
      scroll().scrollTop = origin.current.top;
      container
        .querySelector<HTMLElement>(
          '[data-act="open:' + origin.current.id + '"],[data-show="' + origin.current.id + '"] .an-mini',
        )
        ?.focus({ preventScroll: true });
    });
  }
  function clear() {
    setQ("");
    search("");
  }
  function tab(n: number) {
    if (n === page && show) return back();
    setPage(n);
    clear();
    setShow(undefined);
    scroll().scrollTop = 0;
  }
  useEffect(() => {
    if (show) container.querySelector<HTMLButtonElement>("[data-act=back]")?.focus({ preventScroll: true });
  }, [show, container]);
  const common = {
    q: q.trim().toLowerCase(),
    filter,
    set: (patch: Partial<typeof filter>) => filterBy((old) => ({ ...old, ...patch })),
  };
  const status = state.data;
  const client = useQueryClient(),
    prior = useRef(false);
  useEffect(() => {
    if (prior.current && !status?.indexing)
      void client.invalidateQueries({
        predicate: (q) => ["season", "preview", "group_coverage"].includes(String(q.queryKey[0])),
      });
    prior.current = !!status?.indexing;
  }, [client, status?.indexing]);
  const contents =
    !list.data && (show || page === 1) ? (
      <Loading page={show ? 5 : 1} />
    ) : show ? (
      <>
        <div>
          <Button variant="ghost" data-act="back" onClick={back}>
            <ArrowLeft />
            {tabs[page]}
          </Button>
        </div>
        <DetailPage id={show.id} />
      </>
    ) : page === 0 ? (
      <Discover {...common} keyword={keyword} clear={clear} />
    ) : page === 1 ? (
      <Following {...common} />
    ) : page === 2 ? (
      <Groups {...common} />
    ) : page === 3 ? (
      <Rules />
    ) : (
      <Accounts />
    );
  return (
    <div
      className="lm-page an-page"
      onKeyDown={(e) => {
        if (
          e.key !== "Escape" ||
          e.nativeEvent.isComposing ||
          e.defaultPrevented ||
          !container.firstElementChild?.contains(e.target as Node)
        )
          return;
        if (show) back();
        else clear();
      }}
    >
      <header className="lm-page-head">
        {!sdk.embedded && <h1 className="lm-title">追番</h1>}
        <div className="lm-actions">
          <Tabs.Root value={String(page)} onValueChange={(v) => tab(+v)} asChild>
            <nav>
              <Tabs.List className="lm-tabs" aria-label="追番导航">
                {tabs.map((t, i) => (
                  <Tabs.Trigger
                    key={t}
                    className="lm-tab"
                    data-act={"tab:" + i}
                    value={String(i)}
                    onClick={() => {
                      if (show && i === page) back();
                    }}
                  >
                    {t}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>
            </nav>
          </Tabs.Root>
          {!show && page < 3 && (
            <form
              id="search"
              onSubmit={(e) => {
                e.preventDefault();
                if (page === 0) search(q.trim());
              }}
            >
              <button aria-label="搜索">
                <Search />
              </button>
              <Input
                name="keyword"
                aria-label="搜索"
                placeholder={["搜索番剧", "搜索在追或字幕组", "搜索字幕组"][page]}
                maxLength={80}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  if (!e.target.value) search("");
                }}
              />
              {q && (
                <button type="button" aria-label="清除搜索" onClick={clear}>
                  <X />
                </button>
              )}
            </form>
          )}
        </div>
      </header>
      {state.isError && <Failure query={state} />}
      {list.isError && <Failure query={list} />}
      {status ? (
        <Context.Provider
          value={{ ...actions, sdk, status, list: list.data ?? { items: [], blocked: [] }, open, tab }}
        >
          {status.mikan === "expired" && page !== 4 && (
            <Button onClick={() => tab(4)}>蜜柑账号已过期，重新登录</Button>
          )}
          <div
            className="an-stack an-enter"
            id={show ? "show-detail" : "anime-content"}
            key={show?.id ? "detail" + show.id : page}
          >
            {contents}
          </div>
          {actions.dialog}
        </Context.Provider>
      ) : !state.error && !list.error ? (
        <Loading page={page} />
      ) : null}
    </div>
  );
}
export async function mountPage(node: HTMLElement, sdk: SDK) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, staleTime: 10000, gcTime: 90000 },
    },
  });
  const stop = client.getQueryCache().subscribe((e) => {
    if (e.type === "removed" && e.query.queryKey[0] === "poster" && typeof e.query.state.data === "string")
      URL.revokeObjectURL(e.query.state.data);
  });
  const dispose = await mountPlugin(
    node,
    sdk,
    "anime",
    import.meta.url,
    <QueryClientProvider client={client}>
      <App sdk={sdk} container={node} />
    </QueryClientProvider>,
  );
  return () => {
    dispose?.();
    client.clear();
    stop();
  };
}
