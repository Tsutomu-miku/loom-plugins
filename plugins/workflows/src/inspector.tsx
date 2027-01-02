import { useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Trash2, Plus } from "lucide-react";
import { Button, Input, Switch, type Json } from "@loom/plugin-ui";
import {
  Choice,
  Field,
  Toggle,
  useText,
  useRead,
  type Translate,
} from "../../../packages/plugin-ui/workbench";
import { words } from "./copy";
import {
  nameOf,
  operandText,
  parseOperand,
  setSchemaValue,
  unary,
  variablePaths,
  blank,
  json,
  type Rule,
  type Step,
  type Run,
  type Draft,
  type Schema,
  type Action,
  type Contract,
} from "./model";

export function SchemaFields({
  schema,
  input,
  t,
  change,
}: {
  schema: Schema;
  input: Json;
  t: Translate;
  change: (v: Json) => void;
}) {
  let complex = false;
  const fields = Object.entries(schema.properties ?? {}).map(([k, f]) => {
    if (!f || typeof f !== "object") return null;
    const label = (f.title || k) + (schema.required?.includes(k) ? " · " + t("required") : "");
    const v = Object.hasOwn(input, k) ? input[k] : undefined,
      template = typeof v === "string" && v.includes("{{");
    const kind = template
      ? "string"
      : Array.isArray(f.enum) &&
          f.enum.every((x) => x === null || ["string", "number", "boolean"].includes(typeof x))
        ? "enum"
        : (f.type ?? "");
    const set = (value: string | boolean) => change(setSchemaValue(input, schema, k, kind, value));
    const attrs = { "data-schema-field": k, "data-schema-kind": kind };
    if (kind === "boolean")
      return (
        <label key={k} className="lm-actions">
          <Switch {...attrs} checked={(v ?? f.default) === true} onCheckedChange={set} />
          {label}
        </label>
      );
    if (!["enum", "number", "integer", "string"].includes(kind)) {
      complex = true;
      return null;
    }
    const idx = f.enum?.indexOf(v) ?? -1;
    return (
      <div key={k} className="lm-field">
        {label}
        {kind === "enum" ? (
          <Choice
            label={label}
            options={[["", "—"], ...f.enum!.map((x, i): [string, string] => [String(i), String(x)])]}
            value={idx < 0 ? "" : String(idx)}
            change={set}
          />
        ) : (
          <Input
            type={kind === "string" ? "text" : "number"}
            step={kind === "string" ? undefined : kind === "integer" ? 1 : "any"}
            aria-label={label}
            {...attrs}
            placeholder={String(f.default ?? "")}
            value={String(v ?? "")}
            onChange={(e) => set(e.target.value)}
          />
        )}
        {f.description && <small className="lm-help">{f.description}</small>}
      </div>
    );
  });
  return (
    <>
      {fields}
      {complex && <p className="lm-help">{t("useJson")}</p>}
    </>
  );
}
export function SelectField({
  name,
  options,
  value,
  change,
}: {
  name: string;
  options: (string | [string, string])[];
  value?: string;
  change: (value: string) => void;
}) {
  const t = useText(words);
  return (
    <div className="lm-field">
      {t(name)}
      <Choice
        label={t(name)}
        value={value ?? ""}
        change={change}
        options={options.map((item) => (typeof item === "string" ? [item, t(item)] : item))}
      />
    </div>
  );
}
function Triggers({ rules, update }: { rules: Rule[]; update: (rules: Rule[]) => void }) {
  const t = useText(words),
    { data } = useRead<{ hooks: { id: string; name: string }[]; matchFields: Record<string, string[]> }>(
      "trigger-sources",
    );
  const fields = data?.matchFields ?? {},
    hooks = data?.hooks ?? [];
  return (
    <section className="wf-trigger-editor">
      <h3>{t("triggerSources")}</h3>
      <datalist id="wf-webhooks">
        {hooks.map((h) => (
          <option key={h.id} value={h.id}>
            {h.name}
          </option>
        ))}
      </datalist>
      {rules.map((r, i) => {
        const set = (p: Partial<Rule>) => update(rules.map((v, j) => (i === j ? { ...v, ...p } : v)));
        const topic = r.type === "webhook" ? "notification.webhook.received" : (r.event ?? "core.run.failed");
        const match = r.match ?? { field: "text", mode: "contains", value: "" };
        return (
          <div className="wf-trigger-rule" key={i}>
            <div className="wf-trigger-row">
              <Toggle
                label={t("enabled")}
                checked={r.enabled !== false}
                change={(enabled) => set({ enabled })}
              />
              <Button onClick={() => update(rules.filter((_, j) => j !== i))}>
                <Trash2 />
                {t("delete")}
              </Button>
            </div>
            <SelectField
              name="trigger"
              value={r.type}
              options={["event", "webhook"]}
              change={(type) =>
                set({
                  type,
                  match: undefined,
                  hookId: type === "webhook" ? (hooks[0]?.id ?? "") : undefined,
                  event: type === "event" ? "core.run.failed" : undefined,
                })
              }
            />
            {r.type === "webhook" ? (
              <Field
                label={t("hookId")}
                list="wf-webhooks"
                maxLength={80}
                value={r.hookId ?? ""}
                onChange={(e) => set({ hookId: e.target.value })}
              />
            ) : (
              <SelectField
                name="eventName"
                options={Object.keys(fields)}
                value={topic}
                change={(event) => set({ event, match: undefined })}
              />
            )}
            <Field
              type="number"
              label={t("cooldown")}
              value={r.cooldownSeconds ?? 60}
              min={10}
              max={86400}
              onChange={(e) => set({ cooldownSeconds: Number(e.target.value) })}
            />
            <div className="wf-trigger-row">
              <SelectField
                name="filterField"
                options={fields[topic] ?? ["text"]}
                value={match.field}
                change={(field) => set({ match: { ...match, field } })}
              />
              <SelectField
                name="filterMode"
                options={["contains", ["equals", t("eq")]]}
                value={match.mode}
                change={(mode) => set({ match: { ...match, mode } })}
              />
            </div>
            <Field
              label={t("filterValue")}
              value={match.value}
              maxLength={160}
              onChange={(e) => set({ match: { ...match, value: e.target.value } })}
            />
          </div>
        );
      })}
      <Button
        disabled={rules.length >= 8}
        onClick={() =>
          update([...rules, { type: "event", enabled: true, event: "core.run.failed", cooldownSeconds: 60 }])
        }
      >
        <Plus />
        {t("addTrigger")}
      </Button>
    </section>
  );
}
type Props = {
  draft: Draft;
  index: number;
  actions: Action[];
  recent?: Run;
  update: (v: Partial<Draft>) => void;
  patch: (v: Partial<Step>) => void;
  move: (offset: number) => void;
  schedules: ReactNode;
  invalid?: string;
  buffer: (v?: string) => void;
};
export function Inspector({
  draft,
  index,
  actions,
  recent,
  update,
  patch,
  move,
  schedules,
  invalid,
  buffer,
}: Props) {
  const t = useText(words),
    s = draft.steps[index];
  const { data: contract } = useRead<Contract>(
    s?.type === "action" && s.fqn
      ? "action?" + new URLSearchParams({ fqn: s.fqn, nodeId: s.nodeId ?? "local" })
      : "",
  );
  const [raw, setRaw] = useState<string>(),
    [operands, setText] = useState<Record<string, string>>({});
  const focused = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null),
    panel = useRef<HTMLDivElement>(null);
  const vars = variablePaths(draft.steps, index, draft.inputsSchema, recent);
  const advanced = (children: ReactNode) => (
    <details className="wf-advanced">
      <summary>{t("advanced")}</summary>
      <div>{children}</div>
    </details>
  );
  function apply(input: Json) {
    setRaw(undefined);
    buffer();
    patch({ input });
  }
  const source = (
    <label className="lm-field">
      {t(s ? "actionInput" : "inputsSchema")}
      <textarea
        className="lm-textarea"
        name={s ? "input" : "inputsSchema"}
        rows={6}
        aria-invalid={invalid !== undefined}
        value={raw ?? invalid ?? json(s ? s.input : draft.inputsSchema)}
        onChange={(e) => {
          const value = e.target.value;
          setRaw(value);
          try {
            const v = value.trim() ? JSON.parse(value) : s ? {} : blank.inputsSchema;
            if (!v || Array.isArray(v) || typeof v !== "object") throw Error();
            buffer();
            if (s) patch({ input: v });
            else update({ inputsSchema: v });
          } catch {
            buffer(value);
          }
        }}
      />
    </label>
  );
  if (!s)
    return (
      <div className="wf-inspector-fields">
        <Field
          label={t("name")}
          name="name"
          value={draft.name}
          onChange={(e) => update({ name: e.target.value })}
          maxLength={100}
        />
        <label className="lm-field">
          {t("description")}
          <textarea
            className="lm-textarea"
            value={draft.description}
            maxLength={1000}
            onChange={(e) => update({ description: e.target.value })}
          />
        </label>
        <Toggle checked={draft.enabled} label={t("enabled")} change={(enabled) => update({ enabled })} />
        {schedules}
        <Triggers rules={draft.triggers} update={(triggers) => update({ triggers })} />
        {advanced(source)}
      </div>
    );
  const target = actions.findIndex((a) => a.fqn === s.fqn && a.nodeId === (s.nodeId ?? "local"));
  function write(k: string, v: string) {
    if (k === "left" || k === "right") {
      setText({ ...operands, [k]: v });
      patch({ [k]: parseOperand(v) });
    } else patch({ [k]: v });
  }
  function variable(k: "left" | "right" | "body" | "title", label: string) {
    const attrs = {
      name: k,
      "data-variable-field": true,
      value: operands[k] ?? (k === "left" || k === "right" ? operandText(s[k]) : (s[k] ?? "")),
      onFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        focused.current = e.target;
      },
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => write(k, e.target.value),
    };
    return (
      <label className="lm-field">
        {t(label)}
        {k === "title" ? (
          <Input {...attrs} />
        ) : (
          <textarea className="lm-textarea" rows={k === "body" ? 4 : 2} {...attrs} />
        )}
      </label>
    );
  }
  function insert(path: string, pipe = false) {
    const el = focused.current?.isConnected
      ? focused.current
      : panel.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("[data-variable-field]");
    if (!el) return;
    let start = el.selectionStart ?? 0,
      end = el.selectionEnd ?? start,
      text = "{{" + path + "}}";
    if (pipe) {
      const token = [...el.value.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].filter((v) => v.index <= start).at(-1);
      if (!token) return;
      start = token.index;
      end = start + token[0].length;
      text = "{{" + token[1].trim() + " | " + path + "}}";
    }
    write(el.name, el.value.slice(0, start) + text + el.value.slice(end));
    el.focus();
    requestAnimationFrame(() => el.setSelectionRange(start + text.length, start + text.length));
  }
  const variables = !!vars.length && (
    <details className="wf-variables">
      <summary>{t("variables")}</summary>
      <div>
        {vars.map((v) => (
          <button
            type="button"
            className="wf-var"
            key={v.path}
            title={"{{" + v.path + "}}"}
            onClick={() => insert(v.path)}
          >
            {v.step
              ? nameOf(v.step, actions, t) + " · " + (v.path.split(".").slice(3).join(".") || "data")
              : v.path}
          </button>
        ))}
      </div>
      <p className="lm-help">{t("pipes")}</p>
      <div>
        {["pct", "gb", "len", "join", "default"].map((p) => (
          <button type="button" key={p} className="wf-var" onClick={() => insert(p, true)}>
            | {p}
          </button>
        ))}
      </div>
      <p className="lm-help">{t("templateSyntax")}</p>
    </details>
  );
  const example = contract?.examples?.[0]?.input;
  return (
    <>
      <div className="lm-actions wf-inspector-order">
        <Button disabled={!index} onClick={() => move(-1)}>
          <ArrowUp />
          {t("up")}
        </Button>
        <Button disabled={index === draft.steps.length - 1} onClick={() => move(1)}>
          <ArrowDown />
          {t("down")}
        </Button>
        <Button variant="destructive" onClick={() => move(0)}>
          <Trash2 />
          {t("delete")}
        </Button>
      </div>
      <div className="wf-inspector-fields" ref={panel}>
        <Field
          label={t("displayName")}
          name="label"
          value={s.label ?? ""}
          maxLength={80}
          onChange={(e) => patch({ label: e.target.value })}
        />
        {s.type === "action" ? (
          <>
            <SelectField
              name="target"
              value={target < 0 ? "" : String(target)}
              options={[
                ["", target < 0 && s.fqn ? s.fqn : t("pick")],
                ...actions.map((a, i): [string, string] => [
                  String(i),
                  [a.name, a.nodeName].filter(Boolean).join(" · "),
                ]),
              ]}
              change={(v) => {
                const a = v ? actions[Number(v)] : undefined;
                patch({ fqn: a?.fqn ?? "", nodeId: a?.nodeId ?? "local" });
              }}
            />
            {contract?.schema && (
              <>
                <p className="lm-help">{contract.description}</p>
                <SchemaFields schema={contract.schema} input={s.input ?? {}} t={t} change={apply} />
                {example && <Button onClick={() => apply(example)}>{t("applyExample")}</Button>}
              </>
            )}
            <details className="wf-advanced">
              <summary>{t("actionJson")}</summary>
              <div>{source}</div>
            </details>
          </>
        ) : s.type === "condition" ? (
          <>
            <SelectField
              name="op"
              value={s.op}
              options={["eq", "neq", "gt", "gte", "lt", "lte", "contains", "exists", "truthy", "falsy"]}
              change={(op) => patch({ op })}
            />
            {variable("left", "left")}
            {!unary.has(s.op ?? "") && variable("right", "right")}
            {variables}
            <SelectField
              name="onFalse"
              value={s.onFalse ?? "stop_ok"}
              options={[
                ["stop_ok", t("explainStop")],
                ["skip_next", t("explainSkip")],
              ]}
              change={(onFalse) => patch({ onFalse })}
            />
          </>
        ) : (
          <>
            {variable("title", "noticeTitle")}
            {variable("body", "noticeBody")}
            {variables}
            <SelectField
              name="level"
              options={["info", "warn", "error"]}
              value={s.level ?? "info"}
              change={(level) => patch({ level })}
            />
            <Field
              label={t("category")}
              value={s.category ?? "ops"}
              onChange={(e) => patch({ category: e.target.value })}
            />
          </>
        )}
        {advanced(
          <>
            <Field
              label={t("stepId")}
              value={s.id}
              maxLength={40}
              onChange={(e) => patch({ id: e.target.value })}
            />
            <SelectField
              name="onError"
              options={["stop", "continue"]}
              value={s.onError ?? "stop"}
              change={(onError) => patch({ onError })}
            />
            {s.type === "action" && (
              <Field
                type="number"
                min={1}
                max={3600}
                label={t("timeout")}
                value={s.timeoutSeconds ?? 90}
                onChange={(e) => patch({ timeoutSeconds: Number(e.target.value) })}
              />
            )}
          </>,
        )}
      </div>
    </>
  );
}
