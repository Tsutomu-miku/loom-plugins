import { useState } from "react";
import { CalendarClock, Pencil, Plus, Trash2, Play, RefreshCw, Clock, History } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  Switch,
  EmptyState,
  Skeleton,
  mountPlugin,
  useSDK,
  type Json,
  type SDK,
} from "@loom/plugin-ui";
import {
  Workbench,
  useRead,
  useText,
  useActions,
  Modal,
  Failure,
  Choice,
  Field,
  Toggle,
  values,
} from "../../../packages/plugin-ui/workbench";
import { copy } from "./labels";
import { describeSchedule, canAutoRefresh } from "./schedule";

type Action = { fqn: string; nodeId: string; name: string; nodeName?: string; risk: string };
type Attempt = {
  id: string;
  startedAt: number;
  scheduledAt?: number;
  source: string;
  error?: string;
  status: string;
  runId?: string;
  workflow?: {
    workflowId: string;
    id: string;
    status: string;
    failures?: { id: string; label?: string; error?: string; resentAt?: number; retryable?: boolean }[];
  };
};
type Job = {
  id: string;
  name: string;
  nodeId: string;
  action: string;
  cron: string;
  timezone: string;
  input: Json;
  risk: string;
  enabled: boolean;
  allowWrite: boolean;
  nextAt?: number;
  skippedAt?: number;
  attempts: Attempt[];
};
type Contract = {
  input_schema?: {
    properties?: Record<string, { type?: string; description?: string; default?: Json }>;
    required?: string[];
  };
  examples?: { input: Json }[];
};
function format(at: number | undefined, timezone: string, locale: string) {
  return at
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(
        at,
      )
    : "—";
}
function Editor({ job, close }: { job?: Job; close: () => void }) {
  const t = useText(copy),
    sdk = useSDK(),
    ops = useActions(t),
    query = useRead<{ actions: Action[] }>("actions");
  const [target, choose] = useState(job ? job.nodeId + "/" + job.action : ""),
    [allowed, consent] = useState(!!job?.allowWrite),
    [enabled, enable] = useState(job?.enabled ?? true);
  const [input, setInput] = useState(JSON.stringify(job?.input ?? {}, null, 2)),
    [times, preview] = useState(""),
    [error, fail] = useState("");
  const actions = [...(query.data?.actions ?? [])];
  const key = (o: Action) => o.nodeId + "/" + o.fqn;
  if (job && !actions.some((a) => a.fqn === job.action && a.nodeId === job.nodeId))
    actions.push({ fqn: job.action, nodeId: job.nodeId, risk: job.risk, name: job.action });
  const current = actions.find((a) => key(a) === target);
  const { data } = useRead<Contract>(
    current ? "action?" + new URLSearchParams({ action: current.fqn, nodeId: current.nodeId }) : "",
  );
  const schema = data?.input_schema,
    props = Object.entries(schema?.properties ?? {});
  const example = data?.examples?.find(
    (e) => e.input && !JSON.stringify(e.input).includes("[REDACTED]"),
  )?.input;
  const defaults = Object.fromEntries(
    props.filter(([, v]) => Object.hasOwn(v, "default")).map(([k, v]) => [k, v.default]),
  );
  const template = example ?? (Object.keys(defaults).length ? defaults : null);
  function submit(form: HTMLFormElement, view: boolean) {
    const { cron, timezone, name } = values(form);
    void ops.run(async () => {
      fail("");
      try {
        if (view) {
          preview("");
          const { next } = await sdk.apiFetch<{ next: number[] }>("preview", {
            method: "POST",
            body: { cron, timezone },
          });
          preview(next.map((at) => format(at, timezone, sdk.locale)).join(" · "));
          return;
        }
        let params: Json;
        try {
          params = JSON.parse(input);
        } catch {
          throw Error("invalid_job");
        }
        if (!params || Array.isArray(params) || typeof params !== "object" || !current)
          throw Error("invalid_job");
        if (current.risk === "write" && !allowed) throw Error("write_consent_required");
        await sdk.apiFetch(job ? "jobs/" + job.id : "jobs", {
          method: job ? "PUT" : "POST",
          body: {
            name,
            cron,
            timezone,
            nodeId: current.nodeId,
            action: current.fqn,
            enabled,
            input: params,
            allowWrite: current.risk === "write" && allowed,
          },
        });
        close();
        await ops.client.invalidateQueries({ queryKey: ["jobs"] });
      } catch (e) {
        fail(t(e instanceof Error && Object.hasOwn(copy, e.message) ? e.message : "scheduler_unavailable"));
      }
    });
  }
  const cancel = () => {
    if (!ops.busy) close();
  };
  return (
    <Modal title={t(job ? "edit" : "add")} close={cancel}>
      <form
        className="scheduler-fields"
        onSubmit={(e) => {
          e.preventDefault();
          submit(e.currentTarget, false);
        }}
      >
        <Field name="name" label={t("name")} defaultValue={job?.name} required maxLength={100} />
        <Failure error={query.error} retry={query.refetch} />
        <div className="lm-field">
          {t("target")}
          <Choice
            label={t("target")}
            value={target}
            change={(v) => {
              choose(v);
              consent(false);
            }}
            options={[
              ["", t("select")],
              ...actions.map((a): [string, string] => [
                key(a),
                [a.name, a.nodeName || a.nodeId, t(a.risk)].join(" · "),
              ]),
            ]}
          />
        </div>
        {current?.risk === "confirm" && <p className="lm-help">{t("approval")}</p>}
        {current?.risk === "write" && <Toggle label={t("writeConsent")} checked={allowed} change={consent} />}
        <div className="lm-grid-2">
          <Field
            label={t("cron")}
            name="cron"
            defaultValue={job?.cron ?? "0 9 * * *"}
            readOnly={ops.busy}
            onChange={() => preview("")}
            maxLength={120}
            required
          />
          <Field
            label={t("timezone")}
            name="timezone"
            defaultValue={job?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC"}
            readOnly={ops.busy}
            onChange={() => preview("")}
            maxLength={80}
            required
          />
        </div>
        <small className="lm-help">{t("cronExample")}</small>
        <div className="lm-actions">
          <Button disabled={ops.busy} onClick={(e) => submit(e.currentTarget.form!, true)}>
            <Clock />
            {t("preview")}
          </Button>
          <output>{times}</output>
        </div>
        <label className="lm-field">
          {t("input")}
          <textarea
            name="input"
            className="lm-textarea"
            rows={5}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            required
          />
        </label>
        {!!props.length && (
          <ul className="lm-help">
            {props.map(([k, v]) => (
              <li key={k}>
                {[k, v.type, schema?.required?.includes(k) && t("required"), v.description]
                  .filter(Boolean)
                  .join(" · ")}
              </li>
            ))}
          </ul>
        )}
        {template && (
          <Button onClick={() => setInput(JSON.stringify(template, null, 2))}>{t("template")}</Button>
        )}
        <Toggle checked={enabled} change={enable} label={t("enabled")} />
        {error && (
          <p className="lm-banner is-error" role="alert">
            {error}
          </p>
        )}
        <div className="lm-actions justify-end">
          <Button onClick={cancel}>{t("cancel")}</Button>
          <Button variant="primary" type="submit" disabled={ops.busy || !query.data}>
            {t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function Page() {
  const sdk = useSDK(),
    t = useText(copy),
    ops = useActions(t);
  const [editor, edit] = useState<Job | null>();
  const query = useRead<{ jobs: Job[] }>(
    "jobs",
    canAutoRefresh({ pending: ops.busy, dialogOpen: editor !== undefined || !!ops.confirmation }) ? 5000 : 0,
  );
  const jobs = query.data?.jobs;
  function row(job: Job) {
    const path = "jobs/" + job.id,
      latest = job.attempts[0],
      locked = ops.busy || ["submitting", "pending_approval", "queued", "running"].includes(latest?.status);
    const time = (at?: number) => format(at, job.timezone, sdk.locale);
    function outcome(attempt?: Attempt) {
      const run = attempt?.workflow;
      return (
        run && (
          <div className="lm-actions">
            {t("launched")} · {t("workflow")} {t(run.status)}
            {run.id && (
              <a href={"/p/workflows?" + new URLSearchParams({ workflow: run.workflowId, run: run.id })}>
                {t("details")}
              </a>
            )}
            {run.failures?.map((step) => (
              <div key={step.id}>
                {step.label || step.id} · {t(step.error || "failed")}{" "}
                {step.resentAt
                  ? t("resent")
                  : step.retryable && (
                      <Button
                        disabled={ops.busy}
                        onClick={() =>
                          ops.write(
                            path + "/attempts/" + encodeURIComponent(attempt!.id) + "/resend",
                            "POST",
                            { runId: run.id, stepId: step.id },
                          )
                        }
                      >
                        {t("resend")}
                      </Button>
                    )}
              </div>
            ))}
          </div>
        )
      );
    }
    return (
      <Card key={job.id} className="scheduler-job" data-job={job.id}>
        <header className="lm-card-head">
          <h2>{job.name}</h2>
          <Switch
            aria-label={t(job.enabled ? "pause" : "resume") + " · " + job.name}
            checked={job.enabled}
            disabled={ops.busy}
            onCheckedChange={(enabled) => ops.write(path, "PATCH", { enabled })}
          />
        </header>
        <div className="lm-actions">
          <Badge>{job.action}</Badge>
          <Badge>{job.nodeId}</Badge>
          <Badge tone={job.risk === "read" ? "ok" : "warn"}>{t(job.risk)}</Badge>
        </div>
        <div className="scheduler-times">
          <strong title={job.cron}>
            <CalendarClock /> {describeSchedule(job.cron, sdk.locale)}
          </strong>{" "}
          · {job.timezone}
          <br />
          {t("next")} <time>{time(job.nextAt)}</time>
          {!!job.skippedAt && (
            <>
              <br />
              {t("skipped")} <time>{time(job.skippedAt)}</time>
            </>
          )}
        </div>
        <div className="lm-actions">
          <Button variant="primary" disabled={locked} onClick={() => ops.write(path + "/run", "POST")}>
            <Play />
            {t("run")}
          </Button>
          <Button disabled={locked} onClick={() => edit(job)}>
            <Pencil />
            {t("edit")}
          </Button>
          <Button
            variant="destructive"
            disabled={locked}
            onClick={() =>
              ops.ask(t("remove"), job.name + " · " + t("deletePrompt"), () => ops.write(path, "DELETE"))
            }
          >
            <Trash2 />
            {t("remove")}
          </Button>
          {latest?.status === "pending_approval" && (
            <>
              <a href="/approvals">{t("approvalQueue")}</a>
              <Button disabled={ops.busy} onClick={() => ops.write(path + "/cancel-approval", "POST")}>
                {t("cancelApproval")}
              </Button>
            </>
          )}
        </div>
        {outcome(latest)}
        <details>
          <summary>
            <History /> {t("history")}{" "}
            {latest && <Badge>{t(latest.workflow?.status ?? latest.status)}</Badge>}
          </summary>
          {job.attempts.length ? (
            job.attempts.map((a) => (
              <div className="lm-row" key={a.id}>
                <div className="lm-row-main">
                  <time>{time(a.scheduledAt ?? a.startedAt)}</time> · {t(a.source)}
                  {a !== latest && outcome(a)}
                  {a.error && <p>{t(a.error)}</p>}
                </div>
                <Badge>{t(a.workflow ? "launched" : a.status)}</Badge>
                {a.runId && <a href={"/runs/" + encodeURIComponent(a.runId)}>{t("details")}</a>}
              </div>
            ))
          ) : (
            <p>{t("noRuns")}</p>
          )}
        </details>
      </Card>
    );
  }
  return (
    <section className="lm-page scheduler-page">
      <header className="lm-page-head">
        {!sdk.embedded && <h1 className="lm-title">{t("title")}</h1>}
        <div className="lm-actions">
          <Button onClick={() => query.refetch()} disabled={ops.busy}>
            <RefreshCw />
            {t("reload")}
          </Button>
          <Button variant="primary" onClick={() => edit(null)}>
            <Plus />
            {t("add")}
          </Button>
        </div>
      </header>
      <Failure error={query.error} retry={query.refetch} />
      {query.isLoading && <Skeleton className="h-32" />}
      {jobs &&
        (jobs.length ? (
          <div className="lm-grid-auto scheduler-jobs">{jobs.map(row)}</div>
        ) : (
          <EmptyState icon={CalendarClock} title={t("empty")} />
        ))}
      {editor !== undefined && <Editor job={editor ?? undefined} close={() => edit(undefined)} />}
      {ops.confirmation}
    </section>
  );
}
export function mount(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "scheduler",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
