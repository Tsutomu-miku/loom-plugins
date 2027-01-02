import { useState, useRef } from "react";
import { FolderPlus, Trash2, Save, Cable, ShieldCheck, FolderLock } from "lucide-react";
import { Badge, Button, Card, mountPlugin, useSDK, Skeleton, type SDK } from "@loom/plugin-ui";
import {
  Workbench,
  Choice,
  Toggle,
  Field,
  useRead,
  useText,
  useActions,
  Failure,
  split,
  values,
} from "../../../packages/plugin-ui/workbench";
import { labels } from "./labels";

type Settings = {
  shellEnabled: boolean;
  commandMode: string;
  sshTarget: string;
  docker_bin: string;
  image: string;
  uid: number | null;
  gid: number | null;
  retentionDays: number;
  directories: { label: string; path: string }[];
  excluded: string[];
};
type Status = {
  state: string;
  hostname?: string;
  system?: string;
  directories?: { path: string; ready: boolean }[];
};

function Editor({ initial }: { initial: Settings }) {
  const t = useText(labels),
    sdk = useSDK(),
    ops = useActions(t);
  const { data: status } = useRead<Status>("status");
  const [tested, test] = useState<Status | null>(),
    [mode, setMode] = useState(initial.commandMode),
    [enabled, enable] = useState(initial.shellEnabled);
  const counter = useRef(initial.directories.length);
  const [dirs, setDirs] = useState(() => initial.directories.map((d, id) => ({ ...d, id })));
  const [advanced, expand] = useState(mode === "ssh" && !initial.sshTarget);
  const [failure, error] = useState("");
  const info = tested === undefined ? status : tested;
  const state = info?.state ?? (enabled ? "idle" : "disabled");
  function submit(form: HTMLFormElement, save: boolean) {
    const raw = values(form);
    const body: Settings = {
      shellEnabled: enabled,
      commandMode: mode,
      sshTarget: raw.sshTarget ?? initial.sshTarget,
      docker_bin: raw.docker_bin ?? initial.docker_bin,
      image: raw.image ?? initial.image,
      retentionDays: Number(raw.retentionDays),
      uid: Number(raw.uid) || null,
      gid: Number(raw.gid) || null,
      directories: dirs.map(({ label, path }) => ({ label, path })),
      excluded: split(raw.excluded, /\r?\n/),
    };
    const send = () =>
      ops.run(async () => {
        error("");
        try {
          if (save) {
            await sdk.apiFetch("settings", { method: "PUT", body });
            test(undefined);
            await ops.client.invalidateQueries({ queryKey: ["status"] });
          } else test(await sdk.apiFetch<Status>("test", { method: "POST", body }));
        } catch (e) {
          if (!save) test({ state: "error" });
          error(t(e instanceof Error && Object.hasOwn(labels, e.message) ? e.message : "failure"));
          return;
        }
        if (save) sdk.toast(t("saved"), { tone: "success" });
      });
    if (save)
      ops.ask(
        t("save"),
        [
          t("enabled"),
          enabled ? t("已启用", "Enabled") : t("disabled"),
          t(mode),
          t("folders") + " " + dirs.length,
          t("write"),
        ].join(" · "),
        send,
        false,
      );
    else void send();
  }
  return (
    <form
      onInput={() => test(null)}
      onInvalidCapture={() => expand(true)}
      onSubmit={(e) => {
        e.preventDefault();
        submit(e.currentTarget, true);
      }}
    >
      <Card className="ho-intro">
        <div className="ho-heading">
          <Toggle
            label={t("enabled")}
            checked={enabled}
            change={(v) => {
              enable(v);
              test(null);
            }}
          />
          <Badge tone={state === "ready" ? "ok" : state === "error" ? "danger" : "neutral"}>{t(state)}</Badge>
        </div>
        {info?.hostname && (
          <p className="ho-status">{[info.hostname, info.system].filter(Boolean).join(" · ")}</p>
        )}
        <div>
          <Button
            disabled={ops.busy}
            onClick={(e) => {
              const form = e.currentTarget.form!;
              if (form.reportValidity()) submit(form, false);
            }}
          >
            <Cable />
            {t("test")}
          </Button>
        </div>
      </Card>
      <Card>
        <div className="ho-heading">
          <h2>{t("folders")}</h2>
          <Button
            disabled={ops.busy}
            onClick={() => {
              setDirs([...dirs, { label: "", path: "", id: counter.current++ }]);
              test(null);
            }}
          >
            <FolderPlus />
            {t("add")}
          </Button>
        </div>
        {!dirs.length && <p className="lm-help">{t("none")}</p>}
        {dirs.map((row) => {
          const checked = info?.directories?.find((d) => d.path === row.path);
          return (
            <div className="ho-dir" key={row.id}>
              {(["label", "path"] as const).map((k) => (
                <Field
                  key={k}
                  name={k}
                  required={k === "path"}
                  maxLength={k === "label" ? 80 : undefined}
                  autoFocus={k === "path" && !row.path}
                  label={t(k)}
                  value={row[k]}
                  onChange={(e) => setDirs(dirs.map((d) => (d === row ? { ...d, [k]: e.target.value } : d)))}
                />
              ))}
              <Button
                disabled={ops.busy}
                onClick={() => {
                  setDirs(dirs.filter((d) => d !== row));
                  test(null);
                }}
              >
                <Trash2 />
                {t("remove")}
              </Button>
              {checked && (
                <div className="ho-dir-status">
                  <Badge tone={checked.ready ? "ok" : "danger"}>
                    {t(checked.ready ? "readable" : "unreadable")}
                  </Badge>
                </div>
              )}
            </div>
          );
        })}
      </Card>
      <Card className="ho-actions">
        {["read", "write"].map((k, i) => (
          <div key={k}>
            <strong className="lm-actions">
              {i ? <FolderLock /> : <ShieldCheck />}
              {t(k + "Title")}
            </strong>
            <p>{t(k)}</p>
          </div>
        ))}
      </Card>
      <details className="lm-card ho-advanced" open={advanced} onToggle={(e) => expand(e.currentTarget.open)}>
        <summary>{t("advanced")}</summary>
        <div className="ho-fields">
          <div className="lm-field">
            {t("commandMode")}
            <Choice
              label={t("commandMode")}
              value={mode}
              change={(v) => {
                setMode(v);
                test(null);
              }}
              options={["auto", "local", "ssh", "bwrap"].map((v) => [v, t(v)])}
            />
          </div>
          <div hidden={mode !== "ssh"}>
            <Field
              name="sshTarget"
              label={t("sshTarget")}
              required={enabled && mode === "ssh"}
              defaultValue={initial.sshTarget}
              placeholder="user@host"
            />
          </div>
          {(["docker_bin", "image"] as const).map((k) => (
            <div key={k} hidden={mode === "bwrap"}>
              <Field
                name={k}
                label={t(k)}
                defaultValue={initial[k]}
                required={k === "image" && mode !== "bwrap"}
              />
            </div>
          ))}
          {(["retentionDays", "uid", "gid"] as const).map((k) => (
            <Field
              key={k}
              type="number"
              name={k}
              label={t(k)}
              min={1}
              max={k === "retentionDays" ? 365 : 4294967294}
              required={k === "retentionDays"}
              defaultValue={initial[k] ?? ""}
              placeholder={t("automatic")}
            />
          ))}
        </div>
        <label className="lm-field ho-excluded">
          {t("excluded")}
          <textarea
            className="lm-textarea"
            name="excluded"
            rows={2}
            defaultValue={initial.excluded.join("\n")}
          />
          <small>{t("excludeHint")}</small>
        </label>
      </details>
      {failure && (
        <p role="alert" className="lm-banner is-error">
          {failure}
        </p>
      )}
      <div className="lm-actions ho-save">
        <Button variant="primary" type="submit" busy={ops.busy}>
          <Save />
          {t("save")}
        </Button>
      </div>
      {ops.confirmation}
    </form>
  );
}
function Page() {
  const sdk = useSDK(),
    t = useText(labels),
    query = useRead<Settings>("settings");
  return (
    <section className="lm-page ho-page">
      {!sdk.embedded && <h1 className="lm-title">{t("title")}</h1>}
      <Failure error={query.error} retry={query.refetch} />
      {query.isLoading && <Skeleton className="h-32" />}
      {query.data && <Editor initial={query.data} />}
    </section>
  );
}
export function mountLegacy(_node: HTMLElement, sdk: SDK) {
  sdk.navigate("/p/host-ops");
}
export function mount(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "host-ops",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
