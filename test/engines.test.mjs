import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readCodexModels } from "../plugins/ai-engines/codex-models.mjs";
import { runEngine } from "../plugins/ai-engines/runner.mjs";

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
