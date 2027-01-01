import { useEffect, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { BookOpen, Plus, Search, Trash2, Pencil, History as Clock } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Skeleton,
  mountPlugin,
  useSDK,
  type SDK,
} from "@loom/plugin-ui";
import {
  Choice,
  Failure,
  Field,
  Navigation,
  Toggle,
  Workbench,
  split,
  useActions,
  useRead,
  useText,
  values,
  type Translate,
} from "../../../packages/plugin-ui/workbench";
import { Markdown } from "../../../packages/plugin-ui/markdown";
import { labels, translations } from "./labels";
type Link = { path: string; title: string };
type Page = Link & { layer: string; archived: boolean; tags: string[]; category: string; summary: string };
type Document = Page & { hash: string; content: string; backlinks: Link[] };
type Revision = {
  id: number;
  path: string;
  diff: string;
  restorable: boolean;
  createdAt: string;
  action: string;
  actor: string;
};
type Row = {
  id: string;
  title: string;
  layer?: string;
  path?: string;
  category?: string;
  date?: string;
  source: string;
  tags: string[];
  score?: number;
  content: string;
  snippet?: string;
};
type Run = {
  startedAt: string;
  finishedAt: string;
  status: string;
  dryRun: boolean;
  reason: string;
  summary: string;
  changes?: { path: string; id: number }[];
};
type Organization = {
  history: Run[];
  preferences: { engine: string; model: string };
  engines: { id: string; name: string }[];
  schedule: { available: boolean; enabled: boolean; time: string; timezone: string };
};
const tabs = ["wiki", "daily", "external", "search", "history", "organize"];
const words = { ...translations, ...labels };
function Tags({ items }: { items: (string | undefined)[] }) {
  return (
    <div className="lm-actions lm-memory-tags">{items.map((s, i) => s && <Badge key={i}>{s}</Badge>)}</div>
  );
}
function Memory() {
  const sdk = useSDK(),
    t = useText(words),
    a = useActions(t),
    params = new URLSearchParams(location.search),
    requested = params.get("tab") || "";
  const [tab, setTab] = useState(params.has("q") ? "search" : tabs.includes(requested) ? requested : "wiki"),
    [path, setPath] = useState("USER.md"),
    [tag, setTag] = useState(""),
    [history, setHistory] = useState("");
  const [edit, setEdit] = useState<Document | "new">(),
    [dirty, setDirty] = useState(false);
  const pages = useRead<{ pages: Page[] }>(tab === "wiki" ? "pages?includeArchived=true" : ""),
    list = pages.data?.pages || [];
  const selected = list.some((p) => p.path === path) ? path : list[0]?.path;
  const doc = useRead<Document>(
      tab === "wiki" && selected ? "page?" + new URLSearchParams({ path: selected }) : "",
    ),
    page = doc.data;
  function leave(next: () => void) {
    if (a.busy) return;
    function discard() {
      setEdit(undefined);
      setDirty(false);
      next();
    }
    if (dirty) a.ask(t("discard"), path, discard);
    else discard();
  }
  function open(p: string) {
    leave(() => {
      setPath(p);
      setTab("wiki");
    });
  }
  function links(rows: Page[]) {
    return rows.map((p) => (
      <button
        key={p.path}
        type="button"
        className="lm-wiki-page"
        aria-current={p.path === selected ? "page" : undefined}
        onClick={() => open(p.path)}
      >
        {p.title || p.path}
      </button>
    ));
  }
  const filtered = list.filter((p) => !tag || p.tags.includes(tag)),
    archive = filtered.filter((p) => p.archived);
  const groups: Record<string, Page[]> = Object.create(null);
  for (const p of filtered) if (!p.archived && p.layer === "wiki") (groups[p.category] ??= []).push(p);
  async function update(method: "POST" | "PUT", body: Record<string, unknown>) {
    const result = await sdk.apiFetch<Document>(method === "PUT" ? "page" : "pages/reorganize", {
      method,
      body,
    });
    setPath(result.path);
    setDirty(false);
    setEdit(undefined);
    await a.client.invalidateQueries();
  }
  const creating = edit === "new",
    draft = edit && edit !== "new" ? edit : undefined;
  return (
    <section className="lm-page lm-memory-page">
      {!sdk.embedded && (
        <header className="lm-page-head">
          <div>
            <h1 className="lm-title">{t("长期记忆", "Memory")}</h1>
            <p className="lm-subtitle">{t("about")}</p>
          </div>
        </header>
      )}
      <Navigation tabs={tabs} value={tab} t={t} change={(v) => v !== tab && leave(() => setTab(v))} />
      <div className="lm-memory-panel">
        {tab === "wiki" ? (
          <div className="lm-wiki-layout">
            <Card className="lm-wiki-directory">
              <div className="lm-card-head">
                <h2>{t("wiki")}</h2>
                <Button onClick={() => leave(() => setEdit("new"))}>
                  <Plus />
                  {t("newPage")}
                </Button>
              </div>
              <Failure error={pages.error} retry={pages.refetch} />
              <Choice
                label={t("tag")}
                value={tag}
                change={setTag}
                options={[
                  ["", t("allTags")],
                  ...[...new Set(list.flatMap((p) => p.tags))].sort().map((s): [string, string] => [s, s]),
                ]}
              />
              <div className="lm-wiki-group">
                <h3>{t("core")}</h3>
                {links(list.filter((p) => p.layer === "core"))}
              </div>
              {Object.entries(groups).map(([k, rows]) => (
                <div className="lm-wiki-group" key={k}>
                  <h3>{k}</h3>
                  {links(rows || [])}
                </div>
              ))}
              {archive.length > 0 && (
                <details className="lm-wiki-group" open={page?.archived}>
                  <summary>
                    {t("archive")} · {archive.length}
                  </summary>
                  {links(archive)}
                </details>
              )}
            </Card>
            <Card className="lm-wiki-detail">
              <Failure error={doc.error} retry={doc.refetch} />
              {edit ? (
                <form
                  key={draft?.path || "new"}
                  onInput={() => setDirty(true)}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = values(e.currentTarget);
                    a.run(
                      () =>
                        update("PUT", {
                          path: creating ? "wiki/" + f.category + "/" + f.slug + ".md" : draft?.path,
                          content: f.content,
                          expectedHash: draft?.hash,
                          createOnly: creating || undefined,
                          ...(draft?.layer !== "core" && {
                            title: f.title,
                            tags: split(f.tags),
                            summary: f.summary,
                          }),
                        }),
                      t("saved"),
                    );
                  }}
                >
                  <fieldset disabled={a.busy} className="min-w-0 p-0">
                    <div className="lm-wiki-doc-head">
                      <h2>{t(creating ? "newPage" : "edit")}</h2>
                      <div className="lm-actions">
                        <Button onClick={() => leave(() => {})}>{t("cancel")}</Button>
                        <Button type="submit" variant="primary">
                          {t("save")}
                        </Button>
                      </div>
                    </div>
                    {draft?.layer !== "core" && (
                      <div className="lm-wiki-fields">
                        {creating &&
                          ["category", "slug"].map((k) => (
                            <Field
                              key={k}
                              label={t(k)}
                              name={k}
                              required
                              maxLength={64}
                              pattern="[a-z0-9][a-z0-9_\-]{0,63}"
                            />
                          ))}
                        <Field name="title" label={t("title")} maxLength={120} defaultValue={draft?.title} />
                        <Field
                          name="tags"
                          label={t("tags")}
                          maxLength={640}
                          defaultValue={draft?.tags.join(", ")}
                        />
                        <Field
                          name="summary"
                          label={t("summary")}
                          maxLength={360}
                          defaultValue={draft?.summary}
                        />
                      </div>
                    )}
                    <label className="lm-field">
                      {t("markdown")}
                      <textarea
                        className="lm-textarea lm-wiki-source"
                        name="content"
                        rows={17}
                        maxLength={512000}
                        defaultValue={draft?.content}
                      />
                    </label>
                  </fieldset>
                </form>
              ) : page ? (
                <>
                  <header className="lm-wiki-doc-head">
                    <div>
                      <small className="lm-help">{page.path}</small>
                      <h2>{page.title || page.path}</h2>
                    </div>
                    <div className="lm-actions">
                      {page.archived ? (
                        <Button
                          onClick={() =>
                            a.run(() => update("POST", { action: "restore", from: page.path }), t("restored"))
                          }
                        >
                          {t("restore")}
                        </Button>
                      ) : (
                        <>
                          <Button variant="primary" onClick={() => setEdit(page)}>
                            <Pencil />
                            {t("edit")}
                          </Button>
                          {page.layer === "wiki" && (
                            <Button
                              onClick={() =>
                                a.ask(t("confirmArchive"), page.path, () =>
                                  a.run(
                                    () => update("POST", { action: "archive", from: page.path }),
                                    t("archived"),
                                  ),
                                )
                              }
                            >
                              {t("archive")}
                            </Button>
                          )}
                        </>
                      )}
                      <Button
                        onClick={() => {
                          setHistory(page.path);
                          setTab("history");
                        }}
                      >
                        <Clock />
                        {t("history")}
                      </Button>
                    </div>
                  </header>
                  <Tags items={[page.category, ...page.tags, page.archived ? t("archived") : ""]} />
                  <p className="lm-subtitle">{page.summary}</p>
                  <div className="lm-wiki-body">
                    <Markdown text={page.content} open={open} />
                  </div>
                  {!!page.backlinks.length && (
                    <footer className="lm-wiki-backlinks">
                      <h3>{t("backlinks")}</h3>
                      {page.backlinks.map((p) => (
                        <Button key={p.path} onClick={() => open(p.path)}>
                          {p.title || p.path}
                        </Button>
                      ))}
                    </footer>
                  )}
                </>
              ) : pages.isLoading || doc.isLoading ? (
                <Skeleton className="h-20" />
              ) : (
                <EmptyState icon={BookOpen} title={t("choose")} />
              )}
            </Card>
          </div>
        ) : tab === "history" ? (
          <History path={history} all={() => setHistory("")} t={t} />
        ) : tab === "organize" ? (
          <Organize t={t} />
        ) : (
          <Notes key={tab} tab={tab} open={open} t={t} />
        )}
      </div>
      {a.confirmation}
    </section>
  );
}
function History({ path, all, t }: { path: string; all: () => void; t: Translate }) {
  const sdk = useSDK(),
    a = useActions(t);
  const q = useInfiniteQuery({
    queryKey: ["revisions", path],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      sdk.apiFetch<{ entries: Revision[]; nextBefore?: string }>(
        "revisions?" +
          new URLSearchParams({ ...(path && { path }), ...(pageParam && { before: String(pageParam) }) }),
      ),
    getNextPageParam: (p) => p.nextBefore || undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.entries) || [];
  return (
    <Card>
      <div className="lm-wiki-doc-head">
        <h2>
          {t("history")} {path}
        </h2>
        {path && <Button onClick={all}>{t("allPages")}</Button>}
      </div>
      <Failure error={q.error} retry={q.refetch} />
      {rows.map((r) => (
        <article key={r.id} className="lm-wiki-revision">
          <div className="lm-wiki-doc-head">
            <strong>{r.path}</strong>
            <small>
              {t(r.action)} · {new Date(r.createdAt).toLocaleString(sdk.locale)} · {r.actor}
            </small>
            {r.restorable && (
              <Button
                onClick={() =>
                  a.ask(t("rollbackConfirm"), r.path + " #" + r.id, () =>
                    a.write("revisions/" + r.id + "/rollback", "POST", {}, t("rolledBack")),
                  )
                }
              >
                {t("rollback")}
              </Button>
            )}
          </div>
          {r.diff && (
            <details>
              <summary>{t("diff")}</summary>
              <pre>
                {r.diff.split("\n").map((s, i) => (
                  <span
                    key={i}
                    className={
                      "lm-wiki-diff-" +
                      (s.startsWith("+") ? "add" : s.startsWith("-") ? "remove" : "position")
                    }
                  >
                    {s + "\n"}
                  </span>
                ))}
              </pre>
            </details>
          )}
        </article>
      ))}
      {!rows.length && !q.isLoading && t("noHistory")}
      {q.hasNextPage && (
        <Button busy={q.isFetching} onClick={() => q.fetchNextPage()}>
          {t("more")}
        </Button>
      )}
      {a.confirmation}
    </Card>
  );
}
function Organize({ t }: { t: Translate }) {
  const sdk = useSDK(),
    a = useActions(t),
    q = useRead<Organization>("organize"),
    [last, setLast] = useState<Run>(),
    [engine, setEngine] = useState<string>(),
    [enabled, setEnabled] = useState<boolean>();
  if (!q.data) return q.error ? <Failure error={q.error} retry={q.refetch} /> : <Skeleton className="h-20" />;
  const { schedule, engines, preferences, history } = q.data,
    current = engine ?? preferences.engine ?? "",
    on = enabled ?? schedule.enabled;
  function start(dryRun: boolean) {
    a.run(async () => {
      const result = await sdk.apiFetch<Run>("organize/run", {
        method: "POST",
        body: { dryRun, force: dryRun },
      });
      setLast(result);
      await q.refetch();
    });
  }
  return (
    <div className="lm-wiki-organize">
      <Card>
        <h2>{t("organize")}</h2>
        <div className="lm-actions">
          {[true, false].map((d) => (
            <Button
              key={String(d)}
              disabled={a.busy || !engines.length}
              variant={d ? "default" : "primary"}
              onClick={() => start(d)}
            >
              {t(d ? "dryRun" : "now")}
            </Button>
          ))}
        </div>
        <p>{t(!engines.length ? "noEngines" : a.busy ? "scheduling" : "noMaterial")}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            a.write("organize/preferences", "PUT", values(e.currentTarget), t("saved"));
          }}
        >
          <h3>{t("preferences")}</h3>
          <div className="lm-wiki-fields">
            <Choice
              label={t("engine")}
              name="engine"
              value={current}
              change={setEngine}
              options={[
                ["", t("automatic")],
                ...engines.map((e): [string, string] => [e.id, e.name || e.id]),
              ]}
            />
            <Field
              label={t("model")}
              name="model"
              disabled={!current}
              defaultValue={preferences.model}
              maxLength={160}
            />
          </div>
          <Button type="submit" disabled={a.busy}>
            {t("save")}
          </Button>
        </form>
        {schedule.available && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              a.write(
                "organize/schedule",
                "PUT",
                { ...values(e.currentTarget), enabled: on },
                t("savedSchedule"),
              );
            }}
          >
            <h3>{t("schedule")}</h3>
            <Toggle label={t("enable")} checked={on} change={setEnabled} />
            <div className="lm-wiki-fields">
              <Field name="time" type="time" required label={t("time")} defaultValue={schedule.time} />
              <Field
                label={t("timezone")}
                name="timezone"
                required
                maxLength={80}
                defaultValue={schedule.timezone}
              />
            </div>
            <Button type="submit" disabled={a.busy}>
              {t("save")}
            </Button>
          </form>
        )}
      </Card>
      <Card>
        <h2>{t("runs")}</h2>
        {(last ? [last, ...history.filter((r) => r.startedAt !== last.startedAt)] : history).map((r) => (
          <article className="lm-wiki-revision" key={r.startedAt}>
            <strong>{t(r.status)}</strong> {r.dryRun && <Badge>{t("dryRun")}</Badge>}{" "}
            {new Date(r.finishedAt).toLocaleString(sdk.locale)}
            <p>{r.reason ? t(r.reason) : r.summary}</p>
            {r.changes?.map((c) => (
              <div key={c.id}>
                {c.path} · #{c.id}
              </div>
            ))}
          </article>
        ))}
        {!history.length && !last && t("noRuns")}
      </Card>
    </div>
  );
}
function Notes({ tab, t, open }: { tab: string; t: Translate; open: (p: string) => void }) {
  const sdk = useSDK(),
    a = useActions(t),
    external = tab === "external",
    search = tab === "search";
  const [source, setSource] = useState(""),
    [target, setTarget] = useState("daily"),
    [filters, setFilters] = useState<Record<string, string>>({
      q: new URLSearchParams(location.search).get("q")?.slice(0, 128) || "",
    }),
    [term, setTerm] = useState("");
  const sources = useRead<{ sources: { sourceId: string; count: number; lastWrittenAt: string }[] }>(
      external ? "sources" : "",
    ),
    list = sources.data?.sources || [],
    current = list.find((s) => s.sourceId === source) || list[0],
    id = current?.sourceId;
  useEffect(() => {
    if (search) {
      const timer = setTimeout(
        () => setTerm(filters.q.trim() ? "search?" + new URLSearchParams(filters) : ""),
        200,
      );
      return () => clearTimeout(timer);
    }
  }, [filters, search]);
  const path = external && id ? "sources/" + encodeURIComponent(id) : "",
    q = useRead<{ items: Row[] }>(
      search
        ? term
        : external
          ? id
            ? term
              ? "search?" + new URLSearchParams({ q: term, source: id })
              : path
            : ""
          : "daily",
    );
  function remove(p: string, title: string) {
    a.ask(t(p === path ? "purgeConfirm" : "confirm"), title, () =>
      a.write(p, "DELETE", undefined, t(p === path ? "cleared" : "removed")),
    );
  }
  return (
    <>
      <Failure error={sources.error || q.error} retry={() => a.client.invalidateQueries()} />
      {external ? (
        current ? (
          <Card>
            <form
              className="lm-actions lm-memory-search"
              onSubmit={(e) => {
                e.preventDefault();
                setTerm(values(e.currentTarget).q);
              }}
            >
              <Choice
                label={t("source")}
                value={id}
                change={setSource}
                options={list.map((s) => [s.sourceId, s.sourceId + " · " + s.count])}
              />
              <Input name="q" aria-label={t("query")} />
              <Button type="submit">{t("search")}</Button>
              <Button onClick={() => remove(path, id)}>{t("purge")}</Button>
              {current.lastWrittenAt && (
                <small>
                  {t("recentWrite")} {new Date(current.lastWrittenAt).toLocaleString(sdk.locale)}
                </small>
              )}
            </form>
          </Card>
        ) : (
          !sources.isLoading && t("emptySources")
        )
      ) : search ? (
        <Card className="lm-actions lm-memory-search">
          {["q", "source", "tags", "category"].map((k) => (
            <Input
              key={k}
              name={k}
              placeholder={t(k === "q" ? "query" : k)}
              aria-label={t(k === "q" ? "query" : k)}
              value={filters[k] || ""}
              onChange={(e) => setFilters({ ...filters, [k]: e.target.value })}
            />
          ))}
          <Choice
            label={t("layer")}
            value={filters.layer || ""}
            change={(layer) => setFilters({ ...filters, layer })}
            options={["", "core", "wiki", "daily", "external"].map((k) => [k, t(k || "allLayers")])}
          />
          <Toggle
            label={t("includeArchived")}
            checked={filters.includeArchived === "true"}
            change={(b) => setFilters({ ...filters, includeArchived: String(b) })}
          />
          <Button onClick={() => filters.q.trim() && setTerm("search?" + new URLSearchParams(filters))}>
            <Search />
            {t("search")}
          </Button>
        </Card>
      ) : (
        <Card>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget,
                f = values(form);
              a.run(async () => {
                const result = await sdk.apiFetch<{ deduplicated: boolean }>("entries", {
                  method: "POST",
                  body: { ...f, source: "manual", tags: split(f.tags) },
                });
                sdk.toast(t(result.deduplicated ? "duplicate" : "saved"));
                form.reset();
                await q.refetch();
              });
            }}
          >
            <textarea
              className="lm-textarea"
              required
              maxLength={4000}
              name="content"
              placeholder={t("placeholder")}
              aria-label={t("placeholder")}
            />
            <div className="lm-actions lm-memory-actions">
              <Choice
                name="target"
                value={target}
                label={t("target")}
                change={setTarget}
                options={["daily", "memory", "user"].map((k) => [k, t(k)])}
              />
              <Field name="tags" label={t("tags")} />
              <Button type="submit" variant="primary" busy={a.busy}>
                {t("add")}
              </Button>
            </div>
          </form>
        </Card>
      )}
      {q.isLoading ? (
        <Skeleton className="h-20" />
      ) : q.data?.items.length ? (
        <Card>
          {q.data.items.map((r, i) => (
            <article key={r.id || i} className="lm-row">
              <div className="lm-row-main">
                {search && r.path && ["wiki", "core"].includes(r.layer || "") ? (
                  <button className="lm-wiki-link" onClick={() => open(r.path!)}>
                    {r.title}
                  </button>
                ) : (
                  <strong>{r.title}</strong>
                )}
                <Tags
                  items={[
                    r.layer && t(r.layer),
                    r.category,
                    r.date,
                    r.source,
                    ...r.tags,
                    r.score !== undefined ? t("rank") + " " + r.score.toFixed(2) : "",
                  ]}
                />
                <div className="lm-memory-text">{search ? (r.snippet ?? r.content) : r.content}</div>
              </div>
              {!search && (
                <Button onClick={() => remove("entries/" + encodeURIComponent(r.id), r.title)}>
                  <Trash2 />
                  {t("remove")}
                </Button>
              )}
            </article>
          ))}
        </Card>
      ) : !external || id ? (
        <EmptyState icon={Search} title={t(search && !term ? "type" : tab === "daily" ? "empty" : "none")} />
      ) : null}
      {a.confirmation}
    </>
  );
}
export function mount(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "memory",
    import.meta.url,
    <Workbench>
      <Memory />
    </Workbench>,
  );
}
