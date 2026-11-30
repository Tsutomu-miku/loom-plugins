import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const envAllowlist = /^(?:PATH|HOME|SHELL|USER|LOGNAME|LANG|LC_[A-Z_]+|TERM|TZ|CODEX_HOME|DSH_HOME|OPENAI_(?:API_KEY|BASE_URL)|DEEPSEEK_(?:API_KEY|BASE_URL)|(?:HTTP|HTTPS|ALL|NO)_PROXY|(?:http|https|all|no)_proxy|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS)$/;
const toolNames = new Set(["invoke_action", "describe_action", "catalog_list", "get_run", "list_runs"]);
const fqnPattern = /^[a-z0-9_-]+\.[a-z0-9_-]+$/;
const sessionId = /^[a-z0-9][a-z0-9-]{5,100}$/i;
const modelPattern = /^[a-zA-Z0-9._/-]{1,120}$/;
const dshBridgeId = "loom-runtime-mcp";

export function engineEnvironment(env, directory) {
  return {
    ...Object.fromEntries(Object.entries(env).filter(([name]) => envAllowlist.test(name))),
    TMPDIR: directory, TMP: directory, TEMP: directory, NO_COLOR: "1",
  };
}

function codexArgs({ bridge, nativeId, model, reasoningEffort }) {
  const args = ["exec", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "--ignore-user-config",
    "-c", 'approval_policy="never"', "-c", "features.shell_tool=false", "-c", "features.unified_exec=false",
    "-c", "features.skill_search=false", "-c", "features.multi_agent_v2=false", "-c", 'web_search="disabled"',
    "-c", 'shell_environment_policy.inherit="none"',
  ];
  if (bridge) {
    args.push("-c", "mcp_servers.loom.command=" + JSON.stringify(bridge.command),
      "-c", "mcp_servers.loom.args=" + JSON.stringify(bridge.args),
      "-c", "mcp_servers.loom.env_vars=" + JSON.stringify(Object.keys(bridge.env)),
      "-c", "mcp_servers.loom.required=true");
    // Loom is the approval authority for these actions, including confirm requests.
    for (const tool of toolNames) {
      args.push("-c", `mcp_servers.loom.tools.${tool}.approval_mode="approve"`);
    }
  }
  if (nativeId) args.push("resume", "--json");
  if (model) args.push("--model", model);
  if (reasoningEffort && /^[a-z0-9_-]{1,32}$/.test(reasoningEffort)) args.push("-c", "model_reasoning_effort=" + JSON.stringify(reasoningEffort));
  if (nativeId) args.push(nativeId);
  return [...args, "-"];
}

function dshArgs({ bridge, nativeId, model, directory, disabled = [] }) {
  const patch = disabled.map(id => ({ id, disabled: true }));
  if (model) {
    const [prefix, ...name] = model.split("/");
    if (!name.length) throw new Error("invalid_dsh_model");
    patch.push({ id: "agent-default-model", config: {
      provider: prefix, model: name.join("/"),
    } });
  }
  if (bridge) {
    // A patch by ID only changes existing rows. The headless profile has no Loom server.
    patch.push({ insert: [{
      id: dshBridgeId, name: "@deepseek-ai/dsh-mcp-client", config: {
        serverName: "loom", transport: "stdio", command: bridge.command, args: bridge.args,
        env: bridge.env, startupTimeoutMs: 10000, failOnStartupError: true,
      },
    }] });
  }
  const file = join(directory, "runtime.json");
  writeFileSync(file, JSON.stringify(patch), { mode: 0o600, flag: "wx" });
  const args = ["--profile", "headless", "--patch", file, "--json", "--permission-mode", "read-only", "--approval-policy", "never"];
  if (nativeId) args.push("--session-id", nativeId);
  return [...args, "-"];
}

function parseJson(value) {
  if (value && typeof value === "object") return value;
  if (typeof value !== "string" || value.length > 2_000_000) return undefined;
  try { return JSON.parse(value); } catch { return undefined; }
}

export function createOutputReader(engine, onProgress) {
  const state = { text: "", nativeId: null, tools: [], complete: false, error: undefined };
  const calls = new Map();
  function progress(id, tool, phase, status) {
    if (!toolNames.has(tool) || typeof id !== "string") return;
    try { onProgress?.({ id, tool, phase, status }); }
    catch { /* A progress subscriber must not disturb execution. */ }
  }
  function toolStatus(value, failed) {
    const result = parseJson(value);
    return failed || result?.ok === false ? "failed" : result?.status === "pending_approval" ? "blocked" : "completed";
  }
  function action(tool, input, result) {
    const fqn = input?.fqn;
    if (!toolNames.has(tool) || (tool === "invoke_action" && (typeof fqn !== "string" || !fqnPattern.test(fqn)))) return;
    const parsed = parseJson(result);
    const id = parsed?.run_id;
    state.tools.push({
      tool, action: typeof fqn === "string" && fqnPattern.test(fqn) ? fqn : undefined,
      status: ["queued", "running", "succeeded", "failed", "pending_approval", "timed_out", "rejected"].includes(parsed?.status) ? parsed.status : undefined,
      runId: typeof id === "string" && /^run_[a-f0-9-]{36}$/.test(id) ? id : undefined,
    });
    if (state.tools.length > 60) state.tools.shift();
  }
  function read(line) {
    const event = parseJson(line);
    if (!event?.type) return;
    if (engine === "codex") {
      const item = event.item;
      if (event.type === "thread.started" && sessionId.test(event.thread_id ?? "")) state.nativeId = event.thread_id;
      if (event.type === "turn.completed") state.complete = true;
      if (event.type === "item.completed" && item?.type === "agent_message") state.text = String(item.text ?? "");
      if (event.type === "item.started" && item?.type === "mcp_tool_call" && item.server === "loom")
        progress(item.id, item.tool, "start");
      if (event.type === "item.completed" && item?.type === "mcp_tool_call" && item.server === "loom") {
        const value = item.result?.structuredContent ?? item.result?.structured_content ??
          item.result?.content?.find(block => block.type === "text")?.text;
        action(item.tool, parseJson(item.arguments), value);
        progress(item.id, item.tool, "end", toolStatus(value, item.error || item.status === "failed"));
      }
      if (event.type === "turn.failed" || event.type === "error") {
        const message = event.error?.message ?? event.message ?? "";
        state.error = /authenticat|unauthoriz|401|login/i.test(message) ? "codex_authentication_required" :
          /sandbox|namespace/i.test(message) ? "codex_sandbox_unavailable" : "codex_failed";
      }
      return;
    }
    if (event.type === "session" && sessionId.test(event.sessionId ?? "")) state.nativeId = event.sessionId;
    if (event.type === "final") { state.text = String(event.text ?? ""); state.complete = true; }
    if (event.type === "error") state.error = /credential|api.?key/i.test(JSON.stringify(event)) ? "dsh_credential_required" : "dsh_failed";
    if (event.type === "tool_call" && event.tool?.startsWith("mcp__loom__") && calls.size < 200) {
      calls.set(event.callId, event);
      progress(event.callId, event.tool.slice(11), "start");
    }
    if (event.type === "tool_result" && calls.has(event.callId)) {
      const call = calls.get(event.callId);
      calls.delete(event.callId);
      action(call.tool.slice(11), parseJson(call.input), event.result);
      progress(event.callId, call.tool.slice(11), "end", toolStatus(event.result, event.isError));
    }
  }
  return { state, read };
}

export async function runEngine({ root, workdir, engine, prompt, nativeId, model, reasoningEffort, disabled, bridge, signal, onProgress, launch = spawn }) {
  if (nativeId && !sessionId.test(nativeId)) throw new Error("invalid_engine_session");
  if (model && !modelPattern.test(model)) throw new Error("invalid_model");
  signal.throwIfAborted();
  const sandbox = workdir;
  mkdirSync(sandbox, { recursive: true, mode: 0o700 });
  const directory = mkdtempSync(join(root, "engine-"));
  try {
    const env = engineEnvironment(process.env, directory);
    const options = { bridge, nativeId, model, reasoningEffort, disabled, directory };
    let args;
    if (engine === "codex") {
      Object.assign(env, bridge?.env);
      args = codexArgs(options);
    } else {
      args = dshArgs(options);
    }

    const child = launch(engine, args, { cwd: sandbox, env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32" });
    const { state, read } = createOutputReader(engine, onProgress);
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    let stderr = "", timer;
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-8192); });
    let diagnostics, bridgeFailed = false;
    if (engine === "dsh" && bridge) {
      diagnostics = createInterface({ input: child.stderr, crlfDelay: Infinity });
      diagnostics.on("line", line => {
        if (line.trimStart().startsWith(dshBridgeId + " (@deepseek-ai/dsh-mcp-client):")) bridgeFailed = true;
      });
    }
    lines.on("line", read);
    function kill(sig) {
      if (!child.pid) return;
      try {
        if (process.platform === "win32") child.kill(sig);
        else process.kill(-child.pid, sig);
      } catch (error) { if (error.code !== "ESRCH") child.kill(sig); }
    }
    function cancel() {
      timer ??= setTimeout(() => kill("SIGKILL"), 1500).unref();
      kill("SIGTERM");
    }
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();

    try {
      // Ignore stdin closing when a runner fails during startup.
      child.stdin.on("error", () => {});
      const exit = new Promise(resolve => {
        child.once("error", error => {
          state.error = error.code === "ENOENT" ? engine + "_binary_missing" : engine + "_failed";
        });
        child.once("close", resolve);
      });
      child.stdin.end(prompt);
      const code = await exit;
      const text = state.text.replace(/\bloom_mcp_[a-f0-9]{64}\b/g, "[REDACTED]").trim().slice(0, 16000);
      if (signal.aborted) return { ...state, text, error: signal.reason?.name === "TimeoutError" ? "engine_timeout" : "stopped" };
      if (bridgeFailed) return { ...state, text: "", error: "dsh_mcp_unavailable" };
      if (code === 0 && state.complete && text) return { ...state, text, error: undefined };
      const error = state.error ?? (engine === "dsh" && /missing_credential|credential|api.?key/i.test(stderr)
        ? "dsh_credential_required" : engine + "_failed");
      return { ...state, text, error };
    } finally {
      signal.removeEventListener("abort", cancel);
      clearTimeout(timer);
      lines.close();
      diagnostics?.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
