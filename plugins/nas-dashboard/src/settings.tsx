import { useState } from "react";
import { ArrowUp, ArrowDown, Plus } from "lucide-react";
import { Button, Card, Skeleton } from "@loom/plugin-ui";
import {
  Choice,
  Failure,
  Field,
  Modal,
  Toggle,
  useRead,
  useActions,
  type Translate,
} from "../../../packages/plugin-ui/workbench";
import type { Service, Settings } from "./types";
type Config = { settings: Settings; notifyAvailable: boolean; proxyApps: { slug: string; name: string }[] };
export function Configure({ t, adding, close }: { t: Translate; adding: boolean; close: () => void }) {
  const q = useRead<Config>("/settings"),
    a = useActions(t),
    [draft, set] = useState<Settings>(),
    [edit, change] = useState<Service>();
  if (!q.data) return q.error ? <Failure error={q.error} retry={q.refetch} /> : <Skeleton className="h-20" />;
  const d = draft ?? q.data.settings,
    { alerts, volumes, services } = d;
  const update = (v: Partial<Settings>) => set({ ...d, ...v });
  function move(i: number, j: number) {
    const next = services.slice();
    [next[i], next[j]] = [next[j], next[i]];
    update({ services: next });
  }
  function add() {
    change({
      name: "",
      url: "",
      group: "",
      healthUrl: "",
      probeEnabled: true,
      alertOnDown: false,
      id: crypto.randomUUID?.() ?? "svc-" + Date.now().toString(36),
    });
  }
  const apps = new Map(q.data.proxyApps.map((p) => [p.slug, p.name]));
  if (edit?.proxySlug && !apps.has(edit.proxySlug)) apps.set(edit.proxySlug, edit.proxySlug);
  return (
    <>
      <form
        className="nas-config"
        onSubmit={(e) => {
          e.preventDefault();
          a.write("/settings", "PUT", d, t("设置已保存", "Settings saved"), () => set(undefined));
        }}
      >
        <Card className="nas-setting">
          <header className="lm-card-head">
            <h2>{t("节点与存储", "Node & storage")}</h2>
            <Button
              disabled={volumes.length >= 8}
              onClick={() => update({ volumes: [...volumes, { label: "", path: "" }] })}
            >
              <Plus />
              {t("添加存储卷", "Add volume")}
            </Button>
          </header>
          <div className="lm-grid-2">
            <Field
              label={t("节点名称", "Node name")}
              required
              maxLength={40}
              value={d.node}
              onChange={(e) => update({ node: e.target.value })}
            />
            <Field
              label={t("主机名（可选）", "Hostname (optional)")}
              maxLength={253}
              value={d.hostName}
              onChange={(e) => update({ hostName: e.target.value })}
            />
          </div>
          {volumes.map((v, i) => (
            <div className="nas-volume-row" key={i}>
              {(["label", "path"] as const).map((k) => (
                <Field
                  key={k}
                  label={k === "label" ? t("显示名称", "Label") : t("本机路径", "Local path")}
                  required={k === "path"}
                  maxLength={k === "path" ? 400 : 60}
                  value={v[k]}
                  onChange={(e) =>
                    update({ volumes: volumes.map((s, j) => (j === i ? { ...s, [k]: e.target.value } : s)) })
                  }
                />
              ))}
              <Button
                disabled={volumes.length === 1}
                onClick={() => update({ volumes: volumes.filter((_, j) => j !== i) })}
              >
                {t("移除", "Remove")}
              </Button>
            </div>
          ))}
        </Card>
        <Card className="nas-setting">
          <header className="lm-card-head">
            <h2>{t("快捷服务", "Services")}</h2>
            <Button disabled={services.length >= 50} onClick={add}>
              <Plus />
              {t("添加服务", "Add service")}
            </Button>
          </header>
          <Field
            label={t("探活间隔（秒）", "Check interval (seconds)")}
            type="number"
            min={30}
            max={300}
            required
            value={d.interval || ""}
            onChange={(e) => update({ interval: +e.target.value })}
          />
          <ul className="nas-service-editor">
            {services.map((s, i) => (
              <li key={s.id}>
                <div>
                  <strong>{s.name}</strong>
                  <small>
                    {s.group} · {s.probeEnabled ? t("探活已开", "Check on") : t("探活已关", "Check off")}
                  </small>
                </div>
                <div className="lm-actions">
                  <Button aria-label={t("上移", "Move up")} disabled={!i} onClick={() => move(i, i - 1)}>
                    <ArrowUp />
                  </Button>
                  <Button
                    aria-label={t("下移", "Move down")}
                    disabled={i === services.length - 1}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowDown />
                  </Button>
                  <Button onClick={() => change(s)}>{t("编辑", "Edit")}</Button>
                  <Button onClick={() => update({ services: services.filter((v) => v !== s) })}>
                    {t("移除", "Remove")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="nas-setting">
          <h2>{t("告警", "Alerts")}</h2>
          {!q.data.notifyAvailable && t("通知服务不可用", "Notifications unavailable")}
          {(["enabled", "services", "raid"] as const).map((k, i) => (
            <Toggle
              key={k}
              label={
                [
                  t("启用告警", "Enable alerts"),
                  t("服务离线", "Service down"),
                  t("阵列降级", "RAID degraded"),
                ][i]
              }
              checked={alerts[k]}
              change={(v) => update({ alerts: { ...alerts, [k]: v } })}
            />
          ))}
          <div className="lm-grid-2">
            {(["cpu", "memory", "disk", "temperature"] as const).map((k, i) => (
              <Field
                key={k}
                type="number"
                min={i === 3 ? 20 : 1}
                max={i === 3 ? 110 : 100}
                required
                label={
                  [
                    "CPU (%)",
                    t("内存 (%)", "Memory (%)"),
                    t("存储 (%)", "Storage (%)"),
                    t("CPU 温度 (°C)", "CPU temperature (°C)"),
                  ][i]
                }
                value={alerts[k] || ""}
                onChange={(e) => update({ alerts: { ...alerts, [k]: +e.target.value } })}
              />
            ))}
          </div>
        </Card>
        <div className="nas-settings-footer">
          <Button type="submit" busy={a.busy} variant="primary">
            {t("保存设置", "Save settings")}
          </Button>
        </div>
      </form>
      {(edit || adding) && services.length < 51 && (
        <Editor
          key={edit?.id}
          item={edit}
          t={t}
          apps={apps}
          close={() => {
            change(undefined);
            close();
          }}
          save={(s) =>
            update({
              services: services.some((v) => v.id === s.id)
                ? services.map((v) => (v.id === s.id ? s : v))
                : [...services, s],
            })
          }
        />
      )}
    </>
  );
}
function Editor({
  item,
  t,
  apps,
  close,
  save,
}: {
  item?: Service;
  t: Translate;
  apps: Map<string, string>;
  close: () => void;
  save: (s: Service) => void;
}) {
  const [s, set] = useState<Service>(
    () =>
      item ?? {
        id: crypto.randomUUID?.() ?? "svc-" + Date.now().toString(36),
        name: "",
        group: "",
        url: "",
        healthUrl: "",
        probeEnabled: true,
        alertOnDown: false,
      },
  );
  return (
    <Modal title={t("服务配置", "Service settings")} close={close}>
      <form
        className="nas-setting"
        onSubmit={(e) => {
          e.preventDefault();
          save(s);
          close();
        }}
      >
        {(["name", "group", "url", "healthUrl"] as const).map((k, i) => (
          <Field
            key={k}
            label={
              [
                t("服务名称", "Service name"),
                t("分组", "Group"),
                t("服务地址", "Service URL"),
                t("探活地址（可选）", "Health URL (optional)"),
              ][i]
            }
            value={s[k]}
            required={i === 0 || i === 2}
            type={i > 1 ? "url" : "text"}
            maxLength={[70, 40, 500, 500][i]}
            onChange={(e) => set({ ...s, [k]: e.target.value })}
          />
        ))}
        {!!apps.size && (
          <Choice
            label={t("关联反代应用", "Linked proxy app")}
            options={[["", t("不关联", "None")], ...apps]}
            value={s.proxySlug || ""}
            change={(proxySlug) => set({ ...s, proxySlug })}
          />
        )}
        <Toggle
          label={t("启用探活", "Enable checks")}
          checked={s.probeEnabled}
          change={(probeEnabled) => set({ ...s, probeEnabled })}
        />
        <Toggle
          label={t("离线告警", "Alert on failure")}
          checked={s.alertOnDown}
          change={(alertOnDown) => set({ ...s, alertOnDown })}
        />
        <Button type="submit" variant="primary">
          {t("应用到草稿", "Apply to draft")}
        </Button>
      </form>
    </Modal>
  );
}
