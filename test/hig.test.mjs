import test from "node:test";
import assert from "node:assert/strict";
import {checkCss,checkScript} from "../scripts/hig.mjs";
import {pageHead,toggleSwitch} from "../src/ui/styles.js";
test("plugin gate rejects native dialogs, unscoped styling, unsafe confirmations and naked checkboxes",()=>{
  for(const src of ['window.confirm("x")','globalThis.prompt("x")','alert("x")','\x60<input type="checkbox">\x60','\x60<button value="confirm">Delete</button>\x60'])assert.ok(checkScript(src).length);
  assert.ok(checkScript("export function mount(){}",true).length);
  assert.equal(checkCss(".x{color:#123;font-size:11px;border-radius:4px}@media(max-width:520px){}", "demo").length,6);
  assert.deepEqual(checkCss('@scope ([data-loom-plugin="demo"]){@media(max-width:767px){.x{color:var(--text-muted)}}}',"demo"),[]);
  assert.deepEqual(checkScript('usePluginStyles();\x60<label class="lm-check"><input type="checkbox"></label>\x60',true),[]);
});
test("settings headings and switches escape text and respect embedding",()=>{
  assert.doesNotMatch(pageHead({title:"Plugin",embedded:true,actions:"ok"}),/<h1/);
  assert.match(pageHead({title:"<test>"}),/&lt;test&gt;/);
  assert.match(toggleSwitch({label:"disabled",disabled:true}),/role="switch"[^>]+disabled/);
});
