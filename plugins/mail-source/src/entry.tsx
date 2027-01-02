import { Switch } from "@loom/plugin-ui";
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Mail, Plus, Search, RefreshCw } from "lucide-react";
import {
  Button,
  Card,
  EmptyState,
  Badge,
  Skeleton,
  mountPlugin,
  type SDK,
  useSDK,
  useToast,
} from "@loom/plugin-ui";
import {
  Workbench,
  useActions,
  useText,
  Failure,
  Choice,
  Field,
  Modal,
  Navigation,
  values,
  useRead,
} from "../../../packages/plugin-ui/workbench";
const words = {
  title: ["邮箱上下文", "Mail context"],
  messages: ["同步邮件", "Synced mail"],
  accounts: ["邮箱配置", "Accounts"],
  add: ["添加邮箱", "Add account"],
  edit: ["编辑", "Edit"],
  close: ["取消", "Cancel"],
  save: ["保存", "Save"],
  test: ["测试连接", "Test connection"],
  testOk: ["TLS 连接与只读文件夹验证通过。", "TLS connection and read-only mailbox verified."],
  sync: ["立即同步", "Sync now"],
  syncBusy: ["正在同步…", "Syncing…"],
  mail_synced: ["同步完成", "Sync complete"],
  enabled: ["已启用", "Enabled"],
  disabled: ["已停用", "Disabled"],
  enable: ["启用", "Enable"],
  disable: ["停用", "Disable"],
  clear: ["清空归档", "Clear archive"],
  clearQuestion: [
    "清空这个邮箱在 Loom 中的摘要与归档？",
    "Clear the cached messages and archive for this account?",
  ],
  cleared: ["已清空该邮箱的 Loom 归档。", "The account's Loom archive was cleared."],
  clearLocal: [
    "已清空本地摘要。长期记忆服务不可用。",
    "Local summaries cleared. The memory service is unavailable.",
  ],
  noAccounts: ["添加邮箱后即可同步只读摘要。", "Add an account to sync mail summaries."],
  noMessages: ["暂无符合条件的邮件。", "No matching messages."],
  moreMessages: ["加载更多邮件", "Load more messages"],
  waiting: ["尚未同步", "Never synced"],
  search: ["搜索", "Search"],
  keywords: ["主题或正文", "Subject or body"],
  sender: ["发件人", "Sender"],
  all: ["全部邮箱", "All accounts"],
  any: ["全部分类", "All categories"],
  billing: ["账单", "Billing"],
  ops: ["告警与安全", "Operations"],
  delivery: ["订单与物流", "Delivery"],
  mail: ["普通", "General"],
  label: ["邮箱名称", "Account name"],
  host: ["IMAP 主机", "IMAP host"],
  port: ["TLS 端口", "TLS port"],
  username: ["用户名", "Username"],
  password: ["授权码或密码", "App password or password"],
  retainPassword: ["留空保留现有授权码", "Leave blank to keep the stored password"],
  folder: ["文件夹", "Folder"],
  interval: ["同步间隔（分钟）", "Sync interval (minutes)"],
  retentionDays: ["保留天数", "Retention (days)"],
  proxy: ["HTTP(S) CONNECT 代理（可选）", "HTTP(S) CONNECT proxy (optional)"],
  notify: ["转发匹配邮件到通知中心", "Forward matching mail to notifications"],
  keyword: ["通知关键词", "Notification keyword"],
  noticeTags: ["通知分类", "Notification categories"],
  schedule: ["自动同步", "Scheduled sync"],
  archiveUnavailable: [
    "长期记忆不可用，近期摘要仍可在这里浏览。",
    "Memory is unavailable. Recent summaries are still available here.",
  ],
  readOnly: ["通过 TLS 以只读方式访问邮箱。", "Accesses the mailbox read-only over TLS."],
  mail_invalid_account: ["请检查邮箱配置与同步范围。", "Check the account settings and sync range."],
  mail_invalid_password: ["请填写有效的邮箱授权码或密码。", "Enter a valid app password or password."],
  mail_invalid_proxy: [
    "请填写不含路径或凭据的 HTTP(S) 代理地址。",
    "Enter an HTTP(S) proxy without a path or credentials.",
  ],
  mail_credentials_unavailable: [
    "无法读取此邮箱的加密凭据。",
    "The encrypted account credentials are unavailable.",
  ],
  mail_proxy_failed: ["无法通过指定代理建立连接。", "Could not connect through the configured proxy."],
  mail_login_failed: [
    "邮箱拒绝登录，请检查用户名和授权码。",
    "The mailbox rejected the username or password.",
  ],
  mail_folder_unavailable: [
    "无法以只读方式打开指定文件夹。",
    "Could not open the selected folder read-only.",
  ],
  mail_connection_timeout: ["邮箱连接超时。", "The mailbox connection timed out."],
  mail_connection_failed: ["无法验证 TLS 或连接至邮箱。", "Could not establish a trusted TLS connection."],
  mail_sync_busy: ["此邮箱正在同步，请稍后重试。", "This account is syncing. Try again after it finishes."],
  mail_account_limit: ["已达到邮箱数量上限。", "The account limit was reached."],
  mail_sync_failed: [
    "邮件同步未完成，请检查配置。",
    "The mail sync could not complete. Check the account settings.",
  ],
};
const categories = ["billing", "ops", "delivery", "mail"];

type Account = {
  id: string;
  label: string;
  host: string;
  username: string;
  port: number;
  folder: string;
  interval: number;
  retentionDays: number;
  proxy: string;
  enabled: boolean;
  notify: boolean;
  noticeTags: string[];
  keyword: string;
  hasPassword: boolean;
  lastSyncAt: string;
  status: string;
  busy: boolean;
};
type Message = {
  dedupKey: string;
  id: string;
  title: string;
  sender: string;
  tags: string[];
  occurredAt: string;
  content: string;
};
const path = (id: string) => "accounts/" + encodeURIComponent(id);
function Page() {
  const sdk = useSDK(),
    t = useText(words),
    a = useActions(t),
    toast = useToast();
  const [tab, select] = useState("messages"),
    [edit, setEdit] = useState<Partial<Account>>(),
    [filter, set] = useState({ accountId: "", q: "", sender: "", tags: "" });
  const [draft, change] = useState(filter);
  const q = useRead<{ accounts: Account[]; archiveAvailable: boolean }>("accounts");
  const accounts = q.data?.accounts ?? [],
    selected =
      accounts.find((x) => x.id === filter.accountId) ?? (accounts.length === 1 ? accounts[0] : undefined);
  const list = useInfiniteQuery({
    queryKey: ["messages", filter],
    enabled: tab === "messages" && !!accounts.length,
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      sdk.apiFetch<{ items: Message[]; nextOffset?: number }>(
        "messages?" + new URLSearchParams({ ...filter, offset: String(pageParam) }),
      ),
    getNextPageParam: (page) => page.nextOffset ?? undefined,
  });
  const rows = [
    ...new Map(
      list.data?.pages.flatMap((p) => p.items.map((r) => [r.dedupKey ?? r.id, r] as const)),
    ).values(),
  ];
  const stamp = (v: string) => (v ? new Date(v).toLocaleString(sdk.locale) : "");
  const add = (
    <Button variant="primary" onClick={() => setEdit({})}>
      <Plus />
      {t("add")}
    </Button>
  );
  return (
    <section className="lm-page stack">
      {!sdk.embedded && <h1 className="lm-title">{t("title")}</h1>}
      <Navigation tabs={["messages", "accounts"]} value={tab} change={select} t={t} />
      {q.data && !q.data.archiveAvailable && <p className="lm-banner is-info">{t("archiveUnavailable")}</p>}
      <Failure error={q.error} retry={q.refetch} />
      {q.isLoading ? (
        <Skeleton />
      ) : !accounts.length ? (
        <EmptyState title={t("noAccounts")} icon={Mail}>
          {add}
        </EmptyState>
      ) : tab === "accounts" ? (
        <Card>
          <div className="lm-card-head">
            <h2>{t("accounts")}</h2>
            {add}
          </div>
          {accounts.map((x) => (
            <div className="lm-row" key={x.id}>
              <div className="lm-row-main">
                <strong>{x.label}</strong>
                {x.username} · {x.host} · {x.folder}{" "}
                <Badge tone={x.enabled ? "ok" : "neutral"}>{t(x.enabled ? "enabled" : "disabled")}</Badge>
                <p className="lm-help">
                  {stamp(x.lastSyncAt) || t("waiting")} {x.status && t(x.status)}
                </p>
              </div>
              <div className="lm-actions">
                <Button onClick={() => setEdit(x)}>{t("edit")}</Button>
                <Button disabled={a.busy} onClick={() => a.write(path(x.id), "PUT", { enabled: !x.enabled })}>
                  {t(x.enabled ? "disable" : "enable")}
                </Button>
                <Button
                  disabled={a.busy}
                  onClick={() => a.write(path(x.id) + "/test", "POST", {}, t("testOk"))}
                >
                  {t("test")}
                </Button>
                <Button
                  variant="destructive"
                  disabled={a.busy}
                  onClick={() =>
                    a.ask(t("clear"), t("clearQuestion") + " " + x.label, () =>
                      a.run(async () => {
                        const result = await sdk.apiFetch<{ archiveAvailable: boolean }>(
                          path(x.id) + "/archive",
                          { method: "DELETE" },
                        );
                        toast(t(result.archiveAvailable ? "cleared" : "clearLocal"));
                        await a.client.invalidateQueries();
                      }),
                    )
                  }
                >
                  {t("clear")}
                </Button>
              </div>
            </div>
          ))}
        </Card>
      ) : (
        <>
          <Card>
            <form
              className="form-grid"
              onSubmit={(e) => {
                e.preventDefault();
                set(draft);
                if (filter === draft) void list.refetch();
              }}
            >
              <Choice
                label={t("accounts")}
                options={[["", t("all")], ...accounts.map((x): [string, string] => [x.id, x.label])]}
                value={draft.accountId}
                change={(accountId) => {
                  const next = { ...draft, accountId };
                  change(next);
                  set(next);
                }}
              />
              <Field
                label={t("keywords")}
                value={draft.q}
                onChange={(e) => change({ ...draft, q: e.target.value })}
                maxLength={280}
              />
              <Field
                label={t("sender")}
                value={draft.sender}
                onChange={(e) => change({ ...draft, sender: e.target.value })}
                maxLength={160}
              />
              <Choice
                label={t("noticeTags")}
                value={draft.tags}
                change={(tags) => change({ ...draft, tags })}
                options={[["", t("any")], ...categories.map((x): [string, string] => [x, t(x)])]}
              />
              <Button type="submit" variant="primary">
                <Search />
                {t("search")}
              </Button>
              {selected && (
                <Button
                  disabled={selected.busy || a.busy}
                  onClick={() => a.write(path(selected.id) + "/sync", "POST", {}, t("mail_synced"))}
                >
                  <RefreshCw />
                  {t(selected.busy ? "syncBusy" : "sync")}
                </Button>
              )}
            </form>
          </Card>
          <Failure error={list.error} retry={list.refetch} />
          {list.isLoading ? (
            <Skeleton />
          ) : !rows.length ? (
            <EmptyState icon={Mail} title={t("noMessages")} />
          ) : (
            <Card>
              {rows.map((r) => (
                <details className="mail-message" key={r.id}>
                  <summary>
                    <strong>{r.title}</strong>
                    <div className="lm-help">
                      {r.sender} · {stamp(r.occurredAt)}{" "}
                      {r.tags.map((tag) => (
                        <Badge key={tag}>{t(tag)}</Badge>
                      ))}
                    </div>
                  </summary>
                  <p>{r.content}</p>
                </details>
              ))}
              {list.hasNextPage && (
                <Button busy={list.isFetching} onClick={() => list.fetchNextPage()}>
                  {t("moreMessages")}
                </Button>
              )}
            </Card>
          )}
        </>
      )}
      {edit && (
        <Modal title={t(edit.id ? "edit" : "add")} close={() => setEdit(undefined)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget,
                v = values(form);
              void a.write(
                edit.id ? path(edit.id) : "accounts",
                edit.id ? "PUT" : "POST",
                {
                  ...v,
                  port: +v.port,
                  interval: +v.interval,
                  retentionDays: +v.retentionDays,
                  enabled: !!v.enabled,
                  notify: !!v.notify,
                  noticeTags: new FormData(form).getAll("noticeTags"),
                },
                undefined,
                () => setEdit(undefined),
              );
            }}
          >
            <p className="lm-help">{t("readOnly")}</p>
            <div className="form-grid">
              <Field name="label" label={t("label")} required maxLength={80} defaultValue={edit.label} />
              <Field name="host" label={t("host")} required maxLength={253} defaultValue={edit.host} />
              <Field
                name="port"
                type="number"
                label={t("port")}
                required
                min={1}
                max={65535}
                defaultValue={edit.port ?? 993}
              />
              <Field
                name="username"
                label={t("username")}
                required
                maxLength={160}
                defaultValue={edit.username}
                autoComplete="username"
              />
              <Field
                name="password"
                type="password"
                label={t("password")}
                required={!edit.hasPassword}
                maxLength={512}
                placeholder={edit.hasPassword ? t("retainPassword") : ""}
                autoComplete="new-password"
              />
              <Field
                name="folder"
                label={t("folder")}
                required
                maxLength={200}
                defaultValue={edit.folder ?? "INBOX"}
              />
              <Field
                name="interval"
                label={t("interval")}
                type="number"
                min={5}
                max={60}
                required
                defaultValue={edit.interval ?? 15}
              />
              <Field
                name="retentionDays"
                label={t("retentionDays")}
                type="number"
                min={7}
                max={365}
                required
                defaultValue={edit.retentionDays ?? 365}
              />
            </div>
            <Field name="proxy" label={t("proxy")} maxLength={500} type="url" defaultValue={edit.proxy} />
            <label>
              <Switch name="enabled" defaultChecked={edit.enabled} />
              {t("schedule")}
            </label>
            <details open={edit.notify}>
              <summary>{t("notify")}</summary>
              <label>
                <Switch name="notify" defaultChecked={edit.notify} />
                {t("enable")}
              </label>
              <fieldset>
                <legend>{t("noticeTags")}</legend>
                {categories.map((k) => (
                  <label key={k}>
                    <Switch name="noticeTags" value={k} defaultChecked={edit.noticeTags?.includes(k)} />
                    {t(k)}
                  </label>
                ))}
              </fieldset>
              <Field name="keyword" label={t("keyword")} defaultValue={edit.keyword} maxLength={120} />
            </details>
            <Button type="submit" variant="primary" busy={a.busy}>
              {t("save")}
            </Button>
          </form>
        </Modal>
      )}
      {a.confirmation}
    </section>
  );
}
export function mount(node: HTMLElement, sdk: SDK) {
  return mountPlugin(
    node,
    sdk,
    "mail-source",
    import.meta.url,
    <Workbench>
      <Page />
    </Workbench>,
  );
}
