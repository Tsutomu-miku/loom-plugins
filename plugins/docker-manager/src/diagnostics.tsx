import { useEffect, useRef, useState } from "react";
import { Button, Input, Skeleton, useSDK } from "@loom/plugin-ui";
import { Choice, Failure, Toggle, useActions, useRead, useText } from "../../../packages/plugin-ui/workbench";
import { strings } from "./labels";
type Status = {
  state: string;
  healthStatus: string;
  exitCode?: number;
  restartCount: number;
  oomKilled: boolean;
};
type Line = { text: string; timestamp?: string };
type Logs = Status & { entries?: Line[]; lines: string[]; cursor?: number; healthLog?: string[] };
function State({ data: d }: { data: Status }) {
  const t = useText(strings);
  return (
    <p className="dm-diagnostics-status">
      {[
        t(d.state),
        d.healthStatus && t(d.healthStatus),
        t("exit") + " " + (d.exitCode ?? "—"),
        t("restarts") + " " + (d.restartCount ?? 0),
        d.oomKilled && t("oom"),
      ]
        .filter(Boolean)
        .join(" · ")}
    </p>
  );
}
export function LogView({ target }: { target: string }) {
  const sdk = useSDK(),
    t = useText(strings),
    a = useActions(t);
  const [tail, size] = useState("100"),
    [timestamps, stamp] = useState(false),
    [watch, follow] = useState(false),
    [filter, search] = useState(""),
    [version, reload] = useState(0);
  const [data, set] = useState<Logs>(),
    [error, fail] = useState<Error | null>(null),
    box = useRef<HTMLPreElement>(null),
    pin = useRef(true);
  useEffect(() => {
    let alive = true,
      timer: number,
      cursor: number | undefined,
      entries: Line[] = [];
    async function fetchLogs() {
      const params = new URLSearchParams(target);
      params.set("tail", tail);
      if (timestamps) params.set("timestamps", "1");
      if (cursor !== undefined) params.set("since", String(cursor));
      try {
        const next = await sdk.apiFetch<Logs>("/logs?" + params);
        if (!alive) return;
        const batch = next.entries ?? next.lines.map((text) => ({ text }));
        const key = (line: Line) => (line.timestamp ?? "") + "\n" + line.text,
          known = new Set(entries.map(key));
        entries = (
          cursor === undefined ? batch : entries.concat(batch.filter((row) => !known.has(key(row))))
        ).slice(-Number(tail));
        cursor = next.cursor ?? cursor;
        set({ ...next, entries });
        fail(null);
      } catch (e) {
        if (alive) fail(e as Error);
      }
      if (watch && alive) timer = window.setTimeout(fetchLogs, 2000);
    }
    void fetchLogs();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [sdk, tail, timestamps, watch, target, version]);
  useEffect(() => {
    if (watch && pin.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [watch, data]);
  const text =
    data?.entries
      ?.filter((l) => l.text.toLowerCase().includes(filter.trim().toLowerCase()))
      .map((l) => (timestamps && l.timestamp ? l.timestamp + " " : "") + l.text)
      .join("\n") || "";
  return (
    <>
      <Failure error={error} />
      {data ? <State data={data} /> : !error && <Skeleton className="h-10" />}
      <div className="dm-log-controls">
        <Toggle
          label={t("follow")}
          checked={watch}
          change={(b) => {
            pin.current = true;
            follow(b);
          }}
        />
        <Toggle label={t("timestamps")} checked={timestamps} change={stamp} />
        <Choice
          label={t("lines")}
          value={tail}
          change={size}
          options={["100", "300", "1000"].map((v) => [v, v])}
        />
        <Input
          type="search"
          className="dm-log-search"
          placeholder={t("filterLog")}
          aria-label={t("filterLog")}
          value={filter}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <pre
        ref={box}
        onScroll={({ currentTarget: n }) => {
          pin.current = n.scrollHeight - n.scrollTop - n.clientHeight < 35;
        }}
        tabIndex={0}
        aria-label={t("logs")}
        className="dm-log dm-log-stream"
      >
        {text || t("noLogs")}
      </pre>
      <div className="lm-actions">
        <Button onClick={() => reload(version + 1)}>{t("reload")}</Button>
        <Button
          disabled={!text}
          onClick={() =>
            a.run(async () => {
              try {
                await navigator.clipboard.writeText(text);
              } catch {
                const selection = window.getSelection();
                selection?.selectAllChildren(box.current!);
                if (!document.execCommand("copy")) throw Error("failed");
                selection?.removeAllRanges();
              }
            }, t("copied"))
          }
        >
          {t("copy")}
        </Button>
      </div>
      {!!data?.healthLog?.length && (
        <>
          <h3>{t("healthlog")}</h3>
          <pre className="dm-log">{data.healthLog.join("\n")}</pre>
        </>
      )}
    </>
  );
}
export function Compose({ stack }: { stack: string }) {
  const t = useText(strings),
    q = useRead<{ files: { path: string; content: string }[] }>(
      "/stacks/" + encodeURIComponent(stack) + "/compose",
    );
  return (
    <>
      <Failure error={q.error} retry={q.refetch} />
      <p>{t("composeRedacted")}</p>
      {q.data?.files.map((f) => (
        <section key={f.path}>
          <h3>{f.path}</h3>
          <pre className="dm-log">{f.content}</pre>
        </section>
      ))}
    </>
  );
}
type Pair = { key: string; value: string };
type Details = Status & {
  image: string;
  id: string;
  createdAt: string;
  startedAt: string;
  restartPolicy: { name: string; maximumRetryCount: number };
  command: string[];
  entrypoint: string[];
  ports: { containerPort: string; host: string; hostPort: string }[];
  mounts: { destination: string; type: string; source: string; writable: boolean }[];
  networks: { name: string; ip: string; ip6: string; gateway: string }[];
  healthcheck?: { test: string[]; intervalNs: number; timeoutNs: number; retries: number };
  environment: Pair[];
  labels: Pair[];
  healthLog: { start: string; output: string }[];
};
export function Inspect({ target }: { target: string }) {
  const t = useText(strings),
    q = useRead<Details>("/inspect?" + target),
    d = q.data;
  if (!d) return q.error ? <Failure error={q.error} retry={q.refetch} /> : <Skeleton className="h-20" />;
  const h = d.healthcheck;
  const groups: Record<string, [string, string][]> = {
    basic: [
      [t("image"), d.image],
      [t("containerId"), d.id],
      [t("createdAt"), d.createdAt],
      [t("startedAt"), d.startedAt],
      [
        t("restartPolicy"),
        [d.restartPolicy.name, d.restartPolicy.maximumRetryCount].filter(Boolean).join(" · "),
      ],
      [t("command"), d.command.join(" ")],
      [t("entrypoint"), d.entrypoint.join(" ")],
    ],
    ports: d.ports.map((p) => [p.containerPort, [p.host, p.hostPort].filter(Boolean).join(":")]),
    mounts: d.mounts.map((m) => [m.destination, [m.type, m.source, m.writable ? "RW" : "RO"].join(" · ")]),
    networks: d.networks.map((n) => [n.name, [n.ip, n.ip6, n.gateway].filter(Boolean).join(" · ")]),
    healthcheck: h
      ? [
          [t("command"), h.test.join(" ")],
          [t("interval"), h.intervalNs / 1e9 + " s"],
          [t("timeoutShort"), h.timeoutNs / 1e9 + " s"],
          [t("retries"), String(h.retries)],
        ]
      : [],
    environment: d.environment.map((p) => [p.key, p.value]),
    labels: d.labels.map((p) => [p.key, p.value]),
  };
  return (
    <>
      <State data={d} />
      {Object.entries(groups).map(([name, pairs]) => (
        <section className="dm-detail-section" key={name}>
          <h3>{t(name)}</h3>
          <dl className="dm-keyvalues">
            {pairs.map(([k, v], i) => (
              <div key={i}>
                <dt>{k}</dt>
                <dd>{v || "—"}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      {!!d.healthLog.length && (
        <>
          <h3>{t("healthlog")}</h3>
          <pre className="dm-log">{d.healthLog.map((l) => l.start + " · " + l.output).join("\n")}</pre>
        </>
      )}
    </>
  );
}
