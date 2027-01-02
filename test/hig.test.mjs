import test from "node:test";
import assert from "node:assert/strict";
import { checkCss, checkScript } from "../scripts/hig.mjs";
import { switchMarkup } from "../scripts/render-components.mjs";
test("plugin gate rejects native dialogs, unscoped styling, unsafe confirmations and naked checkboxes", () => {
  for (const src of [
    'window.confirm("x")',
    'globalThis.prompt("x")',
    'alert("x")',
    '\x60<input type="checkbox">\x60',
    '\x60<button value="confirm">Delete</button>\x60',
  ])
    assert.ok(checkScript(src).length);
  assert.ok(checkScript("export function mount(){}", true).length);
  assert.equal(
    checkCss(".x{color:#123;font-size:11px;border-radius:4px}@media(max-width:520px){}", "demo").length,
    6,
  );
  assert.deepEqual(
    checkCss(
      '@scope ([data-loom-plugin="demo"]){@media(max-width:767px){.x{color:var(--text-muted)}}}',
      "demo",
    ),
    [],
  );
  assert.deepEqual(
    checkScript('usePluginStyles();\x60<label class="lm-check"><input type="checkbox"></label>\x60', true),
    [],
  );
});
test("shared switch escapes its label and respects disabled state", () => {
  const html = switchMarkup("<test>");
  assert.match(html, /&lt;test&gt;/);
  assert.match(html, /role="switch"/);
  assert.match(html, /disabled/);
});

test("plugin gate checks DOM builders, computed globals, media ranges and color fallbacks", () => {
  for (const script of [
    'window["confirm"]("delete")',
    'self.alert("x")',
    'field.setAttribute("type","checkbox")',
    'element("button",message("删除"),"lm-btn lm-btn-primary")',
  ])
    assert.ok(checkScript(script).length);
  assert.deepEqual(checkScript('element("button","删除","lm-btn lm-btn-destructive")'), []);
  const wrap = (css) => '@scope ([data-loom-plugin="demo"]){' + css + "}";
  assert.equal(
    checkCss(
      wrap(".a{background:var(--paper, orange);border-top-left-radius:1rem}@media(width<900px){}"),
      "demo",
    ).length,
    3,
  );
  assert.deepEqual(checkCss(wrap("@container(width<430px){.a{color:var(--label-red)}}"), "demo"), []);
});
