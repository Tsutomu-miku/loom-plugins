import { memo, useEffect, useRef, useState, useLayoutEffect } from "react";
import { Badge, Button, useSDK } from "@loom/plugin-ui";
import { useActions, useRead, type Translate } from "../../../packages/plugin-ui/workbench";
import { Markdown } from "../../../packages/plugin-ui/markdown";
import { approvalText } from "../approval-text.js";
import type { Engine } from "./settings";
type Tool = { runId: string; status: string; action: string; actionLabel: string; tool: string };
type RecordRow = {
  seq: number;
  role: string;
  content: string;
  tools?: Tool[];
  engine?: string;
  model?: string;
  error_code?: string;
};
type States = Record<string, { status: string; summary?: string }>;
export type Session = {
  id: string;
  title: string;
  source: string;
  platform?: string;
  effectiveEngine: string;
  engine: string | null;
  model: string | null;
};
export type Thread = {
  session: Session;
  busy: boolean;
  nextBefore: number | null;
  messages: RecordRow[];
  approvalStates: States;
};
export type Stream = { text: string; phase: string; prompt: string };
export const sessionPath = (id: string) => "sessions/" + encodeURIComponent(id);
function pending(r: RecordRow) {
  return [
    ...new Map(
      (r.role === "assistant" ? r.tools || [] : [])
        .filter((i) => i.status === "pending_approval" && i.runId)
        .map((i) => [i.runId, i]),
    ).values(),
  ];
}
const phase: Record<string, number> = { pending_approval: 0, queued: 1, running: 2 };
function merge(old: States, next: States = {}) {
  const result = { ...old };
  for (const [id, v] of Object.entries(next))
    if (!old[id] || (phase[v.status] ?? 3) >= (phase[old[id].status] ?? 3)) result[id] = v;
  return result;
}
function Approvals({ items, states, t }: { items: Tool[]; states: States; t: Translate }) {
  const statuses = items.map((i) => states[i.runId]?.status ?? "pending_approval");
  const status = statuses.includes("pending_approval")
    ? "pending_approval"
    : statuses.some((s) => s in phase)
      ? "running"
      : statuses.every((s) => s === statuses[0])
        ? statuses[0]
        : "mixed";
  const labels: Record<string, string> = {
    pending_approval: "approval",
    queued: "approvedRunning",
    running: "approvedRunning",
    succeeded: "approvedSucceeded",
    mixed: "approvalsHeading",
  };
  return (
    <section className="loom-bot-approval" data-approval-status={status}>
      <header>
        <strong>
          {t(labels[status] || status)} · {items.length}
        </strong>
        {status === "pending_approval" && (
          <a className="lm-btn" href="/approvals">
            {t("approvals")}
          </a>
        )}
      </header>
      <ul>
        {items.map((tool, i) => {
          const s = statuses[i];
          return (
            <li key={tool.runId}>
              <div>
                {tool.actionLabel || tool.action || tool.tool}
                <small>{states[tool.runId]?.summary}</small>
              </div>
              <span className="loom-bot-approval-meta">
                <Badge
                  tone={
                    s === "pending_approval"
                      ? "warn"
                      : s === "succeeded"
                        ? "ok"
                        : s in phase
                          ? "brand"
                          : "danger"
                  }
                >
                  {t(labels[s] || s)}
                </Badge>
                {s in phase ? (
                  <code>{tool.runId.slice(-8)}</code>
                ) : (
                  <a href={"/runs/" + encodeURIComponent(tool.runId)}>{t("openRun")}</a>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
function Command({ path, t }: { path: string; t: Translate }) {
  const a = useActions(t),
    q = useRead<{ request?: { id: string; cwd: string; command: string; expires: number } }>(
      path + "/command-approval",
      1000,
    ),
    r = q.data?.request;
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, [r?.id]);
  if (q.error) return <p role="alert">{t("command_unavailable")}</p>;
  if (!r) return null;
  return (
    <section ref={ref} className="loom-bot-approval">
      <strong>{t("outside")}</strong>
      <p>
        {t("cwd")} · <code>{r.cwd}</code>
      </p>
      <pre dir="ltr">{r.command}</pre>
      <p>
        {t("expires")} · {new Date(r.expires).toLocaleTimeString()}
      </p>
      <div className="lm-actions">
        {["deny", "allow"].map((decision) => (
          <Button
            key={decision}
            disabled={a.busy || r.expires <= Date.now()}
            onClick={() =>
              a.write(path + "/command-approval/" + encodeURIComponent(r.id), "POST", {
                decision,
                command: r.command,
                cwd: r.cwd,
              })
            }
          >
            {t(decision === "allow" ? "allowOnce" : "deny")}
          </Button>
        ))}
      </div>
    </section>
  );
}
const Body = memo(function Body({ text, t }: { text: string; t: Translate }) {
  const sdk = useSDK(),
    buffer = useRef<HTMLTextAreaElement>(null);
  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      sdk.toast(t("copied"));
    } catch {
      if (!buffer.current) return;
      const old = document.activeElement as HTMLElement;
      buffer.current.value = code;
      buffer.current.select();
      sdk.toast(t(document.execCommand("copy") ? "copied" : "copyFailed"));
      old?.focus();
    }
  }
  return (
    <div className="lm-prose loom-bot-text">
      <Markdown text={text} copyLabel={t("copy")} copy={copy} />
      {text.includes("\x60\x60\x60") && (
        <textarea readOnly className="loom-bot-copy-buffer" ref={buffer} tabIndex={-1} aria-hidden />
      )}
    </div>
  );
});
export function Messages({
  thread,
  stream,
  engines,
  command,
  t,
  changing,
}: {
  thread: Thread;
  stream?: Stream;
  engines: Engine[];
  command: boolean;
  t: Translate;
  changing: boolean;
}) {
  const sdk = useSDK(),
    a = useActions(t),
    path = sessionPath(thread.session.id);
  const [older, setOlder] = useState<Thread>(),
    [last, setLast] = useState<States>({});
  const before = older ? older.nextBefore : thread.nextBefore;
  const messages = [
    ...new Map([...(older?.messages || []), ...thread.messages].map((m) => [m.seq, m])).values(),
  ];
  const known = merge(merge(last, older?.approvalStates), thread.approvalStates);
  const watch = messages.some((m) =>
    pending(m).some((i) => !known[i.runId] || known[i.runId].status in phase),
  );
  const q = useRead<{ approvalStates: States }>(watch ? path + "/approval-states" : "", 2000);
  useEffect(() => {
    setLast((old) => merge(merge(old, thread.approvalStates), q.data?.approvalStates));
  }, [thread.approvalStates, q.data]);
  const states = merge(known, q.data?.approvalStates);
  const box = useRef<HTMLDivElement>(null),
    pin = useRef(true),
    distance = useRef<number | null>(null);
  useLayoutEffect(() => {
    const n = box.current;
    if (!n) return;
    if (distance.current !== null) {
      n.scrollTop = n.scrollHeight - distance.current;
      distance.current = null;
    } else if (pin.current) n.scrollTop = n.scrollHeight;
  }, [older, thread, stream]);
  function more() {
    a.run(async () => {
      const page = await sdk.apiFetch<Thread>(path + "?before=" + before);
      if (box.current) distance.current = box.current.scrollHeight - box.current.scrollTop;
      setOlder({
        ...page,
        messages: [...page.messages, ...messages],
        approvalStates: merge(states, page.approvalStates),
      });
    });
  }
  const busy = thread.busy || stream || changing;
  return (
    <div
      className="loom-bot-messages"
      ref={box}
      onScroll={({ currentTarget: n }) => {
        pin.current = n.scrollHeight - n.scrollTop - n.clientHeight < 70;
      }}
    >
      <div className="loom-bot-message-stack">
        {before != null && (
          <Button busy={a.busy} onClick={more}>
            {t("olderMessages")}
          </Button>
        )}
        {messages.map((r, index) => {
          const approvals = pending(r),
            ordinary = (r.tools || []).filter((v) => v.status !== "pending_approval"),
            calls = ordinary.filter((i) => i.tool === "invoke_action"),
            tools = calls.length ? calls : ordinary;
          const error = r.error_code?.replace(
            /^[a-z][a-z0-9-]*_(sandbox_unavailable|binary_missing|mcp_unavailable|failed)$/,
            "engine_$1",
          );
          return (
            <article
              className={"loom-bot-message " + (r.role === "user" ? "is-user" : "")}
              key={r.seq ?? index}
            >
              <strong>{t(r.role === "user" ? "user" : "title")}</strong>
              {r.role === "assistant" && r.engine && (
                <span className="loom-bot-message-engine">
                  {[engines.find((e) => e.id === r.engine)?.name || r.engine, r.model]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
              <Body t={t} text={approvals.length ? approvalText(r.content) : r.content} />
              {error && (
                <p className="lm-banner is-error">
                  {t(
                    /(credential|authentication)_required$/.test(error)
                      ? "engine_authentication_required"
                      : error,
                  )}
                </p>
              )}
              {!!approvals.length && <Approvals t={t} items={approvals} states={states} />}
              {!!tools.length && (
                <details className="loom-bot-tools">
                  <summary>
                    {t("tool")} · {tools.length}
                  </summary>
                  <div className="loom-bot-tool-list">
                    {tools.map((tool, i) => (
                      <div className="lm-row" key={i}>
                        {tool.action || tool.tool}
                        <Badge>{t(tool.status || tool.tool)}</Badge>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </article>
          );
        })}
        {stream && (
          <article className="loom-bot-message is-user">
            <Body t={t} text={stream.prompt} />
          </article>
        )}
        {busy && command && <Command t={t} path={path} />}
        {busy && (
          <>
            <div data-preview="">{stream?.text}</div>
            <p data-progress="" role="status" className="lm-banner is-info">
              {changing ? t("switching") : stream?.phase || t("thinking")}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
