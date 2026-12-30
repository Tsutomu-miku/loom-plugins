// A single stdio App Server turn. The same native thread is resumed on the next
// message. Unlike exec --json this transport can answer live approval requests.
export function interactiveCodex({ child, lines, read, signal, attachments = [], prompt, cwd, nativeId, model, approve, stop }) {
  const lifetime = new AbortController();
  const active = AbortSignal.any([signal, lifetime.signal]);
  let thread, turn, next = 1;
  const send = payload => {
    if (!active.aborted && child.stdin.writable) child.stdin.write(JSON.stringify(payload) + "\n");
  };
  function finish(failure) {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    signal.removeEventListener("abort", abort);
    if (failure) read({ type: "turn.failed", error: { message: failure } });
    child.stdin.end();
    stop();
  }
  const abort = () => finish("cancelled");
  async function request(id, method, params) {
    if (method !== "item/commandExecution/requestApproval") {
      send({ id, error: { code: -32601, message: "Unsupported approval request" } });
      return;
    }
    let accepted = false;
    if (thread && turn && params.threadId === thread && params.turnId === turn &&
        (params.kind ?? "command") === "command" && !params.additionalPermissions &&
        !params.networkApprovalContext && typeof params.command === "string" && typeof params.cwd === "string") {
      try { accepted = await approve({ command: params.command, cwd: params.cwd }, active) === true; }
      catch { /* A missing recipient or failed delivery is a denial. */ }
    }
    send({ id, result: { decision: accepted ? "accept" : "decline" } });
  }
  function receive({ id, method, params, result, error }) {
    if (active.aborted) return;
    if (method && id != null) return void request(id, method, params ?? {});
    if (id != null) {
      if (id !== next || error || !result) return finish(error?.message ?? "Invalid response");
      if (id === 1) {
        send({ method: "initialized" });
        send({ id: ++next, method: nativeId ? "thread/resume" : "thread/start", params: {
          ...(nativeId && { threadId: nativeId }), cwd, model, sandbox: "read-only",
          approvalPolicy: "on-request", approvalsReviewer: "user",
        } });
      } else if (id === 2) {
        thread = result.thread?.id;
        if (!thread || nativeId && nativeId !== thread || result.sandbox?.type !== "readOnly" ||
            result.sandbox.networkAccess !== false || result.approvalPolicy !== "on-request" ||
            result.approvalsReviewer !== "user") return finish("Unsafe thread settings");
        read({ type: "thread.started", thread_id: thread });
        send({ id: ++next, method: "turn/start", params: { threadId: thread, input: [{ type: "text", text: prompt }, ...attachments.filter(file=>file.inline).map(file=>({type:"localImage",path:file.path}))] } });
      } else if (id === 3) {
        turn = result.turn?.id;
        if (!turn) return finish("No turn");
        read({ type: "turn.started" });
      }
      return;
    }
    if (!turn || params?.threadId !== thread) return;
    if (method === "turn/completed" && params.turn?.id === turn) {
      if (params.turn.status !== "completed") return finish(params.turn.error?.message ?? "Turn failed");
      read({ type: "turn.completed" });
      finish();
    } else if (params.turnId === turn && (method === "item/started" || method === "item/completed")) {
      const item = params.item;
      const type = { agentMessage: "agent_message", commandExecution: "command_execution",
        mcpToolCall: "mcp_tool_call", fileChange: "file_change" }[item?.type];
      if (type) read({ type: method === "item/started" ? "item.started" : "item.completed", item: { ...item, type } });
    } else if (method === "item/agentMessage/delta" && params.turnId === turn) {
      read({ type: "item.updated", item: { type: "agent_message", text: params.delta } });
    }
  }
  child.once("close", () => {
    lifetime.abort();
    signal.removeEventListener("abort", abort);
  });
  lines.on("line", line => {
    try { receive(JSON.parse(line)); } catch { finish("Invalid App Server message"); }
  });
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) return abort();
  send({ id: next, method: "initialize", params: { clientInfo: { name: "loom_bot", version: "0.2.7" },
    capabilities: { experimentalApi: true } } });
}
