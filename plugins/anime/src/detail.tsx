import { useState, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Badge,
  Button,
  Card,
  Collapsible,
  DropdownMenu,
  Input,
  Select,
  ToggleGroup,
  ScrollArea,
} from "@loom/plugin-ui";
import {
  Check,
  ChevronDown,
  Star,
  Plus,
  ExternalLink,
  Download,
  Lock,
  Clock,
  Copy,
  Tv,
  Ban,
  Bookmark,
  SlidersHorizontal,
} from "lucide-react";
import { date, day, type Detail, type Sub } from "./model";
import {
  Cover,
  Panel,
  Setting,
  Failure,
  Loading,
  read,
  useAnime,
  useUnfollow,
  DeliveryBadge,
} from "./shared";

export function DetailPage({ id }: { id: number }) {
  const { sdk } = useAnime();
  const data = useQuery({
    queryKey: ["detail", id],
    queryFn: ({ signal }) => read<Detail>(sdk, "get_detail", signal, { id }),
  });
  return data.data ? <Content x={data.data} /> : data.error ? <Failure query={data} /> : <Loading page={5} />;
}
function Content({ x }: { x: Detail }) {
  const { list, busy, confirmAction, run, status } = useAnime();
  const unfollow = useUnfollow(),
    sub = list.items.find((s) => s.id === x.id);
  const key = "show" + x.id;
  const collect = (type: number) =>
    confirmAction({
      title: "同步到 Bangumi",
      description: x.title + " · " + (type === 1 ? "想看" : "在看"),
      accept: () => void run(key, "account", { op: "collect", id: x.id, type }, "已同步收藏状态"),
    });
  return (
    <>
      <Card className="an-hero">
        <Cover item={x} />
        <div className="an-info">
          <div className="an-controls">
            <Badge tone="brand">
              <Tv size={13} />
              {x.type || "动画"}
            </Badge>
            {x.subject && (
              <a href={"https://bgm.tv/subject/" + x.subject} target="_blank" rel="noreferrer">
                <Star />
                <b>{x.score || "暂无评分"}</b> Bangumi · {x.votes || 0} 人<ExternalLink size={14} />
              </a>
            )}
          </div>
          <h1>{x.title}</h1>
          {x.original && x.original !== x.title && <small>{x.original}</small>}
          <p>
            {[
              day(x),
              x.date && x.date + " 开播",
              x.total && "全 " + x.total + " 集",
              ...(x.seasons || []).map((v) => v.year + " " + v.season + "季"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="an-controls">
            {x.tags?.slice(0, 4).map((t) => (
              <Badge key={t}>{t}</Badge>
            ))}
          </div>
        </div>
        <div className="an-hero-actions">
          {sub ? (
            <>
              <span>在追</span>
              <DeliveryBadge sub={sub} />
              <DropdownMenu
                items={[
                  ...(status.bangumi === "connected"
                    ? [1, 3].map((type) => ({
                        label: type === 1 ? "同步为想看" : "同步为在看",
                        icon: <Bookmark />,
                        action: () => collect(type),
                      }))
                    : []),
                  { label: "退订", danger: true, icon: <Ban />, action: () => unfollow(x) },
                ]}
              />
            </>
          ) : (
            <Button type="submit" form="prefs" variant="primary" busy={busy(key)}>
              <Plus />
              追番
            </Button>
          )}
        </div>
      </Card>
      <div className="an-layout">
        <div className="an-stack">
          <Comparison x={x} sub={sub} />
          <Panel title="简介与关联" icon={Tv}>
            <p>{x.summary || x.description || "暂无简介"}</p>
            {x.relations?.map((r) => (
              <a key={r.id} href={"https://bgm.tv/subject/" + r.id} target="_blank" rel="noreferrer">
                {r.relation} · {r.title}
                <ExternalLink />
              </a>
            ))}
          </Panel>
        </div>
        <aside>
          <Preferences key={sub?.groups.join(",") ?? "new"} x={x} sub={sub} />
        </aside>
      </div>
    </>
  );
}
function Preferences({ x, sub }: { x: Detail; sub?: Sub }) {
  const { status, busy, run } = useAnime();
  const multiple = (sub?.groups.length ?? 0) > 1;
  const [group, set] = useState(multiple ? "keep" : String(sub?.groups[0] || "auto"));
  const options: [string, string][] = [["auto", "跨组择优"]];
  if (multiple) options.push(["keep", "保留已选 " + sub?.groups.length + " 组"]);
  for (const g of x.groups) options.push([String(g.id), g.name]);
  const key = "show" + x.id;
  return (
    <Panel title="订阅偏好" icon={SlidersHorizontal}>
      <p data-delivery>
        {!sub
          ? "追番后自动写入已登录的蜜柑账号"
          : sub.delivery?.state === "verified"
            ? sub.delivery.message
            : [sub.delivery?.message || "蜜柑导入", sub.groupNames?.join("、")].filter(Boolean).join(" · ")}
      </p>
      <form
        id="prefs"
        onSubmit={(e) => {
          e.preventDefault();
          const wait = new FormData(e.currentTarget).get("wait");
          void run(key, "subscribe", {
            id: x.id,
            groups: group === "keep" ? sub?.groups : group === "auto" ? [] : [+group],
            wait: wait ? Number(wait) : null,
          });
        }}
      >
        <Setting title="字幕组" hint={x.groups.length + " 组可选"}>
          <Select label="字幕组" value={group} options={options} change={set} />
        </Setting>
        <Setting title="等双语" hint="小时">
          <Input
            type="number"
            name="wait"
            min="0"
            max="72"
            defaultValue={x.sub?.wait ?? ""}
            placeholder={"默认 " + status.rule.wait}
            aria-label="等待双语小时"
          />
        </Setting>
        <small>跨组按字幕语言、优先组和清晰度选择。指定组会同步蜜柑，手选版本仅锁定本集。</small>
        {sub && (
          <Button type="submit" busy={busy(key)}>
            <Check />
            保存偏好并同步
          </Button>
        )}
      </form>
    </Panel>
  );
}
function Comparison({ x, sub }: { x: Detail; sub?: Sub }) {
  const { sdk, status, run, busy } = useAnime();
  const [view, setView] = useState(x.picks.length ? 0 : 2),
    [ep, setEp] = useState(x.picks.at(-1)?.episode),
    [group, setGroup] = useState(x.groups[0]?.id),
    [limit, more] = useState(50);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    more(50);
    const b = active.current;
    if (b) b.closest("[data-radix-scroll-area-viewport]")?.scrollTo({ left: b.offsetLeft - 12 });
  }, [ep, group, view]);
  const winners = new Map(x.picks.map((p) => [p.release, p]));
  const pick = x.picks.find((p) => p.episode === ep);
  const rows = x.rows
    .filter((r) => view === 2 || (view === 1 ? r.subtitleGroupId === group : r.episode === ep))
    .sort((a, b) =>
      view
        ? b.publishedAt.localeCompare(a.publishedAt)
        : Number(b.id === pick?.release) - Number(a.id === pick?.release) || b.rank - a.rank,
    );
  const key = "show" + x.id;
  const lock = (episode?: number, releaseId?: number) =>
    run(key, "lock", { id: x.id, episode, releaseId }, "已锁定本集");
  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      sdk.toast("磁链已复制");
    } catch {
      const input = document.createElement("textarea");
      input.value = url;
      document.body.append(input);
      input.select();
      const ok = document.execCommand("copy");
      input.remove();
      sdk.toast(ok ? "磁链已复制" : "浏览器不允许复制");
    }
  }
  return (
    <Card className="an-card" id="compare">
      <div className="an-line">
        <h2>版本对比</h2>
        <ToggleGroup
          label="对比视角"
          labels={["按集数", "按字幕组", "按发布时间"]}
          value={view}
          change={setView}
        />
      </div>
      {view !== 2 && (
        <ScrollArea>
          <div className="an-eps">
            {view === 1
              ? x.groups.map((g) => (
                  <button
                    key={g.id}
                    className={group === g.id ? "an-active" : ""}
                    ref={group === g.id ? active : null}
                    onClick={() => setGroup(g.id)}
                  >
                    {g.name}
                  </button>
                ))
              : x.picks.map((p) => (
                  <button
                    key={p.episode}
                    data-act={"ep:" + p.episode}
                    className={ep === p.episode ? "an-active" : ""}
                    ref={ep === p.episode ? active : null}
                    onClick={() => setEp(p.episode)}
                  >
                    {p.locked ? (
                      <Lock size={12} />
                    ) : p.status === "waiting_bilingual" ? (
                      <Clock size={12} />
                    ) : null}
                    第 {p.episode} 集
                  </button>
                ))}
          </div>
        </ScrollArea>
      )}
      <div className="an-row an-head">
        <span>字幕组 · 发布时间</span>
        <span>字幕</span>
        <span>清晰度</span>
        <span>大小</span>
        <span>选择结果</span>
      </div>
      {rows.slice(0, limit).map((row) => {
        const p = winners.get(row.id);
        const reason = !row.rank
          ? "未识别中字"
          : sub?.groups.length && !sub.groups.includes(row.subtitleGroupId)
            ? "未指定组"
            : !sub?.groups.length && status.rule.blockedGroups.includes(row.subtitleGroupId)
              ? "已屏蔽"
              : "备选";
        return (
          <Collapsible.Root key={row.id} data-release={row.id} className={p ? "an-preferred" : ""}>
            <Collapsible.Trigger className="an-row an-expand">
              <span>
                <strong>
                  {view ? (row.episode ?? "未知") + " 集 · " : ""}
                  {row.subtitleGroupName}
                </strong>
                <small>{date(row.publishedAt)}</small>
              </span>
              <Badge tone={row.rank >= 3 ? "brand" : "neutral"}>{row.language || "未标明"}</Badge>
              <Badge>{row.title.match(/(?:720|1080|2160)p|4K/i)?.[0] || "未知"}</Badge>
              <small>{row.size}</small>
              {p?.locked ? (
                <Badge tone="brand">
                  <Lock size={13} />
                  已锁定
                </Badge>
              ) : p?.status === "waiting_bilingual" ? (
                <Badge tone="warn">
                  <Clock size={13} />
                  等双语
                </Badge>
              ) : p ? (
                <Badge tone="ok">
                  <Check size={13} />
                  当前首选
                </Badge>
              ) : (
                <Badge>{reason}</Badge>
              )}
              <ChevronDown />
            </Collapsible.Trigger>
            <Collapsible.Content className="an-full">
              <p>{row.title}</p>
              <div className="an-controls">
                {row.rank && row.magnet ? (
                  <>
                    {sub && !!row.episode && !p?.locked && (
                      <Button disabled={busy(key)} onClick={() => lock(row.episode, row.id)}>
                        <Lock />
                        选此版本
                      </Button>
                    )}
                    <Button onClick={() => copy(row.magnet!)}>
                      <Copy />
                      复制磁链
                    </Button>
                    {row.torrent && (
                      <Button asChild>
                        <a href={row.torrent} rel="noreferrer" download>
                          <Download />
                          下载种子
                        </a>
                      </Button>
                    )}
                  </>
                ) : (
                  "仅展示，不参与择优"
                )}
              </div>
            </Collapsible.Content>
          </Collapsible.Root>
        );
      })}
      {!rows.length && <p>暂无对应发布，可切到按发布时间查看。</p>}
      {rows.length > limit && (
        <Button onClick={() => more(limit + 50)}>再显示 {Math.min(50, rows.length - limit)} 条</Button>
      )}
      {view === 0 && pick?.status === "waiting_bilingual" && (
        <div className="an-line">
          <small>等待双语至 {new Date(pick.due!).toLocaleString()}</small>
          {sub && (
            <Button busy={busy(key)} onClick={() => lock(ep)}>
              立即锁定
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
