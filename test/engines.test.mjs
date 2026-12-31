import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readCodexModels } from "../plugins/ai-engines/codex-models.mjs";
import { createOutputReader, runEngine } from "../plugins/ai-engines/runner.mjs";

test("engine readers report tool activity without adding native tools to Loom action history", () => {
  const phases = [];
  const onProgress = ({ id, tool, phase }) => phases.push([id, tool, phase]);
  const codex = createOutputReader("codex", { onProgress });
  for (const type of ["item.started", "item.updated", "item.completed"]) {
    codex.read(JSON.stringify({ type, item: { id: "command", type: "command_execution", command: "echo fixture" } }));
  }
  codex.read(JSON.stringify({ type: "item.started", item: { type: "mcp_tool_call", server: "loom", id: "managed", tool: "catalog_list" } }));
  codex.read(JSON.stringify({ type: "item.completed", item: { type: "mcp_tool_call", server: "loom", id: "managed", tool: "catalog_list" } }));
  const dsh = createOutputReader("dsh", { onProgress });
  dsh.read(JSON.stringify({ type: "tool_call", callId: "dsh", tool: "read_file" }));
  dsh.read(JSON.stringify({ type: "tool_result", callId: "dsh" }));
  assert.deepEqual(phases, [
    ["command", "command_execution", "start"], ["command", "command_execution", "update"], ["command", "command_execution", "end"],
    ["managed", "catalog_list", "start"], ["managed", "catalog_list", "end"],
    ["dsh", "read_file", "start"], ["dsh", "read_file", "end"],
  ]);
  assert.deepEqual(codex.state.tools.map(item => item.tool), ["catalog_list"]);
  assert.deepEqual(dsh.state.tools, []);
});

test("Codex app-server pagination keeps real model names and effort options", async () => {
  const models = await readCodexModels(process.cwd(), (binary, args, options) => {
    assert.equal(binary, "codex");
    assert.deepEqual(args, ["app-server", "--listen", "stdio://"]);
    return spawn(process.execPath, ["-e", [
      'const lines=require("node:readline").createInterface({input:process.stdin});',
      'lines.on("line",line=>{const m=JSON.parse(line);if(m.method==="initialized")return;',
      'const result=m.method==="initialize"?{}:m.params.cursor?{data:[{model:"beta"}]}:',
      '{nextCursor:"page2",data:[{model:"alpha",displayName:"Alpha",supportedReasoningEfforts:[{reasoningEffort:"high"}]},{model:"hidden",hidden:true}]};',
      'console.log(JSON.stringify({id:m.id,result}));});',
    ].join("\n")], options);
  });
  assert.deepEqual(models.map(item => item.id), ["alpha", "beta"]);
  assert.deepEqual(models[0].efforts, [{ id: "high", name: "high" }]);
});

test("DSH inserts the Loom MCP into headless and reports a failed mount", async t => {
  const root = mkdtempSync(join(tmpdir(), "loom-dsh-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bridge = { command: "node", args: ["loom", "mcp"], env: { LOOM_TOKEN: "fixture" } };
  const result = await runEngine({
    root, workdir: join(root, "sandbox"), engine: "dsh", prompt: "Use Loom",
    bridge, disabled: ["tool-bash"], signal: AbortSignal.timeout(5000),
    launch(binary, args, options) {
      assert.equal(binary, "dsh");
      assert.equal(args[args.indexOf("--permission-mode") + 1], "read-only");
      const patch = JSON.parse(readFileSync(args[args.indexOf("--patch") + 1], "utf8"));
      assert.deepEqual(patch, [{ id: "tool-bash", disabled: true }, {
        insert: [{ id: "loom-runtime-mcp", name: "@deepseek-ai/dsh-mcp-client", config: {
          serverName: "loom", transport: "stdio", ...bridge, startupTimeoutMs: 10000, failOnStartupError: true,
        } }],
      }]);
      return spawn(process.execPath, ["-e", [
        'console.error("loom-runtime-mcp (@deepseek-ai/dsh-mcp-client): initial connection failed");',
        'console.log(JSON.stringify({ type: "final", text: "I cannot see the tools" }));',
      ].join("\n")], options);
    },
  });
  assert.equal(result.error, "dsh_mcp_unavailable");
  assert.equal(result.text, "");
});

test("the workspace runner passes sandbox modes, scoped MCP and attachments, and emits run events", async t => {
  const root = mkdtempSync(join(tmpdir(), "loom-engine-workspace-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workdir = join(root, "checkout"), image = join(root, "fixture.png");
  const mcpServers = { board: { command: "node", args: ["board.mjs"], env: { BOARD_TOKEN: "fixture-credential" },
    required: true, approveTools: ["board_set_outcome"] } };
  const seen = [];
  const callbacks = { onSession: id => seen.push(id), onPreview: text => seen.push(text),
    onEvent: (kind, detail) => seen.push([kind, detail]), onUsage: (tokens, scope) => seen.push([tokens, scope]) };
  for (const engine of ["codex", "dsh"]) {
    const result = await runEngine({ engine, root, workdir, prompt: "Review this fixture", mcpServers,
      sandbox: engine === "dsh" ? "workspace-write" : "danger-full-access", callbacks, signal: AbortSignal.timeout(6000),
      attachments: [{ path: image, inline: engine === "codex", name: "fixture.png" }], disabled: ["tool-bash", "tool-agent-team"],
      launch(binary, args, options) {
        assert.equal(binary, engine);
        assert.equal(workdir, options.cwd);
        if (engine === "codex") {
          assert.equal(args[0], "exec");
          assert.equal(args[args.indexOf("--sandbox") + 1], "danger-full-access");
          assert.ok(args.includes('approval_policy="never"'));
          assert.ok(args.includes("features.shell_tool=true"));
          assert.ok(args.includes("features.unified_exec=true"));
          assert.ok(!args.includes("features.shell_tool=false"));
          assert.ok(args.includes('shell_environment_policy.inherit="none"'));
          assert.ok(args.some(arg => arg.startsWith("shell_environment_policy.set={PATH=") && arg.includes(",HOME=")));
          assert.ok(args.includes('mcp_servers.board.tools.board_set_outcome.approval_mode="approve"'));
          assert.ok(!args.join(" ").includes(mcpServers.board.env.BOARD_TOKEN));
          assert.equal(args[args.indexOf("--image") + 1], image);
        } else {
          const patch = JSON.parse(readFileSync(args[args.indexOf("--patch") + 1], "utf8"));
          assert.equal(args[args.indexOf("--permission-mode") + 1], "workspace-write");
          assert.ok(!patch.some(row => row.id === "tool-bash"));
          assert.ok(patch.some(row => row.id === "tool-agent-team" && row.disabled));
          assert.equal(patch.find(row => row.insert).insert[0].config.serverName, "board");
        }
        const events = engine === "codex" ? [
          { type: "thread.started", thread_id: "session-fixture" },
          { type: "item.updated", item: { type: "agent_message", text: "Preview" } },
          { type: "item.completed", item: { type: "agent_message", text: "Done" } },
          { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 2 } },
        ] : [{ type: "final", text: "Done", model: "local/demo" }];
        return spawn(process.execPath, ["-e", `for (const item of ${JSON.stringify(events)}) console.log(JSON.stringify(item));`], options);
      },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.text, "Done");
    if (engine === "dsh") assert.equal(result.model, "local/demo");
  }
  assert.deepEqual(seen, ["session-fixture", "Preview", ["output", "Done"], [3, "run"], ["output", "Done"]]);
});

test("both new MCP tools are approved and tracked as individual round trips", async t => {
  const root = mkdtempSync(join(tmpdir(), "loom-batch-tools-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const names = ["describe_actions", "batch_invoke"], phases = [];
  const bridge = { command: "node", args: ["loom", "mcp"], env: { LOOM_TOKEN: "fixture" } };
  const result = await runEngine({ root, workdir: join(root, "sandbox"), engine: "codex",
    prompt: "Batch fixture", bridge, signal: AbortSignal.timeout(5000), callbacks: {
      onProgress: progress => phases.push([progress.tool, progress.phase]),
    }, launch(_binary, args, options) {
      for (const tool of names) assert.ok(args.includes('mcp_servers.loom.tools.' + tool + '.approval_mode="approve"'));
      const events = names.flatMap(tool => ["item.started", "item.completed"].map(type => ({ type,
        item: { id: tool, type: "mcp_tool_call", server: "loom", tool, result: { structuredContent: { results: [] } } },
      })));
      events.push({ type:"item.completed", item:{type:"agent_message",text:"Complete"} }, { type:"turn.completed" });
      return spawn(process.execPath, ["-e", "for(const row of " + JSON.stringify(events) + ")console.log(JSON.stringify(row))"], options);
    },
  });
  assert.deepEqual(result.tools.map(item => item.tool), names);
  assert.deepEqual(phases, names.flatMap(tool => [[tool,"start"],[tool,"end"]]));
});

test("webSearch enables Codex live search and DSH tool-web while defaulting to disabled", async t => {
  const root = mkdtempSync(join(tmpdir(), "loom-web-search-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workdir = join(root, "sandbox");
  for (const [webSearch, expectedCodex, dshDisabledWeb] of [[undefined, "disabled", true], [true, "live", false], ["cached", "cached", false]]) {
    await runEngine({ root, workdir, engine: "codex", prompt: "Search", webSearch, signal: AbortSignal.timeout(5000),
      launch(_binary, args, options) {
        assert.equal(args[args.indexOf("--web-search") + 1], expectedCodex);
        return spawn(process.execPath, ["-e", 'console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"ok"}}));console.log(JSON.stringify({type:"turn.completed"}));'], options);
      },
    });
    await runEngine({ root, workdir, engine: "dsh", prompt: "Search", webSearch, disabled: ["tool-bash", "tool-web"], signal: AbortSignal.timeout(5000),
      launch(_binary, args, options) {
        const patch = JSON.parse(readFileSync(args[args.indexOf("--patch") + 1], "utf8"));
        assert.equal(patch.some(row => row.id === "tool-bash" && row.disabled), true);
        assert.equal(patch.some(row => row.id === "tool-web" && row.disabled), dshDisabledWeb);
        return spawn(process.execPath, ["-e", 'console.log(JSON.stringify({type:"final",text:"ok"}));'], options);
      },
    });
  }
  await assert.rejects(() => runEngine({ root, workdir, engine: "codex", prompt: "Bad", webSearch: "invalid", signal: AbortSignal.timeout(5000) }), /invalid_web_search/);
});
