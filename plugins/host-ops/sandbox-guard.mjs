import { accessSync, constants, lstatSync, readFileSync } from "node:fs";

function verifySandbox({ roots, excluded, write, uid, gid }) {
  const decode = value => value.replace(/\\([0-7]{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8)));
  const mounts = new Map(readFileSync("/proc/self/mountinfo","utf8").trim().split("\n").map(line => {
    const parts = line.split(" "); return [decode(parts[4]),parts[5].split(",").includes("ro")];
  }));
  const status = readFileSync("/proc/self/status","utf8");
  const network = readFileSync("/proc/net/dev","utf8").split("\n").slice(2).filter(line=>line.trim());
  const fail = () => { throw new Error("sandbox_isolation_failed"); };
  if (process.getuid() !== uid || uid === 0 || process.getgid() !== gid ||
      !/^CapEff:\s*0+$/m.test(status) || !/^NoNewPrivs:\s*1$/m.test(status) ||
      mounts.get("/") !== true || mounts.get("/workspace") !== false ||
      network.some(line=>line.split(":")[0].trim()!=="lo")) fail();
  accessSync("/workspace",constants.W_OK|constants.X_OK);
  for (const root of roots) {
    if (mounts.get(root) !== !write || !lstatSync(root).isDirectory()) fail();
  }
  for (const [path, readOnly] of mounts) {
    const nested = roots.some(root=>path.startsWith(root+"/"));
    if (nested && !readOnly) fail();
  }
  for (const path of excluded) {
    if (mounts.get(path) !== true || !lstatSync(path).isDirectory()) fail();
  }
}
