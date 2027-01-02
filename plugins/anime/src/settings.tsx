import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Input, Select, Switch, Badge } from "@loom/plugin-ui";
import {
  Check,
  Star,
  SlidersHorizontal,
  Users,
  Tv,
  RefreshCw,
  User,
  Languages,
  ArrowDownToLine,
  ArrowUpFromLine,
} from "lucide-react";
import { Panel, Mini, Setting, read, useAnime, Failure, Empty } from "./shared";
import type { Rule, Preview, Diff } from "./model";

export function Rules() {
  const { sdk, status, tab, run, busy } = useAnime();
  const [draft, set] = useState(status.rule);
  const [params, update] = useState(draft);
  useEffect(() => {
    const timer = setTimeout(() => update(draft), 300);
    return () => clearTimeout(timer);
  }, [draft]);
  const preview = useQuery({
    queryKey: ["preview", params],
    queryFn: ({ signal }) => read<Preview>(sdk, "preview_bangumi_rules", signal, params),
    placeholderData: (old) => old,
  });
  const p = status.progress,
    r = status.rule;
  const split = (v: string) =>
    v
      .split(/[,，]/)
      .map((x) => x.trim())
      .filter(Boolean);
  function patch(part: Partial<Rule>) {
    set((old) => ({ ...old, ...part }));
  }
  return (
    <div className="an-columns">
      <Panel title="高分自动追番" icon={SlidersHorizontal}>
        <form
          id="rules"
          onSubmit={(e) => {
            e.preventDefault();
            const { enabled, resolution, wait, minScore, minVotes, excludeTags, excludeTypes } = draft;
            void run(
              "rules",
              "configure_bangumi_rules",
              { enabled, resolution, wait, minScore, minVotes, excludeTags, excludeTypes },
              "已保存追番规则",
            );
          }}
        >
          <Setting title="自动加入在追" hint="每半小时检查本季和跨季连载，新增订阅选定字幕组后自动写入蜜柑。">
            <Switch
              aria-label="自动加入在追"
              checked={draft.enabled}
              onCheckedChange={(enabled) => patch({ enabled })}
            />
          </Setting>
          <div className="an-pair">
            {(["minScore", "minVotes"] as const).map((name) => (
              <label className="lm-field" key={name}>
                <span className="lm-label">{name === "minScore" ? "最低评分" : "最少评分人数"}</span>
                <Input
                  type="number"
                  required
                  min={0}
                  max={name === "minScore" ? 10 : undefined}
                  step={name === "minScore" ? 0.1 : 1}
                  defaultValue={r[name]}
                  onChange={(e) => patch({ [name]: +e.target.value })}
                />
              </label>
            ))}
          </div>
          {(["excludeTypes", "excludeTags"] as const).map((name) => (
            <label className="lm-field" key={name}>
              <span className="lm-label">{name === "excludeTypes" ? "排除类型" : "排除标签"}</span>
              <Input
                placeholder={name === "excludeTypes" ? "OVA, MOVIE" : "总集篇, 短片"}
                defaultValue={r[name].join(", ")}
                onChange={(e) => patch({ [name]: split(e.target.value) })}
              />
            </label>
          ))}
          <Setting title="清晰度偏好" hint="同语言和组偏好时优先">
            <Select
              label="清晰度偏好"
              value={draft.resolution}
              options={[
                ["1080p", "1080p"],
                ["2160p", "2160p / 4K"],
              ]}
              change={(resolution) => patch({ resolution })}
            />
          </Setting>
          <Setting title="等待双语" hint="小时，单番可另设">
            <Input
              aria-label="等待双语小时"
              type="number"
              required
              min={0}
              max={72}
              defaultValue={r.wait}
              onChange={(e) => patch({ wait: +e.target.value })}
            />
          </Setting>
          <Button variant="primary" type="submit" busy={busy("rules")}>
            <Check />
            保存规则
          </Button>
        </form>
      </Panel>
      <aside className="an-stack">
        <Panel title="命中预览" icon={Star} extra={<Badge tone="brand">仅预览</Badge>}>
          {status.indexing ? (
            <div className="an-progress" role="status">
              <small>
                已完成 {p.completed} / {p.total} 部
              </small>
              <progress max={p.total || 1} value={p.completed} />
            </div>
          ) : (
            p.failed > 0 && <Badge tone="warn">{p.failed} 部待重试</Badge>
          )}
          {preview.error ? (
            <Failure query={preview} />
          ) : preview.data ? (
            <div id="matches">
              <div className="an-line">
                <strong>命中 {preview.data.matches.length} 部</strong>
                <Badge tone={preview.data.unchecked ? "warn" : "ok"}>{preview.data.unchecked} 部待核对</Badge>
              </div>
              {preview.data.matches.length ? (
                preview.data.matches.map((x) => (
                  <Mini key={x.id} item={x} hint={"评分 " + x.score + " · " + x.votes + " 人"} />
                ))
              ) : (
                <Empty>
                  <strong>暂无符合条件的番剧</strong>
                  <small>预览已排除在追与防复订名单。</small>
                </Empty>
              )}
            </div>
          ) : (
            <small>正在匹配本季番剧</small>
          )}
          <Button
            busy={busy("refresh") || status.indexing}
            onClick={() => run("refresh", "refresh", {}, "正在后台更新本季索引")}
          >
            <RefreshCw />
            更新评分和发布
          </Button>
        </Panel>
        <Panel title="跨组择优" icon={Users}>
          <p>简日双语、繁日双语、简中、繁中依次优先。无明确中文字幕的版本会跳过。</p>
          <Setting
            title="字幕组偏好"
            hint={"优先 " + r.preferredGroups.length + " 组，屏蔽 " + r.blockedGroups.length + " 组"}
          >
            <Button onClick={() => tab(2)}>管理</Button>
          </Setting>
        </Panel>
      </aside>
    </div>
  );
}
type Collection = { items: { id: number; type: number; name: string }[] };
function LanguageReview({ diff, close }: { diff: Diff; close: () => void }) {
  const { run, busy, confirmAction } = useAnime();
  const [ids, select] = useState<number[]>([]);
  const applying = busy("apply");
  const all = ids.length === diff.changes.length;
  const bangumi = diff.changes.filter((c) => c.source === "Bangumi");
  const others = diff.changes.filter((c) => c.source !== "Bangumi");
  function apply() {
    confirmAction({
      title: "将 " + ids.length + " 部改为简中订阅？",
      description: "只修改蜜柑的语言筛选，保留原字幕组。仅有繁中的发布可能收不到。已提交的下载不受影响。",
      accept: async () => {
        if (
          await run(
            "apply",
            "sync_mikan",
            { direction: "chs", revision: diff.revision, ids },
            "蜜柑已确认简中订阅",
          )
        )
          close();
      },
    });
  }
  return (
    <>
      <p>
        仅列出两端字幕组一致、蜜柑未限制语言的在追番剧。改为简中后，只有繁中的发布可能收不到。不会修改其他订阅或清理已下载文件。
      </p>
      {diff.changes.length ? (
        <>
          <div className="an-controls">
            {bangumi.length > 0 && (
              <Button disabled={applying} onClick={() => select(bangumi.map((c) => c.id))}>
                仅选 Bangumi {bangumi.length} 部
              </Button>
            )}
            <Button disabled={applying} onClick={() => select(all ? [] : diff.changes.map((c) => c.id))}>
              {all ? "清空选择" : "全选"} {diff.changes.length} 部
            </Button>
            <Button variant="primary" disabled={!ids.length} busy={applying} onClick={apply}>
              改为简中 {ids.length} 部
            </Button>
          </div>
          {[...bangumi, ...others].map((c) => (
            <Setting
              key={c.id}
              title={c.title}
              hint={[c.source, c.groupNames?.join("、")].filter(Boolean).join(" · ")}
            >
              <Switch
                aria-label={"选择 " + c.title}
                disabled={applying}
                checked={ids.includes(c.id)}
                onCheckedChange={(checked) =>
                  select((prev) => (checked ? [...prev, c.id] : prev.filter((id) => id !== c.id)))
                }
              />
            </Setting>
          ))}
        </>
      ) : (
        <p>没有可改为简中的订阅</p>
      )}
      {diff.conflicts.map((x, i) => (
        <p key={i}>
          跳过 {x.title} · {x.reason}
        </p>
      ))}
    </>
  );
}

export function Accounts() {
  const { sdk, status, confirmAction, run, busy } = useAnime();
  const [direction, set] = useState(""),
    [show, display] = useState(false);
  const sync = useQuery({
    queryKey: ["sync_mikan", direction],
    gcTime: 0,
    enabled: !!direction,
    queryFn: ({ signal }) => read<Diff>(sdk, "sync_mikan", signal, { direction }),
  });
  const collections = useQuery({
    queryKey: ["collections"],
    gcTime: 0,
    enabled: show,
    queryFn: ({ signal }) => read<Collection>(sdk, "account", signal, { op: "collections" }),
  });
  const diff = sync.data;
  function account(name: "mikan" | "bangumi") {
    const mi = name === "mikan",
      state = status[name],
      on = state === "connected";
    return (
      <Panel
        title={mi ? "蜜柑计划" : "Bangumi"}
        icon={mi ? Tv : User}
        extra={
          <Badge tone={on ? "ok" : state === "expired" ? "danger" : "neutral"}>
            <User size={13} />
            {on ? "已连接" : state === "expired" ? "已失效" : "未连接"}
            {on && <span data-private>{mi ? status.mikanUser : status.bangumiId}</span>}
          </Badge>
        }
      >
        <p>
          {mi
            ? "登录后新增追番会自动写入蜜柑。新订阅和换组默认只订简中。MP 读取蜜柑 RSS，仍可能收到多个清晰度的版本。已有订阅可单独核对。"
            : "绑定后可对照「在看」「想看」，逐部导入。收藏写回可在已追番剧详情中选择。"}
        </p>
        {on ? (
          <>
            {mi ? (
              <div className="an-controls">
                {["pull", "push", "both", "chs"].map((key, i) => (
                  <Button
                    key={key}
                    busy={direction === key && sync.isFetching}
                    onClick={() => (direction === key ? void sync.refetch() : set(key))}
                  >
                    {i === 0 ? (
                      <ArrowDownToLine />
                    ) : i === 1 ? (
                      <ArrowUpFromLine />
                    ) : i === 2 ? (
                      <RefreshCw />
                    ) : (
                      <Languages />
                    )}
                    {["从蜜柑导入", "写入蜜柑", "双向合并", "核对简中订阅"][i]}
                  </Button>
                ))}
              </div>
            ) : (
              <Button busy={collections.isFetching} onClick={() => display(true)}>
                对照收藏
              </Button>
            )}
            <Button
              busy={busy(name)}
              onClick={() =>
                confirmAction({
                  title: "断开账号",
                  description: mi ? "退出当前蜜柑账号，已保存的本地订阅会保留。" : "解除 Bangumi 绑定。",
                  danger: true,
                  accept: () => {
                    if (mi) set("");
                    else display(false);
                    void run(name, "account", { op: "logout", name }, "已断开连接");
                  },
                })
              }
            >
              {mi ? "退出登录" : "解除绑定"}
            </Button>
          </>
        ) : (
          <form
            id={mi ? "login" : "bind"}
            onSubmit={(e) => {
              e.preventDefault();
              const body = Object.fromEntries(new FormData(e.currentTarget));
              e.currentTarget.reset();
              void run(name, "account", { op: mi ? "login" : "bind", ...body }, "已连接");
            }}
          >
            {mi ? (
              <>
                <label className="lm-field">
                  用户名
                  <Input name="username" autoComplete="username" required />
                </label>
                <label className="lm-field">
                  密码
                  <Input name="password" type="password" autoComplete="current-password" required />
                </label>
              </>
            ) : (
              <label className="lm-field">
                个人访问令牌
                <Input name="token" type="password" autoComplete="off" required />
              </label>
            )}
            <Button type="submit" busy={busy(name)} variant={mi ? "primary" : "default"}>
              {mi ? "登录蜜柑" : "验证并绑定"}
            </Button>
          </form>
        )}
      </Panel>
    );
  }
  return (
    <>
      <div className="an-columns">
        {account("mikan")}
        {account("bangumi")}
      </div>
      <div id="sync-diff">
        <Panel title="同步差异" icon={RefreshCw} extra={<Badge tone="brand">先预览，再写入</Badge>}>
          {sync.isFetching ? (
            <Button onClick={() => set("")}>取消核对</Button>
          ) : sync.error ? (
            <Failure query={sync} />
          ) : diff && direction === "chs" ? (
            <LanguageReview key={diff.revision} diff={diff} close={() => set("")} />
          ) : diff ? (
            <>
              {diff.changes.map((x, i) => (
                <p key={i}>
                  {
                    {
                      chs: "改为简中",
                      remove: "蜜柑退订",
                      add: "写入蜜柑",
                      import: "导入本地",
                      replace: "替换蜜柑字幕组",
                    }[x.op]
                  }{" "}
                  · {x.title} · {x.groupNames?.join("、") || "跨组"}
                </p>
              ))}
              {diff.conflicts.map((x, i) => (
                <p key={i}>
                  跳过 {x.title} · {x.reason}
                </p>
              ))}
              {diff.changes.length ? (
                <Button
                  busy={busy("apply")}
                  onClick={() =>
                    confirmAction({
                      title: "应用已预览的同步差异",
                      description: "确认同步 " + diff.changes.length + " 项？",
                      danger: diff.changes.some((x) => ["remove", "replace"].includes(x.op)),
                      accept: async () => {
                        if (
                          await run("apply", "sync_mikan", { direction, revision: diff.revision }, "同步完成")
                        )
                          set("");
                      },
                    })
                  }
                >
                  确认同步 {diff.changes.length} 项
                </Button>
              ) : (
                <p>没有待同步的变更</p>
              )}
            </>
          ) : (
            <p>
              选择方向后先对比清单。双向合并保留两端独有的订阅，字幕组冲突留给你决定。仅明确退订过的番剧会列入蜜柑退订预览。
            </p>
          )}
        </Panel>
      </div>
      {show && (
        <Panel title="Bangumi 收藏" icon={Star}>
          {collections.error ? (
            <Failure query={collections} />
          ) : (
            collections.data?.items.map((x) => (
              <div className="an-line" key={x.id}>
                <span>
                  {x.type === 1 ? "想看" : "在看"} · {x.name}
                </span>
                <Button
                  busy={busy("import" + x.id)}
                  onClick={() =>
                    run(
                      "import" + x.id,
                      "account",
                      { op: "import", keyword: x.name, subject: x.id },
                      "已处理导入，请查看同步状态",
                    )
                  }
                >
                  核对并导入
                </Button>
              </div>
            ))
          )}
        </Panel>
      )}
    </>
  );
}
