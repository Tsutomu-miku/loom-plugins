import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, Card, Badge, useSDK } from "@loom/plugin-ui";
import {
  Choice,
  Toggle,
  Field,
  Modal,
  useText,
  useActions,
  values,
} from "../../../packages/plugin-ui/workbench";
import { kinds, words, display, message, writeModeLabel, type Connection, type Endpoint } from "./model";

function Auth({ record, driver }: { record?: Connection; driver: string }) {
  const t = useText(),
    c = record?.config,
    movie = driver === "moviepilot",
    custom = driver === "custom-http";
  const [auth, select] = useState(c?.authentication ?? (movie ? "token" : "none")),
    [clear, setClear] = useState(false);
  const secret = (key: string, label: string) => (
    <Field
      key={key}
      type="password"
      name={"secret-" + key}
      label={label}
      autoComplete="new-password"
      maxLength={4096}
      disabled={clear}
      placeholder={
        record?.stored.includes(key) && !clear ? t("已保存，留空保留", "Stored · leave blank to keep") : ""
      }
    />
  );
  return (
    <>
      {(movie || custom) && (
        <div className="lm-field">
          {t("认证方式", "Authentication")}
          <Choice
            name="authentication"
            label={t("认证方式", "Authentication")}
            value={auth}
            change={select}
            options={
              movie
                ? [
                    ["token", "API Token"],
                    ["login", t("用户名密码登录（JWT）", "Username and password (JWT)")],
                  ]
                : [
                    ["none", t("无需认证", "None")],
                    ["bearer", "Bearer"],
                    ["header", t("自定义请求头", "Custom header")],
                    ["basic", "Basic"],
                  ]
            }
          />
        </div>
      )}
      <div key={auth} className="contents">
        {(driver === "qbittorrent" || auth === "login" || auth === "basic") && (
          <>
            <Field
              label={t("用户名", "Username")}
              name="username"
              defaultValue={c?.username}
              maxLength={120}
              autoComplete="off"
            />
            {secret("password", t("密码", "Password"))}
          </>
        )}
        {driver === "qbittorrent" && (
          <p className="con-wide lm-help">
            {t("局域网免密时用户名可留空。", "Leave username empty for passwordless LAN access.")}
          </p>
        )}
        {driver === "jellyfin" && secret("apiKey", "API Key")}
        {driver === "mihomo" && (
          <>
            <Field
              label={t("默认代理组（可选）", "Default proxy group (optional)")}
              name="defaultGroup"
              defaultValue={c?.defaultGroup}
              maxLength={150}
            />
            {secret("secret", t("控制器 Secret（可选）", "Controller secret (optional)"))}
            {record?.stored.includes("secret") && (
              <>
                <Toggle
                  label={t("清除已保存的 Secret", "Clear saved secret")}
                  checked={clear}
                  change={setClear}
                />
                {clear && <input type="hidden" name="clear" value="secret" />}
              </>
            )}
          </>
        )}
        {movie && auth === "token" && secret("apiToken", "API Token")}
        {movie && (
          <p className="lm-help con-wide">
            {t(
              "TMDB 搜索与管理需 MoviePilot 管理员 JWT，重新整理还需受控完整写。",
              "Use an admin JWT for TMDB search and management. Transfer retries require Managed writes.",
            )}
          </p>
        )}
        {auth === "header" && (
          <Field
            label={t("请求头名称", "Header name")}
            name="headerName"
            required
            maxLength={80}
            defaultValue={c?.headerName}
            placeholder="X-API-Key"
          />
        )}
        {["header", "bearer"].includes(auth) && secret("token", t("令牌", "Token"))}
      </div>
      {custom && (
        <Field
          label={t("健康检查路径（可选）", "Health path (optional)")}
          name="healthPath"
          defaultValue={c?.healthPath}
          maxLength={500}
          placeholder="/health"
        />
      )}
    </>
  );
}
export function Editor({ record, close, focus }: { record?: Connection; close: () => void; focus: boolean }) {
  const sdk = useSDK(),
    t = useText(words),
    ops = useActions(t);
  const [driver, pick] = useState(record?.driver ?? "mihomo"),
    [mode, setMode] = useState(
      record?.writeMode ?? (record?.allowWrites === false ? "read_only" : "safe_writes"),
    );
  const [flags, set] = useState({
    enabled: record?.enabled ?? true,
    showInDashboard: record?.showInDashboard ?? true,
    alertOnOffline: !!record?.alertOnOffline,
    useProxy: !!record?.useProxy,
  });
  const [rows, update] = useState(() => (record?.config.endpoints ?? []).map((d, key) => ({ ...d, key }))),
    counter = useRef(rows.length);
  const [error, fail] = useState("");
  const labels = {
    enabled: t("启用", "Enabled"),
    showInDashboard: t("显示到主机监控", "Show on host monitor"),
    alertOnOffline: t("离线通知", "Offline alerts"),
    useProxy: t("经环境代理访问", "Use environment proxy"),
  };
  function save(form: HTMLFormElement) {
    const { name, baseUrl, webUrl, clear, ...fields } = values(form);
    const config: Record<string, unknown> = {
        endpoints: rows.map(({ id, name, method, path, risk, description }) => ({
          id,
          name,
          method,
          path,
          risk,
          description,
        })),
      },
      secrets: Record<string, string> = {};
    for (const [k, v] of Object.entries(fields)) {
      if (k.startsWith("secret-")) secrets[k.slice(7)] = v;
      else config[k] = v;
    }
    void ops.run(async () => {
      try {
        await sdk.apiFetch("connections" + (record ? "/" + record.id : ""), {
          method: record ? "PUT" : "POST",
          body: {
            driver,
            name,
            baseUrl,
            webUrl,
            writeMode: mode,
            ...flags,
            config,
            secrets,
            clearSecrets: clear ? [clear] : [],
          },
        });
      } catch (e) {
        fail(message(t, e));
        return;
      }
      close();
      await ops.client.invalidateQueries();
      sdk.toast(t("连接器已保存", "Connector saved"));
    });
  }
  const cancel = () => !ops.busy && close();
  return (
    <Modal
      title={record ? t("编辑连接器", "Edit connector") : t("添加连接器", "Add connector")}
      close={cancel}
    >
      <form
        className="con-dialog grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save(e.currentTarget);
        }}
      >
        <div className="lm-grid-2 con-fields">
          <Field
            label={t("显示名称", "Display name")}
            name="name"
            required
            maxLength={80}
            defaultValue={record?.name}
          />
          <div className="lm-field">
            {t("驱动", "Driver")}
            <Choice
              label={t("驱动", "Driver")}
              value={driver}
              change={(v) => {
                pick(v);
                update([]);
              }}
              options={kinds.map((k) => [k, display(t, k)])}
            />
          </div>
          <Field
            label={t("API 地址", "API URL")}
            name="baseUrl"
            type="url"
            required
            maxLength={2048}
            defaultValue={record?.baseUrl}
          />
          <Field
            label={t("原版界面地址（选填）", "Original web UI (optional)")}
            name="webUrl"
            type="url"
            maxLength={2048}
            defaultValue={record?.webUrl}
          />
          <Auth key={driver} driver={driver} record={driver === record?.driver ? record : undefined} />
          <div className="lm-field">
            {t("写入权限", "Write permissions")}
            <Choice
              label={t("写入权限", "Write permissions")}
              value={mode}
              change={setMode}
              options={["read_only", "safe_writes", "managed_writes"].map((k) => [k, writeModeLabel(t, k)])}
            />
          </div>
          <p className="lm-help con-wide">
            {t(
              "白名单写允许内置及声明的写操作。受控完整写还允许 Agent 直接发起合规的 POST / PUT 请求。",
              "Safe writes allow built-in and declared writes. Managed writes also let agents send permitted POST and PUT requests.",
            )}
          </p>
        </div>
        <div className="con-flags">
          {(Object.keys(labels) as (keyof typeof flags)[]).map((k) => (
            <Toggle key={k} label={labels[k]} checked={flags[k]} change={(v) => set({ ...flags, [k]: v })} />
          ))}
        </div>
        <section className="con-endpoints">
          <header className="lm-card-head">
            <h3>{t("声明式端点", "Declared endpoints")}</h3>
            <Button
              autoFocus={focus}
              disabled={rows.length >= 20}
              onClick={() =>
                update([
                  ...rows,
                  { key: counter.current++, id: "", method: "GET", path: "", risk: "read", name: "" },
                ])
              }
            >
              <Plus />
              {t("添加端点", "Add endpoint")}
            </Button>
          </header>
          {rows.map((row) => {
            const patch = (v: Partial<Endpoint>) => update(rows.map((r) => (r === row ? { ...r, ...v } : r)));
            return (
              <Card key={row.key} className="con-endpoint">
                <header className="con-endpoint-head">
                  <Badge tone={row.risk === "read" ? "ok" : "warn"}>{row.risk}</Badge>
                  <Button onClick={() => update(rows.filter((r) => r !== row))}>
                    <Trash2 />
                    {t("移除端点", "Remove endpoint")}
                  </Button>
                </header>
                <div className="lm-grid-2">
                  <Field
                    label={t("端点 ID", "Endpoint ID")}
                    value={row.id}
                    onChange={(e) => patch({ id: e.target.value })}
                    autoFocus={!row.id}
                    required
                    maxLength={40}
                    pattern="[a-z][a-z0-9_\-]*"
                  />
                  <Field
                    label={t("名称", "Name")}
                    value={row.name}
                    onChange={(e) => patch({ name: e.target.value })}
                    required
                    maxLength={80}
                  />
                  <div className="lm-field">
                    {t("HTTP 方法", "HTTP method")}
                    <Choice
                      label={t("HTTP 方法", "HTTP method")}
                      value={row.method}
                      change={(method) => patch({ method, risk: method === "GET" ? "read" : "write" })}
                      options={["GET", "POST", "PUT"].map((k) => [k, k])}
                    />
                  </div>
                  <Field
                    label={t("请求路径", "Request path")}
                    value={row.path}
                    onChange={(e) => patch({ path: e.target.value })}
                    required
                    maxLength={500}
                  />
                </div>
                <Field
                  label={t("说明（可选）", "Description (optional)")}
                  value={row.description ?? ""}
                  onChange={(e) => patch({ description: e.target.value })}
                  maxLength={320}
                />
              </Card>
            );
          })}
        </section>
        {error && (
          <p className="lm-banner is-error" role="alert">
            {error}
          </p>
        )}
        <footer className="lm-actions justify-end">
          <Button onClick={cancel}>{t("取消", "Cancel")}</Button>
          <Button type="submit" variant="primary" busy={ops.busy}>
            {t("保存连接器", "Save connector")}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
