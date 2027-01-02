import { createHash } from "node:crypto";
import { ensure, idOK, label } from "./mikan.mjs";

import { deliveryService, feedLanguage, sameGroups } from "./delivery.mjs";

// Bulk sync is preview-first. Recompute against both sources on confirmation;
// a retry after partial success proposes only the remaining operations.
export function syncService({ ctx, store, net, info, search, subscribe, waitForDelivery }) {
  const kv = ctx.kv;
  let busy = false,
    idle = Promise.resolve(),
    worker = false;
  const state = (name) => {
    const x = kv.get(name);
    return x?.expired ? "expired" : x ? "connected" : "offline";
  };
  const status = () => ({
    mikanUser: kv.get("mikan")?.user,
    bangumiId: kv.get("bangumi")?.id,
    mikan: state("mikan"),
    bangumi: state("bangumi"),
  });
  async function exclusive(run, background = false) {
    if (background) while (busy) await idle;
    ensure(!busy, "账号同步进行中，请稍后重试");
    busy = true;
    worker = background;
    let release;
    idle = new Promise((resolve) => {
      release = resolve;
    });
    try {
      return await run();
    } finally {
      busy = false;
      worker = false;
      release();
    }
  }
  async function readRemote(only, { scope, preview = false } = {}) {
    const remote = new Map(),
      byShow = new Map();
    for (const row of await net.subscriptions()) {
      const id = row.bangumiId;
      ensure(idOK(id));
      if ((only !== undefined && only !== id) || (scope && !scope.has(id))) continue;
      if (!remote.has(id)) {
        remote.set(id, { id, title: label(row.bangumiTitle), groups: [], languages: {} });
        byShow.set(id, []);
      }
      if (row.subtitleGroupId || row.subtitleGroupName) byShow.get(id).push(row);
    }
    // Keep the signed diff in remote order regardless of lookup completion order.
    // A preview can use an exact match from a recent catalog. Confirmation and
    // individual delivery still go through the normal detail freshness checks.
    async function resolveGroups([id, rows]) {
      if (!rows.length) return;
      const r = remote.get(id),
        key = "info:" + id;
      const match = (item, row) =>
        item.groups.filter((x) =>
          row.subtitleGroupId ? x.id === row.subtitleGroupId : x.name === row.subtitleGroupName,
        );
      let item = preview && Date.now() - store.stamp(key) < 7 * 86400000 && store.get(key);
      if (!item || rows.some((row) => match(item, row).length !== 1)) item = await info(id);
      for (const row of rows) {
        const matches = match(item, row);
        if (matches.length !== 1) {
          r.unknown = true;
          continue;
        }
        const group = matches[0].id;
        if (!r.groups.includes(group)) r.groups.push(group);
        if (Object.hasOwn(r.languages, group) && r.languages[group] !== row.language) r.unknown = true;
        r.languages[group] = row.language;
      }
    }
    const entries = [...byShow];
    for (let i = 0; i < entries.length; i += 3) {
      const batch = await Promise.allSettled(entries.slice(i, i + 3).map(resolveGroups));
      const failed = batch.find((x) => x.status === "rejected");
      if (failed) throw failed.reason;
    }
    return remote;
  }
  const delivery = deliveryService({ ctx, store, net, readRemote });
  async function mikan({ direction = "pull", revision, ids } = {}) {
    return exclusive(async () => {
      ensure(["pull", "push", "both", "chs"].includes(direction), "请选择同步方向");
      const simplify = direction === "chs";
      ensure(ids === undefined || simplify, "仅简中修正支持选择番剧");
      const blocked = new Set(store.blocked().map((x) => x.id));
      const scope = simplify
        ? new Set(store.subs().map((s) => s.id))
        : direction === "push"
          ? new Set([...blocked, ...store.subs().map((s) => s.id)])
          : undefined;
      const remote = await readRemote(undefined, { scope, preview: !revision }),
        changes = [],
        conflicts = [];
      for (const r of remote.values()) {
        const local = store.sub(r.id);
        if (r.unknown) {
          conflicts.push({ ...r, reason: "字幕组无法唯一匹配" });
          continue;
        }
        if (simplify) {
          if (!local || blocked.has(r.id)) continue;
          const wanted = delivery.target(local);
          if (!wanted.length || !sameGroups(wanted, r.groups)) {
            conflicts.push({ ...r, reason: "请先核对两端字幕组" });
            continue;
          }
          const groups = r.groups.filter((g) => r.languages[g] === "ALL");
          if (groups.length)
            changes.push({ ...r, groups, op: "chs", previous: r.groups, source: local.source });
          continue;
        }
        if (blocked.has(r.id)) {
          if (direction !== "pull") changes.push({ ...r, op: "remove" });
          continue;
        }
        if (!local) {
          if (direction !== "push") changes.push({ ...r, op: "import" });
          continue;
        }
        const groups = delivery.target(local);
        if (!sameGroups(groups, r.groups)) {
          if (!groups.length && direction === "push") {
            conflicts.push({ ...r, reason: "尚未选出中文字幕组" });
            continue;
          }
          if (direction === "both") conflicts.push({ ...r, reason: "两端字幕组不同，请单向同步" });
          else
            changes.push(
              direction === "pull"
                ? { ...r, op: "import" }
                : { ...local, groups, op: "replace", previous: r.groups },
            );
        }
      }
      if (!simplify && direction !== "pull")
        for (const s of store.subs())
          if (!remote.has(s.id)) {
            const groups = delivery.target(s);
            if (!groups.length) conflicts.push({ ...s, reason: "尚未选出中文字幕组" });
            else changes.push({ ...s, groups, op: "add" });
          }
      // A cold panel intent can exist before its group list has arrived.
      // Only offer a writable diff after validating the group against this show.
      for (const change of [...changes]) {
        if (!["add", "replace"].includes(change.op)) continue;
        const known = store.get("info:" + change.id)?.groups ?? [];
        if (change.groups.some((id) => !known.some((group) => group.id === id))) {
          changes.splice(changes.indexOf(change), 1);
          conflicts.push({ ...change, reason: "请先核实字幕组归属" });
        }
      }
      const hash = createHash("sha256")
        .update(JSON.stringify([direction, changes, conflicts, store.subs(), kv.get("mikan")?.token]))
        .digest("hex");
      if (!revision) {
        for (const change of changes) {
          const groups = store.get("info:" + change.id)?.groups ?? [];
          change.groupNames = change.groups.map(
            (id) => groups.find((x) => x.id === id)?.name || "未命名字幕组",
          );
        }
        return { changes, conflicts, revision: hash, direction };
      }
      ensure(hash === revision, "清单已变化，请重新预览");
      if (simplify) {
        ensure(
          Array.isArray(ids) &&
            ids.length &&
            ids.every(idOK) &&
            new Set(ids).size === ids.length &&
            ids.every((id) => changes.some((c) => c.id === id)),
          "请从预览中选择要改为简中的番剧",
        );
      }
      const selected = simplify ? changes.filter((c) => ids.includes(c.id)) : changes;
      const written = new Set();
      for (const change of selected) {
        const { id, groups, op } = change;
        if (op === "import") {
          await subscribe({ id, groups, wait: store.sub(id)?.wait }, "pull");
          store.follow({ ...store.sub(id), source: "蜜柑", languages: change.languages });
          continue;
        }
        // SubscribeBangumi updates language in place. Never unsubscribe for a language change.
        if (op === "remove" || op === "replace") await net.write(id, null, false);
        if (op === "remove") store.set("remove:" + id, null);
        else {
          for (const g of groups) await net.write(id, g, true, feedLanguage(change, g));
          written.add(id);
        }
      }
      // One paginated read for the batch, including the retained groups on a language edit.
      if (written.size) {
        const after = await readRemote(undefined, { scope: written, preview: true });
        for (const change of selected) {
          if (!written.has(change.id)) continue;
          const row = after.get(change.id);
          ensure(
            row &&
              !row.unknown &&
              sameGroups(simplify ? change.previous : change.groups, row.groups) &&
              change.groups.every((g) => row.languages[g] === feedLanguage(change, g)),
            "蜜柑未确认订阅或语言，请重新预览",
          );
          delivery.confirmed({ ...store.sub(change.id), languages: row.languages }, row.groups);
        }
      }
      return { applied: selected.length, conflicts };
    });
  }
  async function account({ op, ...input }) {
    const result = await exclusive(async () => {
      if (op === "login") await net.login(input);
      else if (op === "bind") await net.bind(input.token);
      else if (op === "logout" && ["mikan", "bangumi"].includes(input.name)) kv.delete(input.name);
      else if (op === "collections") return { items: await net.collections() };
      else if (op === "import") {
        ensure(idOK(input.subject) && label(input.keyword));
        const candidates = (await search({ keyword: input.keyword })).items;
        for (const match of candidates.slice(0, 12)) {
          if ((await info(match.id)).subject === input.subject) {
            return store.sub(match.id) ?? (await subscribe({ id: match.id }, "import"));
          }
        }
        ensure(false, "未找到对应的 Bangumi 条目，未导入");
      } else if (op === "collect") {
        ensure(store.sub(input.id), "请先追番");
        await net.collect((await info(input.id)).subject, input.type);
      } else ensure(false, "未知账号操作");
      return status();
    });
    return op === "import" && result?.id ? waitForDelivery(result.id) : result;
  }
  async function check() {
    if (busy || state("mikan") !== "connected" || Date.now() - store.stamp("authCheck") < 6 * 3600000) return;
    await exclusive(async () => {
      await net.subscriptions();
      store.set("authCheck", true);
    });
  }
  return {
    status,
    mikan,
    account,
    check,
    exclusive,
    delivery,
    assertWritable: () => ensure(!busy || worker, "账号操作进行中，请稍后再试"),
    assertIdle: () => ensure(!busy, "账号同步进行中，请稍后重试"),
  };
}
