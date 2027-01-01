import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const source = "packages/plugin-sdk/index.d.ts";
assert.equal(
  readFileSync(source, "utf8"),
  readFileSync(resolve(process.argv[2] ?? "../loom", source), "utf8"),
  "Sync @loom/plugin-sdk from the host before compiling plugins",
);
