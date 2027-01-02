import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Badge, Button, Card, ToggleGroup, useSDK, type Json } from "@loom/plugin-ui";
import { Choice, Field, useText, useActions } from "../../../packages/plugin-ui/workbench";
import { words, message, type Connection, type Template } from "./model";

type Result = {
  data: unknown;
  ok: boolean;
  status: number;
  latencyMs: number;
  truncated: boolean;
  returnedRows?: number;
  scannedRows: number;
  pagesScanned: number;
};
function obj(v: unknown): Json {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
}
function cell(v: unknown) {
  const s = v == null ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return s.length > 140 ? s.slice(0, 137) + "…" : s;
}
function table(data: unknown): Json[] | undefined {
  const d = obj(data),
    sub = obj(d.data);
  if (Array.isArray(d.connections))
    return d.connections.map((r) => ({
      rule: r.rule,
      download: r.download,
      upload: r.upload,
      network: r.metadata?.network,
      destination: r.metadata?.host || r.metadata?.destinationIP,
      start: r.start?.slice?.(0, 19).replace("T", " "),
    }));
  const list = [data, d.data, sub.list, sub.items, d.list, d.items, d.Items, d.results, d.rules].find(
    Array.isArray,
  );
  if (list) return list.map((v) => (v && typeof v === "object" && !Array.isArray(v) ? v : { value: v }));
  const map = d.proxies ?? d.providers;
  if (map)
    return Object.entries(obj(map)).map(([name, v]) => ({
      name,
      type: obj(v).type,
      now: obj(v).now,
      alive: obj(v).alive,
    }));
}
function Results({ result: r, write }: { result: Result; write: boolean }) {
  const t = useText(),
    rows = table(r.data),
    keys = [...new Set(rows?.slice(0, 12).flatMap(Object.keys))];
  const order = [
    "name",
    "title",
    "status",
    "errmsg",
    "failure_stage",
    "recovery_action",
    "src",
    "dest",
    "mode",
    "date",
    "type",
    "now",
    "alive",
    "rule",
    "rulePayload",
    "download",
    "upload",
    "chains",
    "metadata",
  ];
  const cols = [...order.filter((k) => keys.includes(k)), ...keys.filter((k) => !order.includes(k))].slice(
    0,
    8,
  );
  const count = r.returnedRows ?? rows?.length ?? "—";
  return (
    <section className="con-query-result">
      <p
        className={"lm-banner " + (write && !r.ok ? "is-error" : r.truncated ? "is-warn" : "is-info")}
        role="status"
      >
        {write
          ? (r.ok
              ? t("上游已接受", "Accepted upstream")
              : t("上游操作未成功", "Upstream operation unsuccessful")) +
            " · HTTP " +
            r.status
          : t(
              "返回 " + count + " 条 · 扫描 " + r.scannedRows + " 条 / " + r.pagesScanned + " 页",
              count + " returned · " + r.scannedRows + " scanned / " + r.pagesScanned + " pages",
            )}{" "}
        · {r.latencyMs} ms {r.truncated && t("响应已截断", "Response truncated")}
      </p>
      <details className="con-query-json" open={write}>
        <summary>{t("完整脱敏 JSON", "Full redacted JSON")}</summary>
        <pre>{JSON.stringify(r, null, 2)}</pre>
      </details>
      {!write &&
        (rows ? (
          rows.length ? (
            <>
              <small>{rows.length > 12 && t("表格预览前 12 条", "Preview of first 12 rows")}</small>
              <div className="lm-table-wrap">
                <table className="lm-table">
                  <thead>
                    <tr>
                      {cols.map((k) => (
                        <th key={k}>{k}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 12).map((r, i) => (
                      <tr key={i}>
                        {cols.map((k) => (
                          <td key={k}>{cell(r[k])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p>{t("没有命中记录", "No matching rows")}</p>
          )
        ) : (
          <dl className="con-query-metadata">
            {Object.entries(typeof r.data === "object" ? obj(r.data) : { value: r.data })
              .slice(0, 10)
              .map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{cell(v)}</dd>
                </div>
              ))}
          </dl>
        ))}
    </section>
  );
}
const draft = { path: "", query: "", filter: "", limit: "30", method: "POST", format: "body", payload: "" };
function Request({ row, write }: { row: Connection; write: boolean }) {
  const t = useText(words),
    ops = useActions(t),
    sdk = useSDK();
  const [form, set] = useState(draft),
    [result, show] = useState<Result>(),
    [error, fail] = useState("");
  const templates: Template[] = [
    ...row.apiCatalog,
    ...row.endpoints.filter((e) => e.risk === "read").map((e) => ({ ...e, id: "declared:" + e.id })),
  ];
  const change = (k: string) => (v: string) => set({ ...form, [k]: v });
  function preset(v: Partial<typeof draft>) {
    set({ ...draft, ...v });
    fail("");
    show(undefined);
  }
  function submit() {
    if (!row.enabled || ops.busy || (write && row.writeMode !== "managed_writes")) return;
    const { method, path, query, filter, limit, format, payload } = form;
    const parse = (s: string) => (s.trim() ? JSON.parse(s) : undefined);
    let body: Json;
    try {
      body = {
        path: path.trim(),
        query: parse(query),
        ...(write
          ? { method, [format]: parse(payload) }
          : { limit: Number(limit || 30), filter: parse(filter) }),
      };
    } catch {
      show(undefined);
      fail(t(write ? "invalid_mutate_payload" : "invalid_query"));
      return;
    }
    const send = () =>
      ops.run(async () => {
        fail("");
        show(undefined);
        try {
          show(
            await sdk.apiFetch<Result>("connections/" + row.id + (write ? "/mutate" : "/query"), {
              method: "POST",
              body,
            }),
          );
        } catch (e) {
          fail(message(t, e));
        }
      });
    if (write) ops.ask(t("确认写操作", "Confirm write"), row.name + " · " + method + " " + path, send);
    else void send();
  }
  function area(k: "query" | "filter" | "payload", label: string) {
    return (
      <label className="lm-field">
        {label}
        <textarea
          className="lm-textarea"
          name={k}
          rows={4}
          value={form[k]}
          onChange={(e) => change(k)(e.target.value)}
        />
      </label>
    );
  }
  return (
    <>
      <h2>{write ? t("受控写操作", "Managed write") : t("只读 API 查询", "Read-only API query")}</h2>
      {write ? (
        <>
          <p className="lm-help">
            {t(
              "请求会发送到上游服务，凭据由 Loom 附加。",
              "Requests use stored credentials and reach the upstream service.",
            )}
          </p>
          {row.driver === "moviepilot" && (
            <Button
              disabled={ops.busy}
              onClick={() =>
                preset({
                  path: "/api/v1/plugin/PiAgentBridge/transfer_retry/preview",
                  payload: JSON.stringify(
                    {
                      history_id: null,
                      revision: "",
                      identification: { source: "themoviedb", id: "", type: "" },
                    },
                    null,
                    2,
                  ),
                })
              }
            >
              {t("PiAgentBridge 整理重试预览", "PiAgentBridge transfer retry preview")}
            </Button>
          )}
        </>
      ) : (
        <div className="lm-actions">
          {templates.map((v) => (
            <Button
              key={v.id}
              title={v.description}
              disabled={ops.busy}
              onClick={() =>
                preset({
                  path: v.path,
                  query: JSON.stringify(v.defaultQuery, null, 2) ?? "",
                  filter: JSON.stringify(v.exampleFilter, null, 2) ?? "",
                  limit: v.exampleFilter ? "10" : "30",
                })
              }
            >
              {t(v.name, v.en)}
            </Button>
          ))}
        </div>
      )}
      <form
        className="con-query-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className={write ? "lm-grid-2" : "con-query-path"}>
          {write ? (
            <div className="lm-field">
              {t("方法", "Method")}
              <Choice
                label={t("方法", "Method")}
                value={form.method}
                change={change("method")}
                options={[
                  ["POST", "POST"],
                  ["PUT", "PUT"],
                ]}
              />
            </div>
          ) : (
            <Badge>GET</Badge>
          )}
          <Field
            label={t("API 路径", "API path")}
            name="path"
            value={form.path}
            required
            maxLength={write ? 500 : undefined}
            onChange={(e) => change("path")(e.target.value)}
          />
          {!write && (
            <Field
              label={t("最大条数", "Limit")}
              name="limit"
              type="number"
              min={1}
              max={100}
              value={form.limit}
              onChange={(e) => change("limit")(e.target.value)}
            />
          )}
        </div>
        <div className="lm-grid-2">
          {area("query", t("查询参数 JSON", "Query parameters JSON"))}
          {write ? (
            <div className="lm-field">
              <Choice
                label={t("请求体格式", "Payload format")}
                value={form.format}
                change={change("format")}
                options={[
                  ["body", t("JSON 请求体", "JSON body")],
                  ["form", t("URL 编码表单（JSON 对象）", "URL-encoded form (JSON object)")],
                ]}
              />
              {area("payload", t("请求内容", "Payload"))}
            </div>
          ) : (
            area("filter", t("筛选 JSON", "Filter JSON"))
          )}
        </div>
        <div>
          <Button type="submit" variant="primary" disabled={!row.enabled} busy={ops.busy}>
            {write ? t("试跑写操作", "Run write") : t("试跑查询", "Run query")}
          </Button>
        </div>
      </form>
      {error && (
        <p role="alert" className="lm-banner is-error">
          {error}
        </p>
      )}
      {result && <Results result={result} write={write} />}
      {ops.confirmation}
    </>
  );
}
export function Capabilities({ row, edit }: { row: Connection; edit: () => void }) {
  const t = useText(words),
    [mode, pick] = useState(0);
  const managed = row.enabled && row.writeMode === "managed_writes";
  return (
    <>
      <Card className="con-workbench">
        {!row.enabled && <p>{t("启用连接器后即可试跑。", "Enable this connector to run queries.")}</p>}
        {managed && (
          <ToggleGroup
            label={t("请求类型", "Request type")}
            labels={[t("只读查询", "Read-only query"), t("受控写操作", "Managed write")]}
            value={mode}
            change={pick}
          />
        )}
        <div hidden={managed && mode === 1}>
          <Request row={row} write={false} />
        </div>
        {managed && (
          <div hidden={!mode}>
            <Request row={row} write />
          </div>
        )}
      </Card>
      <Card>
        <h2>{t("MCP 能力契约", "MCP action contracts")}</h2>
        {row.actions.map((a) => (
          <div key={a.id} className="lm-row">
            <div className="lm-row-main">
              <strong>{t(a.name, a.en)}</strong> <Badge>{a.risk}</Badge>
              <p>{a.description}</p>
              <code>{a.id}</code>
              <p className="con-parameters">
                {a.parameters.map((p) => (
                  <code key={p.key} title={p.values?.join(", ")}>
                    {p.key}
                    {p.required && "*"} · {p.type}
                  </code>
                ))}
              </p>
            </div>
            <Button asChild>
              <a href={"/capabilities/connectors/" + a.id.split(".").at(-1)}>
                {t("去试跑", "Try in host")}
                <ExternalLink />
              </a>
            </Button>
          </div>
        ))}
        {!managed && (
          <div className="lm-row">
            {t("managed_writes_required")}
            <a href="/capabilities/connectors/mutate">{t("查看契约", "View contract")}</a>
          </div>
        )}
      </Card>
      <Card>
        <header className="lm-card-head">
          <h2>{t("扩展端点", "Extension endpoints")}</h2>
          <Button onClick={edit}>{t("管理扩展端点", "Manage endpoints")}</Button>
        </header>
        {row.endpoints.map((e) => (
          <div key={e.id} className="lm-row">
            {e.name}{" "}
            <code>
              {e.method} {e.path}
            </code>
          </div>
        ))}
        {!row.endpoints.length && t("暂无扩展端点", "No extension endpoints")}
      </Card>
    </>
  );
}
