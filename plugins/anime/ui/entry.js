import { usePluginStyles, confirmDialog } from "./generated-styles.js";
import { tabs, discover, following, groups, rules, accounts, results, btn, e } from "./views.js";
import { detail, releases } from "./detail.js";

export function mountPage(container, sdk) {
  usePluginStyles(container, sdk, "anime", import.meta.url);
  const root = document.createElement("div");
  container.append(root);
  root.className = "lm-page an-page";
  root.innerHTML = `<header class="an-line"><nav class="lm-tabs"></nav><form id="search"><input class="lm-input" aria-label="搜索番剧" name="keyword" placeholder="搜索番名、别名" required maxlength="80"><button aria-label="搜索">⌕</button></form></header><div role="status" hidden></div><div class="an-stack" id="anime-content"></div>`;
  const q = (selector) => root.querySelector(selector),
    main = q("#anime-content"),
    note = q("[role=status]");
  const s = { tab: 0, mode: 0, filter: 0 },
    api = (name, body = {}) => sdk.apiFetch("/" + name, { method: "POST", body });
  const life = new AbortController(),
    { signal } = life;
  let pending = false,
    toast,
    delay,
    previewId = 0,
    indexTimer;
  const images = new Map();
  const observer = new IntersectionObserver(
    (items) => {
      for (const { target, isIntersecting } of items)
        if (isIntersecting) {
          observer.unobserve(target);
          const key = target.dataset.cover;
          if (!images.has(key))
            images.set(
              key,
              sdk
                .apiResponse("/poster/" + key)
                .then((r) => r.blob())
                .catch(() => null),
            );
          images.get(key).then((blob) => {
            if (!blob) {
              images.delete(key);
              return;
            }
            if (!signal.aborted && target.isConnected) {
              const url = URL.createObjectURL(blob);
              target.onload = target.onerror = () => URL.revokeObjectURL(url);
              target.src = url;
            }
          });
          if (images.size > 18) images.delete(images.keys().next().value);
        }
    },
    { rootMargin: "80px" },
  );
  function tell(text, keep = false) {
    clearTimeout(toast);
    note.hidden = !text;
    note.textContent = text;
    if (!keep) toast = setTimeout(() => (note.hidden = true), 3600);
  }
  function run(fn) {
    if (pending || signal.aborted) return;
    pending = true;
    tell("");
    const busy = setTimeout(() => tell("正在读取…", true), 400);
    void Promise.resolve()
      .then(fn)
      .catch((error) => tell(error.message || "暂时无法连接", true))
      .finally(() => {
        clearTimeout(busy);
        pending = false;
        if (note.textContent === "正在读取…") tell("");
      });
  }
  function paint() {
    observer.disconnect();
    q("nav").innerHTML = tabs
      .map((v, i) => btn("tab:" + i, v, "lm-tab" + (s.tab === i ? " is-active" : "")))
      .join("");
    q("#search").hidden = !!s.detail;
    main.innerHTML = (s.detail ? detail : [discover, following, groups, rules, accounts][s.tab])(s);
    for (const img of main.querySelectorAll("[data-cover]")) observer.observe(img);
  }
  const catalog = async (opts) =>
    (s.catalog = await api("browse_season", opts ?? { year: s.catalog?.year, season: s.catalog?.season }));
  async function refresh() {
    await api("refresh");
    if (signal.aborted) return;
    clearInterval(indexTimer);
    let fetching = false;
    indexTimer = setInterval(async () => {
      if (fetching || pending) return;
      fetching = true;
      try {
        const status = await sdk.apiFetch("/status");
        if (!status.indexing) {
          clearInterval(indexTimer);
          if (s.detail) return;
          if (s.tab === 3) live(q("#rules"));
          if ([0, 2].includes(s.tab)) {
            await catalog();
            if (!s.detail && [0, 2].includes(s.tab)) paint();
          }
        }
      } catch {
        clearInterval(indexTimer);
      } finally {
        fetching = false;
      }
    }, 5000);
  }
  async function load(tab = s.tab) {
    s.status = await sdk.apiFetch("/status");
    if (tab === 0 || tab === 2) await catalog();
    if (tab === 1) s.list = await api("list_subscriptions");
    if (tab === 3) s.preview = await api("preview_bangumi_rules");
    s.tab = tab;
    s.detail = null;
    paint();
    if (s.status.mikan === "expired" || s.status.bangumi === "expired")
      tell("追番账号已过期，请到「账号与同步」重新登录", true);
  }
  async function open(id) {
    const data = await api("get_detail", { id });
    if (s.detail?.id !== data.id) {
      s.view = data.picks.length ? 0 : 2;
      s.ep = data.picks.at(-1)?.episode;
      s.group = data.groups[0]?.id;
    }
    s.detail = data;
    s.back = tabs[s.tab];
    paint();
    const bar = q(".an-eps");
    if (bar) bar.scrollLeft = (bar.querySelector(".an-active")?.offsetLeft ?? 0) - bar.offsetLeft;
    root.scrollIntoView({ block: "start" });
  }
  async function act(action) {
    const [key, arg] = action.split(":"),
      n = Number(arg),
      x = s.detail;
    if (key === "tab") {
      s.results = null;
      s.diff = null;
      return load(n);
    }
    if (key === "back") {
      if (s.results && x) for (const r of s.results) if (r.id === x.id) r.following = !!x.sub;
      return load();
    }
    if (key === "open") return open(n);
    if (key === "refresh") {
      await refresh();
      return tell("正在后台更新本季索引，已保存的规则不变");
    }
    if (key === "clear" || key === "latest") {
      s.results = null;
      s.mode = key === "latest" ? 1 : 0;
      s.filter = 0;
      q("#search").reset();
      return paint();
    }
    if (key === "mode" || key === "filter") {
      s[key] = n;
      return paint();
    }
    if (["view", "ep", "group"].includes(key)) {
      s[key] = n;
      if (key === "group") s.view = 1;
      const compare = q("#compare");
      compare.innerHTML = releases(s);
      compare.querySelector(".an-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
      return;
    }
    if (key === "follow") {
      const saved = await api("subscribe", { id: n });
      if (x) await open(n);
      else {
        for (const v of [...s.catalog.items, ...(s.results ?? [])]) if (v.id === n) v.following = true;
        paint();
      }
      return tell(saved.delivery?.message ?? "已在追");
    }
    if (key === "retry") {
      const saved = await api("retry", { id: n });
      await load(1);
      return tell(saved.delivery.message);
    }
    if (key === "unfollow") {
      if (
        !(await confirmDialog({
          root,
          title: "退订并防止自动复订",
          target: x.title,
          description: "蜜柑端保留到下次确认同步。",
          destructive: true,
          confirmLabel: "退订",
          signal,
        }))
      )
        return;
      await api("unsubscribe", { id: x.id });
      return open(x.id);
    }
    if (key === "lock") {
      await api("lock", { id: x.id, episode: n });
      return open(x.id);
    }
    if (key === "copy") {
      const value = x.rows.find((row) => row.id === n).magnet;
      try {
        await navigator.clipboard.writeText(value);
      } catch {
        const t = document.createElement("textarea");
        t.value = value;
        root.append(t);
        t.select();
        const ok = document.execCommand("copy");
        t.remove();
        if (!ok) return tell(value, true);
      }
      return tell("磁链已复制");
    }
    if (key === "logout") {
      await api("account", { op: key, name: arg });
      s.diff = s.collections = null;
      return load();
    }
    if (key === "sync") {
      s.diff = await api("sync_mikan", { direction: arg });
      return paint();
    }
    if (key === "apply") {
      const { revision, direction, changes } = s.diff;
      if (
        !(await confirmDialog({
          root,
          title: "应用已预览的同步差异",
          target: changes.length + " 项",
          destructive: changes.some((x) => ["remove", "replace"].includes(x.op)),
          confirmLabel: "确认同步",
          signal,
        }))
      )
        return;
      await api("sync_mikan", { direction, revision });
      s.diff = null;
      await load();
      return tell("同步完成");
    }
    if (key === "collections") {
      s.collections = (await api("account", { op: key })).items;
      return paint();
    }
    if (key === "import") {
      const row = s.collections[n];
      const saved = await api("account", { op: key, keyword: row.name, subject: row.id });
      return tell(saved.delivery?.message ?? "已在追");
    }
    if (key === "collect") {
      if (
        await confirmDialog({
          root,
          title: "同步到 Bangumi " + (n === 1 ? "想看" : "在看"),
          target: x.title,
          signal,
        })
      ) {
        await api("account", { op: key, id: x.id, type: n });
        tell("已同步收藏状态");
      }
    }
  }
  const values = (form) => Object.fromEntries(new FormData(form));
  function rule(form) {
    const data = values(form),
      split = (v) =>
        v
          .split(/[，,]/)
          .map((x) => x.trim())
          .filter(Boolean);
    return {
      enabled: !!data.enabled,
      minScore: +data.minScore,
      minVotes: +data.minVotes,
      wait: +data.wait,
      excludeTypes: split(data.excludeTypes),
      excludeTags: split(data.excludeTags),
    };
  }
  function live(form) {
    clearTimeout(delay);
    const seq = ++previewId;
    delay = setTimeout(async () => {
      if (!form?.isConnected || !form.checkValidity()) return;
      try {
        const data = await api("preview_bangumi_rules", rule(form));
        if (seq === previewId && form.isConnected) q("#matches").innerHTML = results(data);
      } catch {
        tell("预览不可用，请稍后重试");
      }
    }, 260);
  }
  async function submit(form) {
    const data = values(form);
    if (form.id === "search") {
      const result = await api("search", data);
      if (!s.catalog) await catalog();
      s.tab = 0;
      s.results = result.items;
      s.keyword = data.keyword;
      return paint();
    }
    if (form.id === "rules") {
      await api("configure_bangumi_rules", rule(form));
      await load();
      return tell("已保存追番规则");
    }
    if (form.id === "prefs") {
      const saved = await api("subscribe", {
        id: s.detail.id,
        groups: data.groups === "keep" ? s.detail.sub.groups : data.groups ? [+data.groups] : [],
        wait: data.wait === "" ? null : +data.wait,
      });
      await open(s.detail.id);
      return tell(saved.delivery?.message ?? "已保存偏好");
    }
    form.reset();
    await api("account", { op: form.id, ...data });
    s.diff = null;
    await load();
    tell("已连接");
  }
  root.onclick = (evt) => {
    const item = evt.target.closest("[data-act]");
    if (item) run(() => act(item.dataset.act));
  };
  root.onchange = (evt) => {
    if (evt.target.name === "season")
      run(async () => {
        const [year, season] = evt.target.value.split("-");
        await catalog({ year: +year, season });
        paint();
      });
  };
  root.onsubmit = (evt) => {
    evt.preventDefault();
    run(() => submit(evt.target));
  };
  root.oninput = (evt) => {
    if (evt.target.form?.id === "rules") live(evt.target.form);
  };
  run(async () => {
    await load();
    if (s.catalog.items.some((x) => x.updated && x.cn === undefined)) await refresh();
  });
  return () => {
    life.abort();
    clearInterval(indexTimer);
    clearTimeout(toast);
    clearTimeout(delay);
    observer.disconnect();
    root.remove();
  };
}
