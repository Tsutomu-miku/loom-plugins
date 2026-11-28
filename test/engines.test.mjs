import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { readCodexModels } from "../plugins/ai-engines/codex-models.mjs";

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
