import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge, Button, Card, Collapsible, DropdownMenu, Select, ToggleGroup } from "@loom/plugin-ui";
import {
  Star,
  CalendarDays,
  Check,
  Plus,
  Users,
  ChevronDown,
  RefreshCw,
  ChevronRight,
  Ban,
  Loader2,
  ArrowLeft,
} from "lucide-react";
import { quarter, now, day, days, date, period, type Show, type Sub } from "./model";
import {
  Cover,
  Mini,
  Empty,
  Loading,
  Panel,
  Failure,
  read,
  useAnime,
  useUnfollow,
  DeliveryBadge,
} from "./shared";
type Filter = { mode: number; quarter: string; day: number; sort: number; scope: number; kind: number };
type Props = { q: string; filter: Filter; set: (x: Partial<Filter>) => void };
function useSeason(n: number) {
  const { sdk } = useAnime();
  return useQuery({
    queryKey: ["season", n],
    queryFn: ({ signal }) => read<{ items: Show[] }>(sdk, "browse_season", signal, period(n)),
  });
}
const latest = (a: { updated?: string }, b: { updated?: string }) =>
  (b.updated || "").localeCompare(a.updated || "");
const labels = ["全部日期", "周一", "周二", "周三", "周四", "周五", "周六", "周日", "剧场版", "OVA"];
const quarters: [string, string][] = Array.from({ length: 56 }, (_, i) => {
  const q = quarter - i;
  return [String(q), Math.floor(q / 4) + " 年" + "冬春夏秋"[q % 4] + "季"];
});
function Tile({ item: x, sub }: { item: Show; sub?: Sub }) {
  const { open, busy, run } = useAnime(),
    id = "show" + x.id;
  const following = !!sub;
  return (
    <article className="an-tile">
      <div className="an-frame">
        <button className="an-poster" aria-label={x.title} data-act={"open:" + x.id} onClick={() => open(x)}>
          <Cover item={x} />
          {!!x.score && (
            <Badge className="score">
              <Star size={13} />
              {x.score.toFixed(1)}
            </Badge>
          )}
        </button>
        <button
          className={"an-plus " + (following ? "is-on" : "")}
          aria-label={(following ? "查看 " : "追番 ") + x.title}
          disabled={busy(id)}
          onClick={() => (following ? open(x) : void run(id, "subscribe", { id: x.id }))}
        >
          {busy(id) || sub?.delivery?.state === "syncing" ? (
            <Loader2 className="ui-spin" />
          ) : following ? (
            <Check size={19} />
          ) : (
            <Plus size={20} />
          )}
        </button>
      </div>
      <button className="an-caption" onClick={() => open(x)}>
        <strong title={x.title}>{x.title}</strong>
        <small>
          {day(x)} ·{" "}
          {x.updated
            ? date(x.updated).slice(0, 5) + " 更新"
            : x.date
              ? x.date.slice(5) + " 开播"
              : "开播待定"}
        </small>
      </button>
    </article>
  );
}
export function Discover({ filter: f, set, keyword, clear }: Props & { keyword: string; clear: () => void }) {
  const { sdk, list, status, run } = useAnime(),
    season = useSeason(+(f.quarter || quarter));
  const requested = useRef(false);
  useEffect(() => {
    if (
      !requested.current &&
      !status.indexing &&
      (!f.quarter || +f.quarter === quarter) &&
      season.data?.items.some((x) => x.updated && x.cn === undefined)
    ) {
      requested.current = true;
      void run("refresh", "refresh", {}, "正在补全本季索引");
    }
  }, [season.data, status.indexing, f.quarter, run]);
  const search = useQuery({
    queryKey: ["search", keyword],
    enabled: !!keyword,
    queryFn: ({ signal }) => read<{ items: Show[] }>(sdk, "search", signal, { keyword }),
  });
  const data = keyword ? search : season,
    subs = new Map(list.items.map((s) => [s.id, s]));
  const items = (data.data?.items || []).filter(
    (x) =>
      keyword ||
      !f.day ||
      (f.day < 8
        ? day(x) === labels[f.day]
        : f.day === 8
          ? /剧场|movie/i.test(x.type || "")
          : /ova|oad/i.test(x.type || "")),
  );
  const today = now.getUTCDay();
  const sets: [string, Show[]][] = keyword
    ? [["搜索结果", items]]
    : f.mode === 1
      ? [["最新发布", items.filter((x) => x.updated).sort(latest)]]
      : f.mode === 2
        ? [["高分新番", items.filter((x) => x.score).sort((a, b) => b.score! - a.score!)]]
        : [...Array.from({ length: 7 }, (_, i) => days[(today + i) % 7]), "其他"].map((label) => [
            label,
            items.filter((x) => (label === "其他" ? !days.includes(day(x)) : day(x) === label)).sort(latest),
          ]);
  return (
    <>
      <div className="an-line an-toolbar">
        {keyword ? (
          <Button onClick={clear}>
            <ArrowLeft />
            返回番表
          </Button>
        ) : (
          <>
            <ToggleGroup
              label="发现方式"
              labels={["放送日历", "最新发布", "高分新番"]}
              value={f.mode}
              change={(mode) => set({ mode })}
            />
            <div className="an-controls">
              <Select
                label="季度"
                options={quarters}
                value={f.quarter || String(quarter)}
                change={(quarter) => set({ quarter })}
              />
              <Select
                label="放送日"
                options={labels.map((s, i) => [String(i), s])}
                value={String(f.day)}
                change={(v) => set({ day: +v })}
              />
            </div>
          </>
        )}
      </div>
      {data.isError ? (
        <Failure query={data} />
      ) : !data.data ? (
        <Loading page={0} />
      ) : !sets.some(([, v]) => v.length) ? (
        <Empty>
          暂无匹配番剧
          <Button
            onClick={() => {
              clear();
              set({ mode: 0, day: 0 });
            }}
          >
            查看全部
          </Button>
        </Empty>
      ) : (
        sets.map(
          ([k, v]) =>
            v.length > 0 && (
              <section className="an-shelf" key={k}>
                <h2>
                  <CalendarDays size={18} />
                  {k}
                  {k === days[today] && <Badge tone="brand">今日放送</Badge>}
                  <small>{v.length} 部</small>
                </h2>
                <div className="an-grid">
                  {v.map((x) => (
                    <Tile key={x.id} item={x} sub={subs.get(x.id)} />
                  ))}
                </div>
              </section>
            ),
        )
      )}
    </>
  );
}
function FollowRow({ x }: { x: Sub }) {
  const { open, run, busy, tab, status } = useAnime(),
    unfollow = useUnfollow();
  const item = { id: x.id, title: x.title, cover: x.cover };
  const ep = x.latest,
    state = x.delivery?.state;
  const wait = ep?.status === "waiting_bilingual";
  return (
    <article className="an-follow-row" data-show={x.id}>
      <Mini
        item={item}
        hint={(x.groups.length ? "指定" : "跨组") + " · " + (x.groupNames?.join("、") || "等待选组")}
      />
      <div className="an-episode">
        <b>{ep?.episode ? "第 " + ep.episode + " 集" : "待更新"}</b>
        <Badge tone={wait ? "warn" : ep?.language?.includes("双语") ? "brand" : "neutral"}>
          {wait
            ? "等双语 " + Math.max(0, Math.ceil(((ep.due || 0) - Date.now()) / 3600000)) + "h"
            : ep?.language || "暂无匹配"}
        </Badge>
      </div>
      <small className="an-time">{date(x.updated)}</small>
      <div className="an-meta">
        <DeliveryBadge sub={x} />
        {state === "conflict" || (state === "manual" && status.mikan !== "connected") ? (
          <Button onClick={() => tab(4)}>核对</Button>
        ) : (
          ["manual", "retry", "checking"].includes(state || "") && (
            <Button busy={busy("show" + x.id)} onClick={() => run("show" + x.id, "retry", { id: x.id })}>
              重试
            </Button>
          )
        )}
      </div>
      <div className="an-menu">
        <DropdownMenu
          items={[
            { label: "查看详情", icon: <ChevronRight />, action: () => open(item) },
            { label: "退订", icon: <Ban />, danger: true, action: () => unfollow(item) },
          ]}
        />
      </div>
    </article>
  );
}
export function Following({ q, filter: f, set }: Props) {
  const {
    list: { items, blocked },
    tab,
    run,
    open,
    busy,
  } = useAnime();
  const needs = (x: Sub) =>
    !!(
      (x.delivery && x.delivery.state !== "verified") ||
      x.waiting ||
      x.latest?.status === "waiting_bilingual"
    );
  const visible = items
    .filter(
      (x) =>
        (!f.scope ||
          (f.scope === 1
            ? x.updated &&
              x.seasons?.some((v) => v.year === period(quarter).year && v.season === "冬春夏秋"[quarter % 4])
            : needs(x))) &&
        [x.title, ...(x.groupNames || [])].join(" ").toLowerCase().includes(q),
    )
    .sort(
      f.sort === 0
        ? latest
        : f.sort === 1
          ? (a, b) => days.indexOf(day(a)) - days.indexOf(day(b))
          : (a, b) => b.since - a.since,
    );
  return (
    <>
      <div className="an-line an-toolbar">
        <ToggleGroup
          label="筛选在追"
          value={f.scope}
          change={(scope) => set({ scope })}
          labels={["全部 " + items.length, "本季追更", "等待或异常 " + items.filter(needs).length]}
        />
        <div className="an-controls">
          <Select
            label="排序"
            value={String(f.sort)}
            change={(v) => set({ sort: +v })}
            options={[
              ["0", "最近更新"],
              ["1", "放送日"],
              ["2", "加入时间"],
            ]}
          />
          <Button onClick={() => tab(4)}>
            <RefreshCw />
            同步订阅
          </Button>
        </div>
      </div>
      <Card className="an-list">
        <div className="an-follow-row an-head">
          <span>番剧及字幕组</span>
          <span>最新集</span>
          <span>更新时间</span>
          <span>同步状态</span>
        </div>
        {visible.map((x) => (
          <FollowRow key={x.id} x={x} />
        ))}
        {!visible.length && (
          <Empty>
            暂无匹配的追番<Button onClick={() => tab(0)}>发现新番</Button>
          </Empty>
        )}
      </Card>
      <Collapsible.Root className="lm-card an-card">
        <Collapsible.Trigger className="an-expand">
          防复订名单 · {blocked.length}
          <ChevronDown />
        </Collapsible.Trigger>
        <Collapsible.Content>
          {blocked.map((x) => (
            <div className="an-line" key={x.id}>
              <Button onClick={() => open({ id: x.id, title: x.title })}>{x.title}</Button>
              <small>{x.delivery?.message}</small>
              {x.delivery?.state === "conflict" ? (
                <Button onClick={() => tab(4)}>查看差异</Button>
              ) : (
                ["retry", "checking"].includes(x.delivery?.state || "") && (
                  <Button onClick={() => run("show" + x.id, "retry", { id: x.id })}>重新核对退订</Button>
                )
              )}
              <Button
                busy={busy("show" + x.id)}
                onClick={() => run("show" + x.id, "unblock", { id: x.id }, "已移出名单，未重新追番")}
              >
                移出名单
              </Button>
            </div>
          ))}
        </Collapsible.Content>
      </Collapsible.Root>
    </>
  );
}
export function Groups({ q, filter: f, set }: Props) {
  const {
    sdk,
    status: { rule: r, indexing },
    run,
    busy,
  } = useAnime();
  const season = useSeason(quarter),
    coverage = useQuery({
      queryKey: ["group_coverage", quarter],
      queryFn: ({ signal }) => read<Record<number, number>>(sdk, "group_coverage", signal, period(quarter)),
    });
  const groups = new Map<number, { id: number; name: string; shows: Show[] }>();
  for (const show of season.data?.items || [])
    for (const g of show.groups || []) {
      if (!groups.has(g.id)) groups.set(g.id, { ...g, shows: [] });
      groups.get(g.id)!.shows.push(show);
    }
  const mode = (id: number) => (r.preferredGroups.includes(id) ? 1 : r.blockedGroups.includes(id) ? 2 : 0);
  const list = [...groups.values()]
    .filter((g) => (!f.kind || mode(g.id) === f.kind) && g.name.toLowerCase().includes(q))
    .sort((a, b) => b.shows.length - a.shows.length);
  return (
    <>
      <div className="an-line">
        <ToggleGroup
          label="筛选字幕组"
          labels={["本季全部", "优先组", "已屏蔽"]}
          value={f.kind}
          change={(kind) => set({ kind })}
        />
        <Button
          busy={indexing || busy("refresh")}
          onClick={() => run("refresh", "refresh", {}, "正在更新本季索引")}
        >
          <RefreshCw />
          刷新本季
        </Button>
      </div>
      <small>
        双语覆盖率按本季开坑中有双语发布的番剧计算。偏好仅作用于跨组择优，最近设为优先的组排在前面。
      </small>
      {coverage.error && <Failure query={coverage} />}
      {season.error ? (
        <Failure query={season} />
      ) : !season.data ? (
        <Loading page={2} />
      ) : !list.length ? (
        <Empty>暂无匹配的字幕组</Empty>
      ) : (
        <div className="an-cards">
          {list.map((g) => {
            const id = g.id,
              m = mode(id),
              key = "group" + id;
            const save = (n: number) =>
              run(
                key,
                "preference",
                { id, mode: n === m ? "reset" : n === 1 ? "prefer" : "block" },
                "已更新跨组择优偏好",
              );
            return (
              <Panel
                key={id}
                title={g.name}
                icon={Users}
                extra={m ? <Badge tone={m === 1 ? "ok" : "danger"}>{m === 1 ? "优先" : "屏蔽"}</Badge> : null}
              >
                <div className="an-line">
                  <small>本季 {g.shows.length} 部</small>
                  <Badge tone="brand">
                    {coverage.data
                      ? Math.round(((coverage.data[id] || 0) * 100) / g.shows.length) + "% 双语覆盖"
                      : coverage.error
                        ? "统计失败"
                        : "统计中"}
                  </Badge>
                </div>
                <div className="an-controls">
                  <Button busy={busy(key)} onClick={() => save(1)}>
                    <Star />
                    {m === 1 ? "取消优先" : "设为优先"}
                  </Button>
                  <Button disabled={busy(key)} onClick={() => save(2)}>
                    <Ban />
                    {m === 2 ? "取消屏蔽" : "屏蔽"}
                  </Button>
                </div>
                <Collapsible.Root>
                  <Collapsible.Trigger className="an-expand">
                    查看本季开坑
                    <ChevronDown />
                  </Collapsible.Trigger>
                  <Collapsible.Content>
                    {g.shows.map((x) => (
                      <Mini key={x.id} item={x} hint={day(x)} />
                    ))}
                  </Collapsible.Content>
                </Collapsible.Root>
              </Panel>
            );
          })}
        </div>
      )}
    </>
  );
}
