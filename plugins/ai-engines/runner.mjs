import { interactiveCodex } from "./interactive-codex.mjs";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";

const envAllowlist = /^(?:PATH|HOME|SHELL|USER|LOGNAME|LANG|LC_[A-Z_]+|TERM|TZ|CODEX_HOME|DSH_HOME|OPENAI_(?:API_KEY|BASE_URL)|DEEPSEEK_(?:API_KEY|BASE_URL)|(?:HTTP|HTTPS|ALL|NO)_PROXY|(?:http|https|all|no)_proxy|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS)$/;
const toolNames = new Set(["invoke_action", "describe_action", "describe_actions", "batch_invoke", "catalog_list", "get_run", "list_runs"]);
const codexToolItems = new Set(["command_execution", "mcp_tool_call", "web_search", "file_change", "collab_tool_call", "image_view", "image_generation"]);
const itemPhases = new Map([["item.started", "start"], ["item.updated", "update"], ["item.completed", "end"]]);
const fqnPattern = /^[a-z0-9_-]+\.[a-z0-9_-]+$/;
const sessionId = /^[a-z0-9][a-z0-9-]{5,100}$/i;
const modelPattern = /^[a-zA-Z0-9._/-]{1,120}$/;
const dshBridgeId = "loom-runtime-mcp";
const workModes = new Set(["read-only", "workspace-write", "danger-full-access"]);
const webSearchModes = new Set(["disabled", "cached", "indexed", "live"]);
const workspaceTools = new Set(["tool-working-directory", "tool-bash", "tool-pwsh", "tool-jobs", "tool-fs", "tool-fs-search"]);
const webTools = new Set(["tool-web"]);
const dshServerId = id => id === "loom" ? dshBridgeId : "loom-runtime-mcp-" + Buffer.from(id).toString("hex");

function resolveWebSearch(value) {
  if (value === true) return "live";
  if (value === false || value === undefined || value === null) return "disabled";
  if (typeof value === "string" && webSearchModes.has(value)) return value;
  throw new Error("invalid_web_search");
}

export function engineEnvironment(env, directory) {
  return {
    ...Object.fromEntries(Object.entries(env).filter(([name]) => envAllowlist.test(name))),
    TMPDIR: directory, TMP: directory, TEMP: directory, NO_COLOR: "1",
  };
}

function codexArgs({ interactive, servers, nativeId, model, reasoningEffort, sandbox, webSearchMode = "disabled", attachments }) {
  const shellEnv = "shell_environment_policy.set={PATH=" + JSON.stringify(process.env.PATH ?? "") +
    ",HOME=" + JSON.stringify(process.env.HOME ?? "") + "}";
  const args = interactive ? ["app-server", "--listen", "stdio://",
    "-c", "features.shell_tool=true", "-c", "features.unified_exec=true", "-c", "features.hooks=false",
    "-c", "features.multi_agent_v2=false", "-c", "web_search=" + JSON.stringify(webSearchMode),
    "-c", 'shell_environment_policy.inherit="none"',
    "-c", shellEnv,
  ] : ["exec", "--json", "--sandbox", sandbox, "--skip-git-repo-check", "--ignore-user-config",
    "--web-search", webSearchMode,
    "-c", 'approval_policy="never"',
    "-c", "features.skill_search=false", "-c", "features.multi_agent_v2=false",
    "-c", 'shell_environment_policy.inherit="none"',
  ];
  if (!interactive) {
    if (sandbox === "read-only") args.push("-c", "features.shell_tool=false", "-c", "features.unified_exec=false");
    else args.push("-c", "features.shell_tool=true", "-c", "features.unified_exec=true", "-c", shellEnv);
  }
  for (const [id, server] of servers) {
    const key = "mcp_servers." + id;
    args.push("-c", key + ".command=" + JSON.stringify(server.command),
      "-c", key + ".args=" + JSON.stringify(server.args),
      "-c", key + ".env_vars=" + JSON.stringify(Object.keys(server.env ?? {})));
    if (server.required) args.push("-c", key + ".required=true");
    for (const tool of server.approveTools ?? []) {
      args.push("-c", `${key}.tools.${tool}.approval_mode="approve"`);
    }
  }
  if (interactive) return args;
  if (nativeId) args.push("resume", "--json");
  for (const file of attachments) if (file.inline) args.push("--image", file.path);
  if (model) args.push("--model", model);
  if (reasoningEffort && /^[a-z0-9_-]{1,32}$/.test(reasoningEffort)) args.push("-c", "model_reasoning_effort=" + JSON.stringify(reasoningEffort));
  if (nativeId) args.push(nativeId);
  return [...args, "-"];
}

function dshArgs({ servers, nativeId, model, directory, sandbox, webSearchMode = "disabled", disabled = [] }) {
  const allowWeb = webSearchMode !== "disabled";
  const patch = disabled
    .filter(id => (sandbox === "read-only" || !workspaceTools.has(id)) && (!allowWeb || !webTools.has(id)))
    .map(id => ({ id, disabled: true }));
  if (model) {
    const [prefix, ...name] = model.split("/");
    if (!name.length) throw new Error("invalid_dsh_model");
    patch.push({ id: "agent-default-model", config: {
      provider: prefix, model: name.join("/"),
    } });
  }
  if (servers.size) {
    // A patch by ID only changes existing rows. The headless profile has no Loom server.
    patch.push({ insert: [...servers].map(([id, server]) => ({
      id: dshServerId(id), name: "@deepseek-ai/dsh-mcp-client", config: {
        serverName: id, transport: "stdio", command: server.command, args: server.args,
        env: server.env ?? {}, startupTimeoutMs: 10000, failOnStartupError: !!server.required,
      },
    })) });
  }
  const file = join(directory, "runtime.json");
  writeFileSync(file, JSON.stringify(patch), { mode: 0o600, flag: "wx" });
  const args = ["--profile", "headless", "--patch", file, "--json", "--permission-mode", sandbox, "--approval-policy", "never"];
  if (nativeId) args.push("--session-id", nativeId);
  return [...args, "-"];
}

function parseJson(value) {
  if (value && typeof value === "object") return value;
  if (typeof value !== "string" || value.length > 2_000_000) return undefined;
  try { return JSON.parse(value); } catch { return undefined; }
}

export function createOutputReader(engine, callbacks = {}, isResume = false) {
  if (typeof callbacks === "function") callbacks = { onProgress: callbacks };
  const state = { text: "", model: undefined, nativeId: null, tools: [], complete: false, error: undefined };
  const calls = new Map();
  function report(name, ...args) {
    try { callbacks[name]?.(...args); } catch { /* Do not interrupt a run when an observer disconnects. */ }
  }
  function session(id) {
    if (!sessionId.test(id ?? "")) return;
    state.nativeId = id;
    report("onSession", id);
  }
  function usage(data, scope) {
    const tokens = data?.total_tokens ?? data?.totalTokens ?? (data?.input_tokens ?? 0) + (data?.output_tokens ?? 0);
    if (Number.isSafeInteger(tokens) && tokens > 0) report("onUsage", tokens, scope);
  }
  function progress(id, tool, phase, status) {
    if (typeof tool !== "string" || !tool || typeof id !== "string" || !id) return;
    report("onProgress", { id, tool, phase, status });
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
      if (event.type === "thread.started") session(event.thread_id);
      if (event.type === "turn.started") report("onEvent", "status", "Codex accepted the task");
      if (event.type === "turn.completed") { state.complete = true; usage(event.usage, isResume ? "session" : "run"); }
      if (event.type === "item.updated" && item?.type === "agent_message") report("onPreview", String(item.text ?? ""));
      if (event.type === "item.completed" && item?.type === "agent_message") {
        state.text = String(item.text ?? ""); report("onEvent", "output", state.text);
      }
      if (event.type === "item.started" && item?.type === "command_execution") report("onEvent", "command", String(item.command ?? ""));
      const phase = itemPhases.get(event.type);
      if (phase && codexToolItems.has(item?.type)) {
        const tool = item.type === "mcp_tool_call" ? item.tool : item.type;
        let status;
        if (phase === "end") {
          const value = item.result?.structuredContent ?? item.result?.structured_content ??
            item.result?.content?.find(block => block.type === "text")?.text;
          if (item.type === "mcp_tool_call" && item.server === "loom") action(tool, parseJson(item.arguments), value);
          status = toolStatus(value, item.error || item.status === "failed");
        }
        progress(item.id, tool, phase, status);
      }
      if (event.type === "turn.failed" || event.type === "error") {
        const message = event.error?.message ?? event.message ?? "";
        state.error = /authenticat|unauthoriz|401|login/i.test(message) ? "codex_authentication_required" :
          /sandbox|namespace/i.test(message) ? "codex_sandbox_unavailable" : "codex_failed";
      }
      return;
    }
    if (event.type === "session") session(event.sessionId);
    if (event.type === "delta" && typeof event.text === "string") report("onPreview", event.text);
    if (event.type === "status" && typeof event.phase === "string") report("onEvent", "status", event.phase);
    if (event.type === "usage") usage(event.usage ?? event, event.scope === "session" ? "session" : "run");
    if (event.type === "final") {
      state.text = String(event.text ?? ""); state.complete = event.reason?.kind !== "error";
      if (state.complete) report("onEvent", "output", state.text);
    }
    if (typeof event.model === "string" && modelPattern.test(event.model)) state.model = event.model;
    if (event.type === "error") state.error = /credential|api.?key/i.test(JSON.stringify(event)) ? "dsh_credential_required" : "dsh_failed";
    if (event.type === "tool_call" && typeof event.callId === "string" && typeof event.tool === "string") {
      if (calls.size < 200) calls.set(event.callId, event);
      progress(event.callId, event.tool.replace(/^mcp__loom__/, ""), "start");
    }
    if (event.type === "tool_result" && typeof event.callId === "string") {
      const call = calls.get(event.callId);
      calls.delete(event.callId);
      const tool = call?.tool ?? "tool";
      if (tool.startsWith("mcp__loom__")) action(tool.slice(11), parseJson(call.input), event.result);
      progress(event.callId, tool.replace(/^mcp__loom__/, ""), "end", toolStatus(event.result, event.isError));
    }
  }
  return { state, read };
}

export async function runEngine({ root, workdir, engine, binary = engine, prompt, nativeId, model, reasoningEffort, disabled, bridge,
  sandbox = "read-only", webSearch = false, mcpServers = {}, attachments = [], signal, callbacks, onProgress, launch = spawn }) {
  if (nativeId && !sessionId.test(nativeId)) throw new Error("invalid_engine_session");
  if (model && !modelPattern.test(model)) throw new Error("invalid_model");
  if (!workModes.has(sandbox)) throw new Error("invalid_engine_sandbox");
  const webSearchMode = resolveWebSearch(webSearch);
  if (attachments.length > 16 || attachments.some(file => !isAbsolute(file.path) || (file.inline && engine !== "codex")))
    throw new Error("invalid_engine_attachments");
  const servers = new Map(Object.entries(mcpServers));
  if (servers.size > 8 || servers.has("loom") || [...servers].some(([id, server]) =>
    !/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(id) || !server.command || !Array.isArray(server.args) ||
    Object.keys(server.env ?? {}).some(key => !/^[A-Z_][A-Z0-9_]*$/i.test(key)) ||
    server.approveTools?.some(tool => !/^[a-zA-Z0-9_-]+$/.test(tool)))) throw new Error("invalid_engine_mcp");
  if (bridge) servers.set("loom", { ...bridge, required: true, approveTools: [...toolNames] });
  signal.throwIfAborted();
  mkdirSync(workdir, { recursive: true, mode: 0o700 });
  const directory = mkdtempSync(join(root, "engine-"));
  try {
    const env = engineEnvironment(process.env, directory);
    const interactive = engine === "codex" && sandbox === "read-only" && typeof callbacks?.onCommandApproval === "function";
    const options = { interactive, servers, nativeId, model, reasoningEffort, disabled, directory, sandbox, webSearchMode, attachments };
    let args;
    if (engine === "codex") {
      for (const { env: variables } of servers.values()) for (const [key, value] of Object.entries(variables ?? {})) {
        if (Object.hasOwn(env, key) && env[key] !== value) throw new Error("engine_mcp_env_conflict");
        env[key] = value;
      }
      args = codexArgs(options);
    } else {
      args = dshArgs(options);
    }

    const child = launch(binary, args, { cwd: workdir, env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32" });
    const { state, read } = createOutputReader(engine, callbacks ?? onProgress, !!nativeId);
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    let stderr = "", timer, grace;
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-8192); });
    let diagnostics, bridgeFailed = false;
    if (engine === "dsh" && servers.size) {
      diagnostics = createInterface({ input: child.stderr, crlfDelay: Infinity });
      diagnostics.on("line", line => {
        if ([...servers].some(([id, server]) => server.required && line.trimStart().startsWith(
          dshServerId(id) + " (@deepseek-ai/dsh-mcp-client):"))) bridgeFailed = true;
      });
    }
    if (!interactive) lines.on("line", read);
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
      const files = attachments.map(({ path, name, mime }) => JSON.stringify({ path, name, mime })).join("\n");
      if (interactive) interactiveCodex({ child, lines, read, signal, attachments, prompt: files ? prompt+"\n\nLocal attachments:\n"+files : prompt, cwd: workdir, nativeId, model,
        approve: callbacks.onCommandApproval, stop() {
          grace = setTimeout(cancel, 1500).unref();
        } });
      else child.stdin.end(files ? `${prompt}\n\nLocal attachments:\n${files}` : prompt);
      const code = await exit;
      const text = state.text.replace(/\bloom_mcp_[a-f0-9]{64}\b/g, "[REDACTED]").trim().slice(0, 16000);
      if (signal.aborted) return { ...state, text, error: signal.reason?.name === "TimeoutError" ? "engine_timeout" : "stopped" };
      if (bridgeFailed) return { ...state, text: "", error: "dsh_mcp_unavailable" };
      if ((code === 0 || interactive) && state.complete && text) return { ...state, text, error: undefined };
      const error = state.error ?? (engine === "dsh" && /missing_credential|credential|api.?key/i.test(stderr)
        ? "dsh_credential_required" : engine + "_failed");
      return { ...state, text, error };
    } finally {
      signal.removeEventListener("abort", cancel);
      clearTimeout(timer);
      clearTimeout(grace);
      lines.close();
      diagnostics?.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
