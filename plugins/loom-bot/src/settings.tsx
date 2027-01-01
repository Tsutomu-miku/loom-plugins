import { useState } from "react";
import { Badge, Button, Card, Skeleton, useSDK } from "@loom/plugin-ui";
import {
  Choice,
  Failure,
  Toggle,
  useRead,
  useActions,
  useText,
  split,
  values,
  type Translate,
} from "../../../packages/plugin-ui/workbench";
import { words } from "./labels";
export type Engine = { name: string; id: string; defaultModel?: string; pluginId: string };
type Action = { fqn: string; risk: string; confirmAlways: boolean; name: string; description: string };
type Diagnostic = { at: number; code: string };
type Channel = {
  name: string;
  id: string;
  pluginId: string;
  status: string;
  receiveEnabled: boolean;
  diagnostics?: Record<string, Diagnostic> & { rejected: number };
};
type Config = {
  settings: {
    soul: string;
    autoApproveActions: string[];
    engine: string;
    model: string;
    enabledChannels: string[];
    allowDefault: string[];
    allowedSenders: string[];
    autoRemember: boolean;
    mcpAllowWrite: boolean;
  };
  defaultSoul: Record<string, string>;
  channels: Channel[];
  engines: Engine[];
  catalogError: string;
  capabilities: { name: string; count: number; actions?: Action[] }[];
};
const toggle = (ids: string[], id: string, on: boolean) =>
  on ? [...new Set([...ids, id])] : ids.filter((v) => v !== id);
export function useModels(engine: string) {
  const sdk = useSDK(),
    t = useText(words),
    a = useActions(t);
  const path = engine ? "engines/" + encodeURIComponent(engine) + "/models" : "";
  const q = useRead<{ models: Engine[] }>(path);
  const refresh = () =>
    a.run(async () => {
      if (path) a.client.setQueryData([path], await sdk.apiFetch(path + "?refresh=true"));
    });
  return { models: q.data?.models || [], refresh, error: q.error };
}
export function options(items: Engine[], value: string, first?: string): [string, string][] {
  const map = new Map<string, string>();
  if (first) map.set("", first);
  for (const item of items) map.set(item.id, item.name || item.id);
  if (value && !map.has(value)) map.set(value, value);
  return [...map];
}
function Permissions({ data, t }: { data: Config; t: Translate }) {
  const a = useActions(t),
    [selected, set] = useState(data.settings.autoApproveActions || []);
  const byId = new Map<string, Action>();
  for (const tool of data.capabilities)
    for (const action of tool.actions || []) {
      const prior = byId.get(action.fqn);
      if (!prior || (action.risk === "confirm" && !prior.confirmAlways)) byId.set(action.fqn, action);
    }
  const actions = [...byId.values()],
    approvals = actions.filter((i) => i.risk === "confirm"),
    eligible = approvals.filter((i) => !i.confirmAlways).map((i) => i.fqn),
    trusted = eligible.filter((id) => selected.includes(id));
  function describe(i: Action) {
    return (
      <div className="loom-bot-action">
        <strong>{i.name}</strong>
        <code>{i.fqn}</code>
        <small className="lm-help">{i.description}</small>
      </div>
    );
  }
  return (
    <Card className="loom-bot-permissions">
      <h2>{t("actionPermissions")}</h2>
      {data.catalogError ? (
        <p role="alert">{t(data.catalogError)}</p>
      ) : (
        <>
          <header className="loom-bot-permissions-head">
            <p>
              {t("trustedCount")
                .replace("{count}", String(trusted.length))
                .replace("{total}", String(eligible.length))}
            </p>
            {!!eligible.length && (
              <div className="lm-actions">
                <Button onClick={() => set(eligible)}>{t("selectAll")}</Button>
                <Button onClick={() => set([])}>{t("clearAll")}</Button>
                <Button
                  busy={a.busy}
                  onClick={() => a.write("settings", "PUT", { autoApproveActions: trusted }, t("saved"))}
                >
                  {t("savePermissions")}
                </Button>
              </div>
            )}
          </header>
          <div className="loom-bot-permission-list">
            {approvals.map((i) => (
              <div key={i.fqn} className="lm-row loom-bot-permission-row">
                {describe(i)}
                <Toggle
                  disabled={i.confirmAlways}
                  label={t(i.confirmAlways ? "policyLocked" : "trustAction")}
                  checked={trusted.includes(i.fqn)}
                  change={(b) => set(toggle(selected, i.fqn, b))}
                />
              </div>
            ))}
            {!approvals.length && t("noConfirmActions")}
          </div>
          {["read", "write"].map((k) => {
            const list = actions.filter((i) => i.risk === k);
            return (
              <details key={k}>
                <summary>
                  {t(k + "s")} · {list.length}
                </summary>
                {list.map((i) => (
                  <div key={i.fqn} className="lm-row">
                    {describe(i)}
                  </div>
                ))}
              </details>
            );
          })}
        </>
      )}
    </Card>
  );
}
function Security({ data, t }: { data: Config; t: Translate }) {
  const sdk = useSDK(),
    a = useActions(t),
    [d, set] = useState(data.settings),
    [apply, reset] = useState(true),
    [updated, count] = useState<number>();
  const { models, error, refresh } = useModels(d.engine);
  return (
    <form
      className="loom-bot-settings lm-grid-2"
      onSubmit={(e) => {
        e.preventDefault();
        const f = values(e.currentTarget);
        a.run(async () => {
          const { updatedSessions } = await sdk.apiFetch<{ updatedSessions: number }>("settings", {
            method: "PUT",
            body: {
              engine: d.engine || undefined,
              model: d.model || "",
              locale: sdk.locale,
              enabledChannels: d.enabledChannels,
              allowDefault: d.allowDefault,
              allowedSenders: split(f.allow, /[\s,，]+/),
              autoRemember: d.autoRemember,
              mcpAllowWrite: d.mcpAllowWrite,
              applyToExisting: apply ? "channels" : "none",
            },
          });
          count(updatedSessions);
          await a.client.invalidateQueries();
        }, t("saved"));
      }}
    >
      <Card>
        <h2>{t("channels")}</h2>
        {data.channels.map((c) => (
          <div key={c.id} className="lm-row">
            <div className="lm-row-main">
              <Toggle
                label={c.name}
                checked={d.enabledChannels.includes(c.id)}
                change={(v) =>
                  set({
                    ...d,
                    enabledChannels: toggle(d.enabledChannels, c.id, v),
                    allowDefault: v ? toggle(d.allowDefault, c.id, true) : d.allowDefault,
                  })
                }
              />
              <Badge>{c.status}</Badge>
              <p>{t(c.receiveEnabled ? "receiveActive" : "receiveOff")}</p>
              {!c.receiveEnabled && (
                <a href={/^[-a-z0-9]+$/.test(c.pluginId) ? "/p/" + c.pluginId : "/p/channels"}>
                  {t("openChannels")}
                </a>
              )}
              <dl className="loom-bot-diagnostics">
                {[
                  "received",
                  "queued",
                  "started",
                  "denied",
                  "reply",
                  "engineError",
                  "sendError",
                  "memoryError",
                ].map((k) => {
                  const entry = c.diagnostics?.[k];
                  return (
                    entry && (
                      <div key={k}>
                        <dt>
                          {t(k)} {k === "denied" && c.diagnostics?.rejected}
                        </dt>
                        <dd>
                          {new Date(entry.at).toLocaleString(sdk.locale)} {entry.code && t(entry.code)}
                        </dd>
                      </div>
                    )
                  );
                })}
              </dl>
            </div>
            <Toggle
              label={t("defaultContact")}
              checked={d.allowDefault.includes(c.id)}
              change={(v) => set({ ...d, allowDefault: toggle(d.allowDefault, c.id, v) })}
            />
          </div>
        ))}
        {!data.channels.length && t("none")}
        <label className="lm-field">
          {t("allow")}
          <textarea
            className="lm-textarea"
            rows={3}
            name="allow"
            defaultValue={d.allowedSenders.join("\n")}
          />
        </label>
      </Card>
      <Card className="loom-bot-settings">
        <h2>{t("engine")}</h2>
        <p>{t("defaultsHelp")}</p>
        <Choice
          label={t("engine")}
          value={d.engine || ""}
          change={(engine) => set({ ...d, engine, model: "" })}
          options={options(data.engines, d.engine)}
        />
        <Choice
          label={t("model")}
          value={d.model || ""}
          change={(model) => set({ ...d, model })}
          options={options(models, d.model, t("defaultModel"))}
        />
        <Failure error={error} />
        <Button onClick={refresh}>{t("refresh")}</Button>
        <Toggle
          label={t("write")}
          checked={d.mcpAllowWrite}
          change={(mcpAllowWrite) => set({ ...d, mcpAllowWrite })}
        />
        <p>{t("rule")}</p>
        <Toggle
          label={t("remember")}
          checked={d.autoRemember}
          change={(autoRemember) => set({ ...d, autoRemember })}
        />
      </Card>
      <Card>
        <h2>{t("dependencies")}</h2>
        {data.capabilities.map((c, i) => (
          <Badge key={i}>
            {c.name} · {c.count} {t("actions")}
          </Badge>
        ))}
      </Card>
      <Permissions data={data} t={t} />
      <div className="loom-bot-save">
        <Toggle label={t("applyChannels")} checked={apply} change={reset} />
        <Button busy={a.busy} variant="primary" type="submit">
          {t("save")}
        </Button>
        {updated != null && (
          <p role="status">
            {d.engine} · {d.model || t("engineDefault")} · {t("updatedSessions")}
            {updated}
          </p>
        )}
      </div>
    </form>
  );
}
export function Settings({ view, t }: { view: string; t: Translate }) {
  const sdk = useSDK(),
    q = useRead<Config>("settings"),
    a = useActions(t),
    [soul, set] = useState<string>();
  if (!q.data) return q.error ? <Failure error={q.error} retry={q.refetch} /> : <Skeleton className="h-20" />;
  const data = q.data,
    defaultSoul = data.defaultSoul[sdk.locale],
    value = soul ?? (data.settings.soul || defaultSoul);
  return (
    <div className="loom-bot-panel">
      {view === "persona" ? (
        <>
          <Card>
            <h2>{t("soul")}</h2>
            <textarea
              className="lm-textarea loom-bot-wide"
              aria-label={t("soul")}
              maxLength={6000}
              rows={7}
              value={value}
              onChange={(e) => set(e.target.value)}
            />
            <div className="lm-actions">
              <Button
                busy={a.busy}
                variant="primary"
                onClick={() =>
                  a.write(
                    "settings",
                    "PUT",
                    { soul: value === defaultSoul ? "" : value, locale: sdk.locale },
                    t("saved"),
                  )
                }
              >
                {t("save")}
              </Button>
              <Button onClick={() => set(defaultSoul)}>{t("reset")}</Button>
            </div>
          </Card>
          <Card>
            <h2>{t("commands")}</h2>
            {[
              "/save",
              "/remember",
              "/memory",
              "/new",
              "/engine <id|default>",
              "/model <id|default>",
              "/tools",
              "/help",
            ].map((cmd) => (
              <Badge key={cmd}>{cmd}</Badge>
            ))}
          </Card>
        </>
      ) : (
        <Security data={data} t={t} />
      )}
    </div>
  );
}
