import { useState, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  CalendarClock,
  FlaskConical,
  History,
  Play,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Workflow,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  DropdownMenu,
  EmptyState,
  Skeleton,
  Switch,
  mountPlugin,
  useSDK,
  type SDK,
} from "@loom/plugin-ui";
import {
  Workbench,
  Toggle,
  Failure,
  useText,
  useRead,
  useActions,
  Choice,
} from "../../../packages/plugin-ui/workbench";
import { words } from "./copy";
import {
  active,
  blank,
  defaults,
  editable,
  elapsed,
  json,
  nameOf,
  replaySteps,
  stamp,
  triggers,
  type Action,
  type Draft,
  type Flow,
  type Step,
  type Summary,
  type Run,
} from "./model";
import { Canvas, Mini, State } from "./canvas";
import { Dialogs, type Prompt, type Open } from "./dialogs";
import { Inspector } from "./inspector";

type Session = { flow: Flow | null; replay: boolean; runId?: string; schedule?: boolean };
function useCommands() {
  const t = useText(words),
    sdk = useSDK(),
    ops = useActions(t);
  const [prompt, show] = useState<Prompt>();
  function launch(id: string, trial = false) {
    void ops.run(async () => {
      const path = "workflows/" + id;
      const [flow, review] = await Promise.all([
        sdk.apiFetch<Flow>(path),
        sdk.apiFetch<Extract<Prompt, { type: "run" }>["review"]>(path + "/preview"),
      ]);
      show({ type: "run", flow, trial, review });
    });
  }
  function failures(run: Run) {
    return run.failures?.map((f) => (
      <div key={f.id} className="lm-actions">
        {f.label || f.id} · {t(f.error || "failed")}{" "}
        {f.resentAt
          ? t("resent")
          : f.retryable && (
              <Button
                disabled={ops.busy}
                onClick={() => ops.write("runs/" + run.id + "/resend", "POST", { stepId: f.id })}
              >
                {t("resend")}
              </Button>
            )}
      </div>
    ));
  }
  return { t, sdk, ops, prompt, show, launch, failures };
}
function List({
  actions,
  open,
  initial,
}: {
  initial: React.RefObject<boolean>;
  actions: Action[];
  open: Open;
}) {
  const { t, sdk, ops, prompt, show, launch, failures } = useCommands();
  const query = useQuery({
    queryKey: ["workflows"],
    queryFn: () => sdk.apiFetch<{ workflows: Summary[] }>("workflows"),
    refetchInterval: (q) =>
      !prompt && !ops.busy && q.state.data?.workflows.some((w) => active.has(w.lastRun?.status ?? ""))
        ? 1500
        : false,
  });
  const list = query.data?.workflows;
  useEffect(() => {
    const params = new URLSearchParams(location.search),
      id = params.get("workflow");
    if (!initial.current || !id || !/^([a-f0-9-]{36})$/.test(id)) return;
    initial.current = false;
    void ops.run(async () =>
      open(await sdk.apiFetch<Flow>("workflows/" + id), true, params.get("run") ?? undefined),
    );
  }, []);
  return (
    <>
      <header className="lm-page-head wf-list-head">
        {!sdk.embedded && <h1 className="lm-title">{t("title")}</h1>}
        <div className="lm-actions">
          <Button onClick={() => query.refetch()}>
            <RefreshCw />
            {t("reload")}
          </Button>
          <Button disabled={ops.busy} onClick={() => show({ type: "templates" })}>
            {t("templates")}
          </Button>
          <Button variant="primary" disabled={ops.busy} onClick={() => open(null)}>
            <Plus />
            {t("add")}
          </Button>
        </div>
      </header>
      <Failure error={query.error} retry={query.refetch} />
      {query.isLoading && <Skeleton className="h-32" />}
      {list && !list.length && <EmptyState icon={Workflow} title={t("empty")} />}
      <div className="wf-list">
        {list?.map((w) => {
          const path = "workflows/" + w.id,
            last = w.lastRun;
          const enter = (replay = false, schedule = false) =>
            ops.run(async () => open(await sdk.apiFetch<Flow>(path), replay, undefined, schedule));
          return (
            <Card key={w.id} className="wf-card">
              <div className="wf-enabled">
                <Switch
                  aria-label={t("enabled") + " · " + w.name}
                  checked={w.enabled}
                  disabled={ops.busy}
                  onCheckedChange={(enabled) =>
                    ops.run(async () => {
                      const flow = await sdk.apiFetch<Flow>(path);
                      await sdk.apiFetch(path, {
                        method: "PUT",
                        body: { definition: { ...editable(flow), enabled }, expectedRevision: flow.revision },
                      });
                      await query.refetch();
                    })
                  }
                />
              </div>
              <button type="button" className="wf-card-body" onClick={() => enter()}>
                <span className="wf-card-title">
                  <strong>{w.name}</strong>
                  <Badge>
                    {w.stepCount} {t("steps")}
                  </Badge>
                </span>
                <span className="wf-card-description">{w.description}</span>
              </button>
              <div className="wf-card-flow">
                <Mini
                  steps={w.stepPreviews ?? []}
                  actions={actions}
                  t={t}
                  summary={triggers(w, t, w.schedules)}
                />
                <div className="wf-last">
                  <span>{t("previous")}</span>
                  {last ? (
                    <>
                      <State value={last.status} t={t} />
                      <time>{stamp(last.startedAt)}</time>
                      <small>{elapsed(last)}</small>
                      {failures(last)}
                    </>
                  ) : (
                    <small>{t("noRuns")}</small>
                  )}
                </div>
              </div>
              <footer className="lm-actions">
                <Button variant="primary" onClick={() => enter()}>
                  {t("open")}
                </Button>
                <Button disabled={ops.busy || !w.enabled} onClick={() => launch(w.id)}>
                  <Play />
                  {t("run")}
                </Button>
                <div className="wf-more">
                  <DropdownMenu
                    items={[
                      { label: t("replay"), icon: <History />, action: () => enter(true) },
                      { label: t("trial"), icon: <FlaskConical />, action: () => launch(w.id, true) },
                      { label: t("schedule"), icon: <CalendarClock />, action: () => enter(false, true) },
                      {
                        label: t("delete"),
                        icon: <Trash2 />,
                        danger: true,
                        action: () =>
                          ops.ask(t("delete"), w.name + " · " + t("removePrompt"), () =>
                            ops.write(path, "DELETE", { revision: w.revision }),
                          ),
                      },
                    ]}
                  />
                </div>
              </footer>
            </Card>
          );
        })}
      </div>
      {ops.confirmation}
      {prompt && (
        <Dialogs
          actions={actions}
          prompt={prompt}
          close={() => show(undefined)}
          open={open}
          replace={() => {}}
        />
      )}
    </>
  );
}
function Replay({ run, step, actions, edit }: { run?: Run; step?: Step; actions: Action[]; edit?(): void }) {
  const t = useText(words),
    r = step ?? run;
  if (!r) return <p>{t("noRuns")}</p>;
  const child = step?.childRunId,
    approval = step?.status === "pending_approval",
    reason = r.reason ?? r.error;
  return (
    <div className="wf-inspector-fields">
      <h3>{step ? nameOf(step, actions, t) : t("trigger")}</h3>
      <div className="wf-run-details">
        <State value={r.status ?? ""} t={t} />
        {t("duration")} · {elapsed(r)}
      </div>
      {typeof step?.data?.matched === "boolean" && <p>{t(step.data.matched ? "matched" : "unmatched")}</p>}
      {step?.summary && <p>{step.summary}</p>}
      {reason && <p>{t(reason === "condition" ? "conditionSkipped" : reason)}</p>}
      {step?.dataTruncated && <small>{t("dataTruncated")}</small>}
      {step?.data !== undefined && (
        <details className="wf-advanced">
          <summary>{t("resultData")}</summary>
          <pre>{json(step.data)}</pre>
        </details>
      )}
      {child && /^run_[a-f0-9-]{36}$/.test(child) && (
        <a href={approval ? "/approvals" : "/runs/" + child}>{t(approval ? "approvalQueue" : "childRun")}</a>
      )}
      {edit && <Button onClick={edit}>{t("editNode")}</Button>}
    </div>
  );
}
function Studio({
  session,
  actions,
  back,
  open,
}: {
  session: Session;
  actions: Action[];
  back: () => void;
  open: Open;
}) {
  const { t, sdk, ops, prompt, show, launch, failures } = useCommands();
  const [original, save] = useState(session.flow),
    [draft, set] = useState(() => editable(session.flow ?? blank));
  const [replay, mode] = useState(session.replay),
    [chosen, choose] = useState(session.runId),
    [selected, pick] = useState(-1),
    [insertion, expand] = useState<number>(),
    [mobile, reveal] = useState(!!session.schedule);
  const [errors, buffer] = useState<Record<number, string>>({}),
    [revision, bump] = useState(0);
  const id = original?.id,
    path = "workflows/" + id,
    dirty = !original || !!Object.keys(errors).length || json(draft) !== json(editable(original));
  const detail = useRead<Flow>(id ? path : "");
  const flow = detail.data ?? original;
  const history = useQuery({
    queryKey: ["history", id],
    enabled: !!id,
    queryFn: () => sdk.apiFetch<{ runs: Run[] }>("runs?workflowId=" + id),
    refetchInterval: (q) =>
      replay && !prompt && q.state.data?.runs.some((r) => active.has(r.status)) ? 1500 : false,
  });
  const runs = history.data?.runs ?? [],
    runId = (replay ? chosen : undefined) ?? runs[0]?.id;
  const result = useQuery({
    queryKey: ["run", id, runId],
    enabled: !!runId,
    queryFn: async () => {
      const r = await sdk.apiFetch<Run>("runs/" + encodeURIComponent(runId!));
      if (r.workflowId !== id) throw Error(t("run_not_found"));
      return r;
    },
    refetchInterval: (q) => (replay && !prompt && active.has(q.state.data?.status ?? "") ? 1500 : false),
  });
  const run = result.data,
    steps = replay ? (run ? replaySteps(run, draft.steps) : []) : draft.steps;
  const index = draft.steps.findIndex((s) => s.id === steps[selected]?.id);
  function select(i: number, visible = true) {
    pick(i);
    expand(undefined);
    reveal(visible);
  }
  function switchMode(value: boolean, i = -1) {
    mode(value);
    select(i, i !== -1);
  }
  function update(v: Partial<Draft>) {
    set({ ...draft, ...v });
  }
  function patch(v: Partial<Step>) {
    update({ steps: draft.steps.map((s, i) => (i === selected ? { ...s, ...v } : s)) });
  }
  function reorder(order: number[], next: Step[], i: number) {
    const invalid: Record<number, string> = {};
    if (errors[-1] !== undefined) invalid[-1] = errors[-1];
    order.forEach((from, to) => {
      if (from >= 0 && errors[from] !== undefined) invalid[to] = errors[from];
    });
    buffer(invalid);
    update({ steps: next });
    bump(revision + 1);
    select(i);
  }
  function insert(i: number, type: Step["type"]) {
    const next = [...draft.steps],
      order = next.map((_, i) => i);
    let n = next.length + 1;
    while (next.some((s) => s.id === "step-" + n)) n++;
    next.splice(i, 0, { id: "step-" + n, type, onError: "stop", ...defaults[type] });
    order.splice(i, 0, -1);
    reorder(order, next, i);
  }
  function move(offset: number) {
    const next = [...draft.steps],
      order = next.map((_, i) => i),
      to = selected + offset;
    const [s] = next.splice(selected, 1);
    order.splice(selected, 1);
    if (offset) {
      next.splice(to, 0, s);
      order.splice(to, 0, selected);
    }
    reorder(order, next, Math.min(to, next.length - 1));
  }
  function replace(v: Draft) {
    set(v);
    buffer({});
    bump(revision + 1);
    switchMode(false);
  }
  function submit() {
    void ops.run(async () => {
      if (Object.keys(errors).length) throw Error("invalid_json");
      const clean = {
        ...draft,
        triggers: draft.triggers.map((r) =>
          r.match && !r.match.value.trim() ? { ...r, match: undefined } : r,
        ),
      };
      const saved = await sdk.apiFetch<Flow>(id ? path : "workflows", {
        method: id ? "PUT" : "POST",
        body: original ? { definition: clean, expectedRevision: original.revision } : clean,
      });
      save(saved);
      set(editable(saved));
      bump(revision + 1);
      await ops.client.invalidateQueries();
    });
  }
  const schedules = (
    <section className="wf-trigger-editor">
      <h3>{t("scheduleTitle")}</h3>
      {flow?.schedulerAvailable ? (
        <>
          {flow.schedules.map((job) => {
            const base = path + "/schedules/" + job.id;
            return (
              <div className="wf-schedule-row" key={job.id}>
                <div>
                  <strong>{job.name}</strong>
                  <code>{job.cron}</code>
                  <small>{job.timezone}</small>
                </div>
                <div className="lm-actions">
                  <Button onClick={() => show({ type: "schedule", flow, job })}>{t("edit")}</Button>
                  <Button
                    disabled={ops.busy}
                    onClick={() => ops.write(base + "/toggle", "PATCH", { enabled: !job.enabled })}
                  >
                    {t(job.enabled ? "pauseSchedule" : "enableSchedule")}
                  </Button>
                  <Button
                    onClick={() =>
                      ops.ask(t("delete"), job.name + " · " + t("removeSchedule"), () =>
                        ops.write(base, "DELETE"),
                      )
                    }
                  >
                    {t("delete")}
                  </Button>
                </div>
              </div>
            );
          })}
          <Button onClick={() => show({ type: "schedule", flow })}>{t("addSchedule")}</Button>
        </>
      ) : (
        <p>{t(flow ? "scheduler_unavailable" : "scheduleSaveFirst")}</p>
      )}
    </section>
  );
  return (
    <>
      <header className="wf-toolbar" data-toolbar="">
        <div className="wf-toolbar-top">
          <Button
            variant="ghost"
            disabled={ops.busy}
            onClick={() => (dirty ? ops.ask(t("discard"), draft.name || t("untitled"), back) : back())}
          >
            <ArrowLeft />
            {t("back")}
          </Button>
          <div className="wf-studio-title">
            <h1 className="lm-title">{draft.name || t("untitled")}</h1>
            {dirty && <Badge>{t("unsaved")}</Badge>}
            <Toggle
              checked={draft.enabled}
              label={t("enabled")}
              disabled={replay || ops.busy}
              change={(enabled) => update({ enabled })}
            />
          </div>
        </div>
        <div className="wf-toolbar-bottom">
          <div className="lm-segmented">
            <Button aria-pressed={!replay} onClick={() => switchMode(false)}>
              {t("canvas")}
            </Button>
            <Button aria-pressed={replay} disabled={!id} onClick={() => switchMode(true)}>
              {t("replay")}
            </Button>
          </div>
          <div className="lm-actions">
            <Button
              disabled={!id}
              onClick={() => {
                mode(false);
                select(-1);
              }}
            >
              {t("schedule")}
            </Button>
            <Button disabled={ops.busy} onClick={() => show({ type: "source", draft })}>
              {t("source")}
            </Button>
            <Button disabled={dirty || !id || ops.busy} onClick={() => launch(id!, true)}>
              {t("trial")}
            </Button>
            {dirty ? (
              <Button variant="primary" busy={ops.busy} onClick={submit}>
                <Save />
                {t("save")}
              </Button>
            ) : (
              <Button variant="primary" disabled={!draft.enabled || ops.busy} onClick={() => launch(id!)}>
                <Play />
                {t("run")}
              </Button>
            )}
          </div>
        </div>
      </header>
      {replay && (
        <>
          <Failure error={history.error ?? result.error} />
          <div className="wf-history">
            {runs.length ? (
              <Choice
                label={t("chooseRun")}
                value={runId ?? ""}
                change={(v) => {
                  choose(v);
                  select(-1, false);
                }}
                options={runs.map((r) => [
                  r.id,
                  [
                    stamp(r.startedAt),
                    t(r.trigger === "schedule" ? "scheduleTrigger" : r.trigger),
                    r.dryRun ? t("trial") : "",
                    t(r.status),
                    elapsed(r),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ])}
              />
            ) : (
              t(history.isLoading ? "loading" : "noRuns")
            )}
            {run && (
              <div className="wf-history-meta">
                <State value={run.status} t={t} />
                {run.dryRun && <Badge>{t("trial")}</Badge>}
                {elapsed(run)}
                {failures(run)}
              </div>
            )}
          </div>
        </>
      )}
      <div className="wf-studio-grid" inert={ops.busy}>
        <div className="wf-canvas">
          <Canvas
            {...{ steps, actions, t, selected, replay, insertion, select, expand, insert }}
            run={replay ? run : undefined}
            summary={triggers(draft, t, flow?.schedules)}
          />
        </div>
        <aside
          className="wf-inspector"
          data-open={mobile || undefined}
          onKeyDown={(e) => {
            if (e.key === "Escape") reveal(false);
          }}
        >
          <header className="wf-inspector-head">
            <h2>{t("properties")}</h2>
            <Button variant="ghost" className="wf-inspector-close" onClick={() => reveal(false)}>
              <X />
              {t("close")}
            </Button>
          </header>
          <div className="wf-inspector-body">
            {replay ? (
              <Replay
                run={run}
                step={steps[selected]}
                actions={actions}
                edit={index < 0 ? undefined : () => switchMode(false, index)}
              />
            ) : (
              <Inspector
                key={revision + ":" + selected}
                {...{ draft, actions, update, patch, move, schedules }}
                recent={run}
                index={selected}
                invalid={errors[selected]}
                buffer={(v) => {
                  const next = { ...errors };
                  if (v === undefined) delete next[selected];
                  else next[selected] = v;
                  buffer(next);
                }}
              />
            )}
          </div>
        </aside>
      </div>
      {ops.confirmation}
      {prompt && (
        <Dialogs
          prompt={prompt}
          actions={actions}
          close={() => show(undefined)}
          open={open}
          replace={replace}
        />
      )}
    </>
  );
}
function Page() {
  const initial = useRef(true);
  const [session, set] = useState<Session>(),
    { data } = useRead<{ actions: Action[] }>("actions");
  const open: Open = (flow, replay = false, runId, schedule) => set({ flow, replay, runId, schedule });
  const props = { actions: data?.actions ?? [], open };
  return (
    <section className="lm-page wf-page">
      {session ? (
        <Studio key={session.runId ?? "edit"} session={session} back={() => set(undefined)} {...props} />
      ) : (
        <List {...props} initial={initial} />
      )}
    </section>
  );
}
export function mount(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "workflows",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
