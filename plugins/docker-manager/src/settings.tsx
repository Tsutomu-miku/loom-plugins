import { useState } from "react";
import { Button, useSDK } from "@loom/plugin-ui";
import {
  Choice,
  Field,
  Toggle,
  split,
  useActions,
  useText,
  values,
} from "../../../packages/plugin-ui/workbench";
import { strings } from "./labels";
export type Settings = {
  useProxy: boolean;
  proxyUrl: string;
  pullTimeoutSec: number;
  capabilities?: { management: boolean; defaultProxyUrl: string; proxyReachable: boolean };
};
export type Connection = {
  activeMode: string;
  connectionMode: string;
  socket_path: string;
  docker_bin: string;
  compose_roots: string[];
  agent_url: string;
};
export function SettingsForm({
  prefs: p,
  connection: c,
  reset,
}: {
  prefs?: Settings;
  connection?: Connection;
  reset: () => void;
}) {
  const t = useText(strings),
    a = useActions(t),
    sdk = useSDK(),
    [proxy, toggle] = useState(!!p?.useProxy),
    [mode, change] = useState(c?.connectionMode || "auto");
  return (
    <form
      className="dm-form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = values(e.currentTarget);
        a.run(async () => {
          await sdk.apiFetch(c ? "/connection" : "/settings", {
            method: "PUT",
            body: c
              ? {
                  connectionMode: mode,
                  socket_path: f.socket_path.trim(),
                  docker_bin: f.docker_bin.trim(),
                  compose_roots: split(f.compose_roots, /\r?\n/),
                  agent_url: f.agent_url.trim(),
                  ...(f.agent_token || !f.agent_url ? { agent_token: f.agent_token } : {}),
                }
              : { useProxy: proxy, proxyUrl: f.proxyUrl.trim(), pullTimeoutSec: Number(f.timeout) },
          });
          reset();
          await a.client.invalidateQueries();
        });
      }}
    >
      {c && (
        <>
          <Choice
            label={t("connectionMode")}
            value={mode}
            change={change}
            options={["auto", "local", "agent"].map((s) => [s, t(s + "Connection")])}
          />
          <Field label={t("dockerSocket")} name="socket_path" defaultValue={c.socket_path} />
          <Field label={t("dockerBinary")} name="docker_bin" defaultValue={c.docker_bin} />
          <label className="lm-field">
            {t("composeRoots")}
            <textarea
              className="lm-textarea"
              name="compose_roots"
              defaultValue={c.compose_roots.join("\n")}
            />
          </label>
          <Field label={t("agentUrl")} name="agent_url" type="url" defaultValue={c.agent_url} />
          <Field label={t("agentToken")} name="agent_token" type="password" autoComplete="new-password" />
        </>
      )}
      {p && (
        <>
          <Toggle label={t("proxy")} checked={proxy} change={toggle} />
          <Field
            name="proxyUrl"
            type="url"
            label={t("proxyUrl")}
            defaultValue={p.proxyUrl}
            placeholder={p.capabilities?.defaultProxyUrl || t("defaultProxy")}
          />
          <Field
            label={t("timeout")}
            name="timeout"
            type="number"
            min={1}
            max={1800}
            required
            defaultValue={p.pullTimeoutSec}
          />
          <div className="lm-actions">
            {[true, false].map((b) => (
              <Button
                key={String(b)}
                disabled={a.busy}
                onClick={() =>
                  a.ask(t(b ? "protectAll" : "unprotectAll"), t("selfLock"), () =>
                    a.write("/protection", "PUT", { protected: b }),
                  )
                }
              >
                {t(b ? "protectAll" : "unprotectAll")}
              </Button>
            ))}
          </div>
        </>
      )}
      <Button type="submit" variant="primary" busy={a.busy}>
        {t("save")}
      </Button>
      {a.confirmation}
    </form>
  );
}
