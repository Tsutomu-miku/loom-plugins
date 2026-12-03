import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { approvalText, weixinText } from "../plugins/loom-bot/ui/approval-text.js";
import { markdown } from "../plugins/loom-bot/ui/markdown.js";

test("Weixin hides raw run IDs and preserves ordinary fenced source on a long answer", () => {
  const id = "run_" + randomUUID();
  const legacy = "已申请\n\n待人工审批 / Pending approval\nconnectors.moviepilot_add_download · " + id;
  assert.equal(approvalText(legacy), "已申请");
  const snippet = "```\nconst my_value = 42;\n```";
  const body = "## **等待审批**\n名称 with_underscore " + id + "\n\n" + snippet + "\n\n" + "长".repeat(4000);
  const result = weixinText(body);
  assert.ok(result.length <= 4000);
  assert.ok(result.includes("\n\n" + snippet + "\n\n"));
  assert.ok(!result.includes(id) && !result.includes("**") && !result.includes("##"));
  assert.match(result, /with＿underscore/);
  const html = markdown("```sh\nprintf '<tag>'\n```", "复制");
  assert.match(html, /data-copy-code[^>]*>复制<\/button>/);
  assert.match(html, /<code>printf &#39;&lt;tag&gt;&#39;<\/code>/);
});
