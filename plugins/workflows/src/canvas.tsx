import { Fragment, type ReactNode } from "react";
import { ArrowRight, Bell, Check, Flag, GitBranch, Plus, Terminal, X, Zap } from "lucide-react";
import { Badge, Button } from "@loom/plugin-ui";
import type { Translate } from "../../../packages/plugin-ui/workbench";
import { elapsed, nameOf, pick, unary, type Action, type Step, type Run } from "./model";
const icons = { trigger: Zap, action: Terminal, condition: GitBranch, notify: Bell, end: Flag };
type Props = { steps: Step[]; actions: Action[]; t: Translate };
export function State({ value, t }: { value: string; t: Translate }) {
  const tone = ["succeeded", "enabled"].includes(value)
    ? "ok"
    : ["failed", "timed_out", "rejected", "interrupted"].includes(value)
      ? "danger"
      : ["pending_approval", "confirm", "completed_with_errors", "degraded"].includes(value)
        ? "warn"
        : ["running", "submitting", "write"].includes(value)
          ? "brand"
          : "neutral";
  return <Badge tone={tone}>{t(value === "confirm" ? "confirmRisk" : value)}</Badge>;
}
export function Value({ value, steps, actions, t }: Props & { value: unknown }) {
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  const result: ReactNode[] = [];
  let start = 0;
  for (const item of text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) {
    const [path, ...pipes] = item[1].split("|").map((v) => v.trim());
    const [root, id, , ...keys] = path.split(".");
    const origin = root === "steps" && steps.find((s) => s.id === id);
    const label = origin ? [nameOf(origin, actions, t), keys.join(".")].filter(Boolean).join(" · ") : path;
    result.push(
      text.slice(start, item.index),
      <span key={item.index} className="wf-var" title={item[0]}>
        {[label, ...pipes].join(" | ")}
      </span>,
    );
    start = item.index + item[0].length;
  }
  return (
    <>
      {result}
      {text.slice(start)}
    </>
  );
}
export function Mini({ steps, actions, t, summary }: Props & { summary?: string }) {
  return (
    <div className="wf-mini">
      <span className="wf-mini-node" data-kind="trigger">
        <Zap />
        {summary || t("trigger")}
      </span>
      {steps.slice(0, 4).map((s, i) => {
        const Icon = icons[s.type];
        return (
          <Fragment key={i}>
            <ArrowRight className="wf-mini-arrow" />
            <span className="wf-mini-node" data-kind={s.type}>
              <Icon />
              <span>{nameOf(s, actions, t)}</span>
            </span>
          </Fragment>
        );
      })}
      {steps.length > 4 && (
        <span className="wf-mini-extra">
          {steps.length - 4} {t("steps")}
        </span>
      )}
    </div>
  );
}
export function Canvas({
  steps,
  actions,
  t,
  selected = -1,
  replay,
  run,
  insertion,
  summary,
  select,
  expand,
  insert,
}: Props & {
  selected?: number;
  replay: boolean;
  run?: Run;
  insertion?: number;
  summary?: string;
  select: (i: number) => void;
  expand: (i?: number) => void;
  insert: (i: number, type: Step["type"]) => void;
}) {
  function next(i: number, dim = false) {
    return (
      <div className={"wf-connection" + (dim ? " is-dim" : "")}>
        {!replay && steps.length < 24 && (
          <button
            type="button"
            className="wf-plus"
            data-plus={i}
            aria-label={t("addStep") + " " + (i + 1)}
            aria-expanded={insertion === i}
            onClick={() => expand(insertion === i ? undefined : i)}
          >
            <Plus />
          </button>
        )}
        {!replay && insertion === i && (
          <div className="wf-insert-menu" role="group" aria-label={t("addStep")}>
            {(["action", "condition", "notify"] as const).map((kind, j) => {
              const Icon = icons[kind];
              return (
                <Button key={kind} onClick={() => insert(i, kind)}>
                  <Icon />
                  {t(["action", "guard", "sendNotice"][j])}
                </Button>
              );
            })}
          </div>
        )}
      </div>
    );
  }
  const show = (value: unknown) => <Value {...{ value, steps, actions, t }} />;
  const branch = (s: Step) =>
    !run ? "" : typeof s.data?.matched !== "boolean" ? "muted" : s.data.matched ? "matched" : "unmatched";
  const stop = (s: Step) => s.type === "condition" && s.onFalse === "stop_ok" && s.data?.matched === false;
  return (
    <div
      className={"wf-chain" + (steps.some((s) => s.type === "condition" && s.onFalse) ? " has-branches" : "")}
    >
      <div className="wf-node-wrap">
        <button
          type="button"
          className="wf-node wf-bookend"
          data-kind="trigger"
          aria-pressed={selected === -1}
          onClick={() => select(-1)}
        >
          <span className="wf-node-icon">
            <Zap />
          </span>
          <span className="wf-node-copy">
            <strong>{t("trigger")}</strong>
            <span className="wf-node-summary">
              {replay && run
                ? t(run.trigger === "schedule" ? "scheduleTrigger" : run.trigger)
                : summary || t("triggerHelp")}
            </span>
          </span>
        </button>
      </div>
      {next(0)}
      {steps.map((s, i) => {
        const prev = steps[i - 1],
          bypass = prev?.type === "condition" && prev.onFalse === "skip_next",
          Icon = icons[s.type],
          name = nameOf(s, actions, t);
        const pairs = Object.entries(s.input ?? {}).slice(0, 2),
          reason = s.reason ? t(s.reason === "condition" ? "conditionSkipped" : s.reason) : "";
        const risk = s.risk ?? (s.type === "notify" ? "write" : pick(s, actions)?.risk),
          status = replay ? s.status : risk;
        return (
          <Fragment key={i}>
            <div className="wf-node-wrap">
              <button
                type="button"
                className="wf-node"
                data-kind={s.type}
                data-state={replay ? s.status : ""}
                aria-pressed={selected === i}
                onClick={() => select(i)}
              >
                <span className="wf-node-icon">
                  <Icon />
                </span>
                <span className="wf-node-copy">
                  <span className="wf-node-type">{t(s.type)}</span>
                  <strong>{name}</strong>
                  <span className="wf-node-summary">
                    {s.type === "condition" && s.op ? (
                      <>
                        {t("when")} {show(s.left)} {t(s.op)} {!unary.has(s.op) && show(s.right)}
                      </>
                    ) : s.type === "notify" ? (
                      show(s.body || (name !== s.notifyTitle && s.notifyTitle) || reason)
                    ) : pairs.length ? (
                      pairs.map(([k, v]) => (
                        <Fragment key={k}>
                          {k} · {show(v)}{" "}
                        </Fragment>
                      ))
                    ) : (
                      reason || s.fqn
                    )}
                  </span>
                </span>
                <span className="wf-node-meta">
                  {status && <State value={status} t={t} />}
                  {replay && s.type === "condition" && typeof s.data?.matched === "boolean" && (
                    <small>{t(s.data.matched ? "matched" : "unmatched")}</small>
                  )}
                  {replay && !!s.finishedAt && <small>{elapsed(s)}</small>}
                </span>
              </button>
              {bypass && <span className={"wf-bypass " + branch(prev)} />}
            </div>
            {bypass && (
              <div className={"wf-merge " + branch(prev)}>
                <span>{t("merge")}</span>
              </div>
            )}
            {s.type === "condition" && s.onFalse && (
              <div className={"wf-branch " + branch(s)} data-branch={s.onFalse}>
                <span className="wf-true">
                  <Check />
                  {t("truePath")}
                </span>
                <span className="wf-false">
                  <X />
                  {t("falsePath")} <ArrowRight />
                  {t(s.onFalse === "skip_next" ? "falseSkip" : "falseStop")}
                </span>
              </div>
            )}
            {next(i + 1, replay && (s.status === "skipped" || steps[i + 1]?.status === "skipped" || stop(s)))}
          </Fragment>
        );
      })}
      <div className="wf-node-wrap">
        <div className={"wf-node wf-bookend" + (replay && steps.some(stop) ? " is-dim" : "")} data-kind="end">
          <span className="wf-node-icon">
            <Flag />
          </span>
          <strong>{t("end")}</strong>
        </div>
      </div>
    </div>
  );
}
