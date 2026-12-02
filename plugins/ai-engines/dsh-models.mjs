import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const id = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;
const rowId = /^[a-z0-9-]+$/;

export function scopedDshConfig(text) {
  const rows = text.split(/(?=^- id: )/m);
  const scalar = (row, key) => {
    const value = new RegExp("^    " + key + ":\\s*(\\S+)\\s*$", "m").exec(row)?.[1]?.replace(/^["']|["']$/g, "");
    return value && id.test(value) ? value : undefined;
  };
  const models = new Map(), disabled = new Set();
  for (const row of rows) {
    const identifier = /^- id: ([a-z0-9-]+)\s*$/m.exec(row)?.[1];
    if (!identifier || !rowId.test(identifier)) continue;
    if (/^(?:tool-(?!executor-)|session-log-)/.test(identifier) || /^  name: ['"]?@deepseek-ai\/dsh-mcp-client['"]?\s*$/m.test(row))
      disabled.add(identifier);
    const model = scalar(row, "model"), provider = scalar(row, "provider");
    if (model && provider && (/^agent-.*model$/.test(identifier) || identifier === "llm-deepseek")) {
      const key = provider + "/" + model;
      models.set(key, { id: key, name: model, provider, isDefault: identifier === "agent-default-model" || models.get(key)?.isDefault === true });
    }
  }
  return { models: [...models.values()], disabled: [...disabled] };
}

export async function discoverDsh(workdir, env, signal, binary = "dsh") {
  try {
    const { stdout } = await run(binary, ["--profile", "headless", "--dump-config"], {
      cwd: workdir, env, signal, timeout: 10000, maxBuffer: 2 * 1024 * 1024,
    });
    const config = scopedDshConfig(stdout);
    if (!config.models.length) throw Error("Model unavailable");
    return config;
  } catch { throw Error("dsh_models_unavailable"); }
}

export async function cliVersion(binary, cwd, env) {
  try {
    const { stdout } = await run(binary, ["--version"], { cwd, env, timeout: 3000, maxBuffer: 2048 });
    return stdout.match(/\d+\.\d+\.\d+(?:[-.a-zA-Z0-9]+)?/)?.[0] ?? "installed";
  } catch { return undefined; }
}
