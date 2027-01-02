import { useState, type ReactNode } from "react";
import { Button, useSDK } from "@loom/plugin-ui";
import {
  Modal,
  Field,
  Toggle,
  values,
  useActions,
  useRead,
  useText,
  Failure,
} from "../../../packages/plugin-ui/workbench";
import { words } from "./copy";
import {
  blank,
  defaults,
  editable,
  json,
  readJson,
  type Action,
  type Draft,
  type Flow,
  type Schedule,
  type Step,
} from "./model";
import { SelectField } from "./inspector";
import { Mini } from "./canvas";

type Review = { revision: string; risks: { id: string; action: string; risk: string }[] };
export type Prompt =
  | { type: "templates" }
  | { type: "source"; draft: Draft }
  | { type: "schedule"; flow: Flow; job?: Schedule }
  | { type: "run"; flow: Flow; trial: boolean; review: Review };
export type Open = (flow: Flow | null, replay?: boolean, runId?: string, schedule?: boolean) => void;
const presets = [
  ["daily0830", "30 8 * * *"],
  ["daily0900", "0 9 * * *"],
  ["sunday0900", "0 9 * * 0"],
  ["hourly", "0 * * * *"],
];
type Template = {
  id: string;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  stepPreviews: Step[];
};
export function Dialogs({
  prompt: p,
  close,
  open,
  replace,
  actions,
}: {
  prompt: Prompt;
  close: () => void;
  open: Open;
  replace: (v: Draft) => void;
  actions: Action[];
}) {
  const t = useText(words),
    sdk = useSDK(),
    ops = useActions(t),
    en = sdk.locale === "en";
  const templates = useRead<{ templates: Template[] }>(p.type === "templates" ? "templates" : "");
  const job = p.type === "schedule" ? p.job : undefined;
  const [enabled, toggle] = useState(job?.enabled ?? true),
    [cron, change] = useState(job?.cron ?? presets[0][1]),
    [confirmed, check] = useState(false),
    [failure, error] = useState("");
  const cancel = () => !ops.busy && close();
  function send(action: () => Promise<void>) {
    void ops.run(async () => {
      try {
        await action();
        close();
        await ops.client.invalidateQueries();
      } catch (e) {
        error(t(e instanceof Error ? e.message : "failure"));
      }
    });
  }
  if (p.type === "templates")
    return (
      <Modal title={t("templates")} close={cancel}>
        <Failure error={templates.error} retry={templates.refetch} />
        <div className="wf-dialog">
          {templates.data?.templates.map((v) => (
            <article key={v.id} className="wf-template">
              <div>
                <h3>{en ? v.nameEn : v.name}</h3>
                <p>{en ? v.descriptionEn : v.description}</p>
                <Mini
                  steps={v.stepPreviews.map((s) => (en ? { ...s, label: s.labelEn } : s))}
                  actions={actions}
                  t={t}
                />
              </div>
              <Button
                disabled={ops.busy}
                onClick={() =>
                  send(async () =>
                    open(
                      await sdk.apiFetch<Flow>("templates/" + v.id + "/import", {
                        method: "POST",
                        body: { locale: sdk.locale },
                      }),
                    ),
                  )
                }
              >
                {t("import")}
              </Button>
            </article>
          ))}
          {failure && <p role="alert">{failure}</p>}
        </div>
      </Modal>
    );
  let title: string, submit: string, content: ReactNode;
  if (p.type === "schedule") {
    title = t(job ? "edit" : "addSchedule");
    submit = t("save");
    content = (
      <>
        <Field
          name="name"
          label={t("name")}
          defaultValue={job?.name ?? p.flow.name}
          required
          maxLength={100}
        />
        <SelectField
          name="schedulePreset"
          value={presets.some((v) => v[1] === cron) ? cron : ""}
          change={(v) => change(v)}
          options={[["", t("customCron")], ...presets.map(([k, v]): [string, string] => [v, t(k)])]}
        />
        <Field
          name="cron"
          label={t("cron")}
          value={cron}
          onChange={(e) => change(e.target.value)}
          required
          maxLength={120}
        />
        <Field
          name="timezone"
          label={t("timezone")}
          defaultValue={job?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC"}
          required
          maxLength={80}
        />
        <Toggle label={t("enabled")} checked={enabled} change={toggle} />
        <details className="wf-advanced">
          <summary>{t("advanced")}</summary>
          <label className="lm-field">
            {t(job ? "replaceScheduleInputs" : "scheduleInputs")}
            <textarea className="lm-textarea" rows={4} name="scheduleInputs" />
          </label>
        </details>
      </>
    );
  } else if (p.type === "source") {
    title = t("source");
    submit = t("form");
    content = (
      <label className="lm-field">
        {t("draft")}
        <textarea className="lm-textarea" name="definition" rows={18} defaultValue={json(p.draft)} />
      </label>
    );
  } else {
    const { flow, trial, review } = p,
      risky = !trial && !!review.risks.length,
      props = Object.entries(flow.inputsSchema.properties ?? {});
    title = t(trial ? "trial" : "run");
    submit = risky ? t("confirm") : title;
    content = (
      <>
        <h3>{flow.name}</h3>
        {!!props.length && (
          <>
            <label className="lm-field">
              {t("input")}
              <textarea
                className="lm-textarea"
                rows={4}
                name="inputs"
                defaultValue={json(Object.fromEntries(props.map(([k, v]) => [k, v.default])))}
              />
            </label>
            <details>
              <summary>{t("inputFields")}</summary>
              <pre>{json(flow.inputsSchema)}</pre>
            </details>
          </>
        )}
        {risky && (
          <section className="lm-banner is-warn">
            <strong>{t("previewLabel")}</strong>
            <ul>
              {review.risks.map((r) => (
                <li key={r.id}>
                  {flow.steps.find((s) => s.id === r.id)?.label || r.action} ·{" "}
                  {t(r.risk === "confirm" ? "needsApproval" : "writes")}
                </li>
              ))}
            </ul>
            <Toggle label={t("confirmCheck")} checked={confirmed} change={check} />
          </section>
        )}
        {trial && <p>{t("trialHelp")}</p>}
      </>
    );
  }
  function save(v: Record<string, string>) {
    send(async () => {
      if (p.type === "source") {
        const draft = readJson(v.definition);
        if (
          typeof draft?.name !== "string" ||
          (draft.description !== undefined && typeof draft.description !== "string") ||
          (draft.enabled !== undefined && typeof draft.enabled !== "boolean") ||
          !Array.isArray(draft.steps) ||
          draft.steps.some(
            (s: Step) =>
              !Object.hasOwn(defaults, s?.type) ||
              typeof s.id !== "string" ||
              [s.label, s.fqn, s.title, s.body, s.nodeId, s.onFalse, s.op, s.risk, s.notifyTitle].some(
                (v) => v !== undefined && typeof v !== "string",
              ),
          ) ||
          (draft.triggers !== undefined &&
            (!Array.isArray(draft.triggers) ||
              draft.triggers.some(
                (r: Draft["triggers"][number]) =>
                  !r ||
                  !["event", "webhook"].includes(r.type) ||
                  (r.event !== undefined && typeof r.event !== "string") ||
                  (r.match !== undefined && typeof r.match?.value !== "string"),
              )))
        )
          throw Error("invalid_workflow");
        replace(editable({ ...blank, ...draft }));
      } else if (p.type === "schedule") {
        await sdk.apiFetch("workflows/" + p.flow.id + "/schedules" + (job ? "/" + job.id : ""), {
          method: job ? "PUT" : "POST",
          body: {
            name: v.name,
            cron,
            timezone: v.timezone,
            enabled,
            ...(v.scheduleInputs.trim() && { inputs: readJson(v.scheduleInputs) }),
          },
        });
      } else if (p.type === "run") {
        if (!p.trial && p.review.risks.length && !confirmed) throw Error("confirmation_required");
        const run = await sdk.apiFetch<{ id: string }>("workflows/" + p.flow.id + "/run", {
          method: "POST",
          body: {
            inputs: v.inputs?.trim() ? readJson(v.inputs) : {},
            dryRun: p.trial,
            confirmation: p.review.revision,
          },
        });
        open(p.flow, true, run.id);
      }
    });
  }
  return (
    <Modal title={title} close={cancel}>
      <form
        className="wf-dialog grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save(values(e.currentTarget));
        }}
      >
        {content}
        {failure && (
          <p className="lm-banner is-error" role="alert">
            {failure}
          </p>
        )}
        <footer className="lm-actions justify-end">
          <Button onClick={cancel}>{t("cancel")}</Button>
          <Button variant="primary" type="submit" busy={ops.busy}>
            {submit}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
