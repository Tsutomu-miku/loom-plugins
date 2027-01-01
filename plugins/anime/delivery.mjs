// The consumer reads Mikan's account RSS. It sees group subscriptions, not
// individual episode choices. Never broaden a missing choice to "all groups".
import { randomUUID } from "node:crypto";
import { idOK, ensure } from "./mikan.mjs";

export const sameGroups = (a, b) => [...a].sort().join() === [...b].sort().join();

export function deliveryService({ ctx, store, net, readRemote }) {
  const auth = () => ctx.kv.get("mikan");
  function binding() {
    const session = auth();
    if (!session?.token) return null;
    if (!session.binding) {
      session.binding = randomUUID();
      ctx.kv.set("mikan", session);
    }
    return session.binding;
  }
  function target(sub) {
    if (sub.groups.length) return sub.groups;
    if (sub.delivery?.groups?.length) return sub.delivery.groups;
    const pick = store.picks(sub.id).findLast((x) => x.status !== "skipped");
    if (pick?.status !== "selected") return [];
    return idOK(pick?.groupId) ? [pick.groupId] : [];
  }
  function save(sub, state, message, groups = []) {
    const result = { ...sub, delivery: { state, message, groups } };
    store.follow(result);
    return result;
  }
  function confirmed(sub, groups) {
    const names = store.get("info:" + sub.id)?.groups ?? [];
    const suffix = groups.map((id) => names.find((g) => g.id === id)?.name ?? String(id)).join("、");
    return save(sub, "verified", "蜜柑已确认订阅" + (suffix ? " · " + suffix : ""), groups);
  }
  function pending(sub) {
    return ["waiting", "retry", "checking"].includes(sub.delivery?.state);
  }
  function start(sub) {
    store.set("binding:" + sub.id, binding());
    return save(sub, "waiting", "待同步蜜柑");
  }
  async function publish(sub) {
    const id = sub.id;
    const scope = store.get("binding:" + id);
    const account = binding();
    if (!account || scope !== account) {
      return save(sub, "manual", account ? "登录账号已变更，请手动同步" : "仅保存在 Loom，请登录后同步");
    }
    const groups = target(sub);
    if (!groups.length) return save(sub, "waiting", "待选出中文字幕组，再自动同步蜜柑");
    const checked = async () => {
      const row = (await readRemote(id)).get(id);
      if (!row) return;
      if (!row.unknown && sameGroups(row.groups, groups)) return confirmed(sub, groups);
      return save(sub, "conflict", "蜜柑已有不同字幕组，请核对同步差异", groups);
    };
    let sent = sub.delivery?.state === "checking";
    try {
      const found = await checked();
      if (found) return found;
      // A lost response can mean the write succeeded. Only read back on
      // subsequent ticks until a user explicitly requests another attempt.
      if (!sent) {
        ensure(scope === binding());
        save(sub, "checking", "蜜柑写入待核实", groups);
        sent = true;
        for (const group of groups) await net.write(id, group, true);
        const verified = await checked();
        if (verified) return verified;
      }
    } catch {
      if (!auth()?.token) return save(sub, "manual", "蜜柑登录失效，请重新登录并同步", groups);
    }
    return sent
      ? save(sub, "checking", "蜜柑写入待核实，将自动复查", groups)
      : save(sub, "retry", "暂时无法读取蜜柑，将自动重试", groups);
  }
  return { start, publish, target, pending, confirmed };
}
