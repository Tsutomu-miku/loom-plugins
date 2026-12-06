import { spawn } from "node:child_process";

const secretPatterns = [
  /-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/g,
  /\b(?:bearer|basic)\s+[^\s,;]+/gi,
  /\b[\w.-]*(?:token|password|passwd|secret|cookie|api[-_]?key|credential|authorization)[\w.-]*\b\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi,
  /\b(?:loom_mcp_[\w-]+|github_pat_[\w]+|gh[pousr]_[\w]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/gi,
  /\b[a-z][\w+.-]*:\/\/[^\s/@]+@/gi,
];

export function redact(value) {
  for (const pattern of secretPatterns) value = value.replace(pattern, "[REDACTED]");
  return value.replace(/\x1b\[[0-?]*[ -/]*[@-~]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

export const validTarget = value => /^(?:[\w][\w.-]*@)?(?:[a-zA-Z0-9][\w.-]*|\[[\da-fA-F:]+\])$/.test(value);
export const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const sshOptions = ["-o","BatchMode=yes","-o","StrictHostKeyChecking=yes","-o","ConnectTimeout=8",
  "-o","ControlMaster=no","-o","ControlPath=none","-o","ClearAllForwardings=yes","--"];

export function remoteProbe(target, script, options) {
  if (!validTarget(target)) throw new Error("invalid_settings");
  return launchProcess("ssh",[...sshOptions,target,script],options);
}

export function launch(settings, args, options) {
  const binary = settings.docker_bin || "docker";
  return settings.commandMode === "ssh"
    ? remoteProbe(settings.sshTarget,[binary,...args].map(quote).join(" "),options)
    : launchProcess(binary,args,options);
}

export function launchProcess(file,args,{signal,stdin="",cap=128*1024}={}) {
  const child = spawn(file,args,{signal,stdio:["pipe","pipe","pipe"]});
  const streams = [[], []];
  let length = 0, truncated = false, problem;
  for (const [index, pipe] of [child.stdout, child.stderr].entries()) {
    pipe.on("data", chunk => {
      const part = chunk.subarray(0, cap - length);
      if (part.length) streams[index].push(part);
      length += part.length;
      truncated ||= part.length !== chunk.length;
    });
  }
  child.stdin.on("error", () => {});
  child.on("error", error => { problem = error; });
  child.stdin.end(stdin);
  return new Promise(resolve => {
    child.on("close", exitCode => {
      const [stdout, stderr] = streams.map(parts => Buffer.concat(parts).toString("utf8"));
      resolve({ ok: exitCode === 0 && !problem, exitCode, stdout, stderr, truncated });
    });
  });
}

export function preview(result) {
  const encoded = Buffer.from(redact([result.stdout, result.stderr].filter(Boolean).join("\n")));
  const limit = 64 * 1024;
  return {
    ok: result.ok, exitCode: result.exitCode,
    output: new TextDecoder().decode(encoded.subarray(0, limit), { stream: true }),
    truncated: result.truncated || encoded.length > limit,
  };
}
