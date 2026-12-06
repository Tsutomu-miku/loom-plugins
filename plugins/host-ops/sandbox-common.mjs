import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { preview } from "./commands.mjs";

export const defaultImage = "node:24-bookworm-slim";
export const sandboxPath = "/workspace";
export const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const shellEnv = ["PATH=/usr/local/bin:/usr/bin:/bin","HOME=/workspace","WORKSPACE=/workspace","LC_ALL=C"];

const runner = readFileSync(new URL("./runner-worker.mjs",import.meta.url),"utf8");
const guard = readFileSync(new URL("./sandbox-guard.mjs",import.meta.url),"utf8");

export function workspaceName(value = "default") {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(value)) throw new Error("invalid_workspace");
  return value;
}

export function execution(input, write) {
  const cwd = input.cwd ?? sandboxPath;
  if (!posix.isAbsolute(cwd) || /[\u0000-\u001f\u007f]/.test(cwd)) throw new Error("invalid_working_directory");
  return { workspace:workspaceName(input.workspace),cwd,seconds:input.timeoutSeconds??(write?180:120) };
}

export function serialized() {
  let queue = Promise.resolve();
  return task => {
    const result = queue.then(task);
    queue = result.catch(()=>{});
    return result;
  };
}

export function script(settings, write, checkOnly = false, cwd) {
  const settingsJson = JSON.stringify({
    roots:settings.directories.map(row=>row.path),excluded:settings.excluded??[],write,uid:settings.uid,gid:settings.gid,
  });
  return [guard,"verifySandbox("+settingsJson+");",cwd?"process.chdir("+JSON.stringify(cwd)+");":"",
    checkOnly?"":runner].join("\n");
}

export function shellResult(reply, workspace) {
  const outcome = reply.ok&&!reply.truncated ? JSON.parse(reply.stdout) : reply;
  return {...preview(outcome),workspace,reportFiles:outcome.reports??[],
    ...(outcome.reportFilesTruncated&&{reportFilesTruncated:true})};
}
