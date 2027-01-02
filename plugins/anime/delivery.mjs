// The consumer reads Mikan's account RSS. It sees group subscriptions, not
// individual episode choices. Never broaden a missing choice to "all groups".
import { randomUUID } from "node:crypto";
import { idOK, ensure } from "./mikan.mjs";

export const sameGroups = (a, b) => [...a].sort().join() === [...b].sort().join();

// Preserve an explicit traditional-only import. Never publish a new ALL feed.
export const feedLanguage = (sub, group) => (sub.languages?.[group] === "CHT" ? "CHT" : "CHS");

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
    const selected = store.picks(sub.id).filter((x) => x.status === "selected" && idOK(x.groupId));
    const previous = sub.delivery?.groups ?? [];
    if (sub.delivery?.state === "checking" && previous.length) return previous;
    const last = selected.at(-1);
    if (!previous.length) return last ? [last.groupId] : [];
    // Only upgrade a confirmed feed after two consecutive bilingual wins.
    // A single release or historical backfill must not switch an existing feed.
    const wins = selected.filter((x) => !x.historical && !x.locked).slice(-2);
    if (
      sub.delivery.state === "verified" &&
      wins.length === 2 &&
      wins[1].episode === wins[0].episode + 1 &&
      wins.every((x) => x.rank >= 3 && x.groupId === wins[0].groupId)
    ) {
      // A later bilingual release can replace *every* old episode winner.
      // Keep the confirmed rank so this doesn't erase the baseline.
      const old = selected.findLast((x) => previous.includes(x.groupId) && !x.locked);
      const rank = old?.rank ?? sub.delivery.rank;
      if (rank && rank < Math.min(...wins.map((x) => x.rank))) return [wins[0].groupId];
    }
    return previous;
  }
  function bound(id) {
    const account = binding();
    return !!account && store.get("binding:" + id) === account;
  }
  function save(sub, state, message, groups = [], extra = {}, account) {
    const result = { ...sub, delivery: { state, message, groups, ...extra } };
    store.follow(result, account);
    return result;
  }
  function confirmed(sub, groups) {
    const names = store.get("info:" + sub.id)?.groups ?? [];
    const suffix = groups.map((id) => names.find((g) => g.id === id)?.name ?? "未命名字幕组").join("、");
    const rank = store
      .picks(sub.id)
      .findLast((x) => x.status === "selected" && !x.locked && groups.includes(x.groupId))?.rank;
    return save(
      sub,
      "verified",
      "蜜柑已确认订阅" + (suffix ? " · " + suffix : ""),
      groups,
      { rank },
      binding(),
    );
  }
  function pending(sub) {
    return ["syncing", "waiting", "retry", "checking"].includes(sub.delivery?.state);
  }
  function start(sub, previous, groups = []) {
    return save(sub, "syncing", "已在追 · 正在同步蜜柑", groups, previous ? { previous } : {}, binding());
  }
  async function publish(sub) {
    const { id } = sub;
    if (!bound(id))
      return save(sub, "manual", binding() ? "登录账号已变更，请手动同步" : "仅保存在 Loom，请登录后同步");
    const groups = target(sub);
    const previous = sub.delivery?.previous;
    const carry = previous ? { previous } : {};
    if (!groups.length) return save(sub, "waiting", "待选出中文字幕组，再自动同步蜜柑", [], carry);
    const allowed = store.get("info:" + id)?.groups ?? [];
    if (!groups.every((id) => allowed.some((g) => g.id === id)))
      return save(sub, "conflict", "字幕组不属于这部番，请重新选择");
    const read = async () => (await readRemote(id)).get(id);
    const matches = (row) => row && !row.unknown && sameGroups(row.groups, groups);
    const conflict = () => save(sub, "conflict", "蜜柑已有不同字幕组，请核对同步差异", groups);
    const verify = (row) => {
      if (!groups.every((g) => row.languages[g] === feedLanguage(sub, g)))
        return save(sub, "conflict", "蜜柑订阅语言不符，请在账号与同步核对简中订阅", groups);
      return confirmed({ ...sub, languages: row.languages }, groups);
    };
    let sent = sub.delivery?.state === "checking";
    try {
      let row = await read();
      if (matches(row)) return verify(row);
      if (row) {
        if (!previous || row.unknown || !sameGroups(previous, row.groups)) return conflict();
        ensure(bound(id));
        if (!sub.delivery.removing) {
          save(sub, "checking", "正在核对旧字幕组", groups, { previous, removing: true });
          sent = true;
          await net.write(id, null, false);
          row = await read();
        }
        if (matches(row)) return verify(row);
        if (row && (row.unknown || !sameGroups(previous, row.groups))) return conflict();
        if (row) return save(sub, "checking", "旧组退订待核实", groups, { previous, removing: true });
        sent = false;
      } else if (sub.delivery?.removing) sent = false;
      if (!sent) {
        ensure(bound(id));
        save(sub, "checking", "蜜柑写入待核实", groups);
        sent = true;
        for (const group of groups) await net.write(id, group, true, feedLanguage(sub, group));
        row = await read();
        if (matches(row)) return verify(row);
        if (row) return conflict();
      }
    } catch {
      if (!auth()?.token) return save(sub, "manual", "蜜柑登录失效，请重新登录并同步", groups);
      if (store.sub(id)?.delivery.removing) return store.sub(id);
    }
    return sent
      ? save(sub, "checking", "蜜柑写入待核实，将自动复查", groups)
      : save(sub, "retry", "暂时无法读取蜜柑，将自动重试", groups, carry);
  }
  function drop(sub) {
    const previous = ["verified", "checking"].includes(sub.delivery?.state)
      ? sub.delivery.groups
      : (sub.delivery?.previous ?? sub.groups);
    const canRemove = binding() && (!store.get("binding:" + sub.id) || bound(sub.id)) && previous.length;
    const job = canRemove
      ? { state: "syncing", message: "正在同步蜜柑退订", previous }
      : { state: "manual", message: "本地已退订，蜜柑需核对差异" };
    store.unfollow(sub.id, sub.title, job, canRemove ? binding() : undefined);
    return { id: sub.id, blocked: true, delivery: job };
  }
  async function remove(id) {
    const job = store.get("remove:" + id);
    if (!job || !pending({ delivery: job }) || store.sub(id)) return;
    function update(state, message) {
      store.set("remove:" + id, { ...job, state, message });
    }
    if (!bound(id)) return update("manual", "登录已变更，请核对差异");
    try {
      const row = (await readRemote(id)).get(id);
      if (row) {
        if (row.unknown || !sameGroups(job.previous, row.groups))
          return update("conflict", "蜜柑订阅已变化，请核对差异");
        if (job.state === "checking") return;
        ensure(bound(id));
        update("checking", "蜜柑退订待核实");
        await net.write(id, null, false);
        if ((await readRemote(id)).has(id)) return;
      }
      update("verified", "蜜柑已确认退订");
    } catch {
      if (store.get("remove:" + id)?.state !== "checking") update("retry", "暂时无法读取蜜柑，将自动重试");
    }
  }
  return { start, publish, target, pending, confirmed, drop, remove, bound };
}
