import {
  usePluginStyles,
  confirmDialog,
  keepTabPanel,
  playPluginMotion,
  pageHead,
  popoverMenu,
} from "./generated-styles.js";
import {
  tabs,
  discover,
  following,
  groups,
  rules,
  accounts,
  results,
  btn,
  e,
  skeleton,
  deliveryLabel,
  progress,
} from "./views.js";
import { icon } from "./icons.js";
import { detail, releases, deliveryText } from "./detail.js";

export function mountPage(container, sdk) {
  usePluginStyles(container, sdk, "anime", import.meta.url);
  const root = document.createElement("div");
  container.append(root);
  root.className = "lm-page an-page";
  root.innerHTML =
    pageHead({
      title: "追番",
      embedded: sdk.embedded,
      actions: `<nav class="lm-tabs" aria-label="追番导航"></nav><form id="search"><button aria-label="搜索">${icon("search")}</button><input class="lm-input" aria-label="搜索" name="keyword" placeholder="搜索番剧" maxlength="80"><button type="button" aria-label="清除搜索" data-act="reset" hidden>${icon("x")}</button></form>`,
    }) +
    `<div id="read-note" aria-live="polite" hidden></div><div class="an-feedback" role="status" hidden></div><div class="an-stack" id="anime-content"></div><div class="an-stack" id="show-detail" hidden></div>`;
  const q = (selector) => root.querySelector(selector),
    main = q("#anime-content"),
    note = q("[role=status]");
  const s = { tab: 0, mode: 0, filter: 0, scope: 0, sort: 0, query: "", kind: 0, limit: 50 },
    api = (name, body = {}) => sdk.apiFetch("/" + name, { method: "POST", body });
  const life = new AbortController(),
    { signal } = life;

  const pane = q("#show-detail"),
    status = q("#read-note"),
    search = q("#search"),
    scroll = root.closest(".stage") ?? document.scrollingElement;
  let toast,
    delay,
    previewId = 0,
    indexTimer,
    current,
    retry,
    origin,
    position = 0,
    dirty = false,
    indexing = false;
  const writes = new Map();
  const details = new Map();
  const images = new Map();
  const fetching = new Map(),
    menus = new Map();
  function attach(img, url, cached) {
    if (!img.isConnected || signal.aborted) return;
    img.onload = () => img.classList.add("loaded");
    img.onerror = () => img.removeAttribute("src");
    img.src = url;
    if (cached || (img.complete && img.naturalWidth)) img.classList.add("loaded");
  }
  async function poster(img) {
    const id = img.dataset.cover;
    if (images.has(id)) return attach(img, images.get(id), true);
    if (!fetching.has(id))
      fetching.set(
        id,
        sdk
          .apiResponse("/poster/" + id, undefined, signal)
          .then((r) => r.blob())
          .then((blob) => {
            if (signal.aborted) return;
            const url = URL.createObjectURL(blob);
            images.set(id, url);
            if (images.size > 120) {
              const oldest = images.keys().next().value;
              URL.revokeObjectURL(images.get(oldest));
              images.delete(oldest);
            }
            return url;
          })
          .catch(() => null)
          .finally(() => fetching.delete(id)),
      );
    const url = await fetching.get(id);
    if (url) attach(img, url, false);
  }
  const observer = new IntersectionObserver(
    (items) => {
      for (const { target, isIntersecting } of items)
        if (isIntersecting) {
          observer.unobserve(target);
          void poster(target);
        }
    },
    { rootMargin: "120px" },
  );
  function render(node, html, enter = false) {
    const replacement = node.cloneNode(false);
    replacement.innerHTML = html;
    const old = new Map([...node.querySelectorAll("img.loaded")].map((el) => [el.dataset.cover, el]));
    for (const img of replacement.querySelectorAll("img[data-cover]")) {
      const id = img.dataset.cover;
      if (old.has(id)) {
        img.replaceWith(old.get(id));
        old.delete(id);
      } else if (images.has(id)) {
        img.src = images.get(id);
        img.classList.add("loaded");
      }
    }
    node.after(replacement);
    const reuse = replacement.querySelector("img.loaded");
    keepTabPanel(node, replacement, enter && !reuse);
    if (enter && reuse)
      playPluginMotion(
        node,
        [
          { opacity: 0.91, transform: "translateY(4px)" },
          { opacity: 1, transform: "none" },
        ],
        "--dur-fast",
      );
  }
  function tell(text, keep = false) {
    clearTimeout(toast);
    note.hidden = !text;
    note.textContent = text;
    if (keep) note.insertAdjacentHTML("beforeend", btn("dismiss", "关闭", "an-link"));
    toast = setTimeout(() => (note.hidden = true), keep ? 6500 : 3000);
  }

  // Keep navigation mounted. Only the latest foreground read may change the visible page.
  q("nav").innerHTML = tabs.map((v, i) => btn("tab:" + i, v, "lm-tab")).join("");
  function select(tab) {
    s.tab = tab;
    for (const [i, button] of [...q("nav").children].entries()) {
      button.classList.toggle("is-active", tab === i);
      button.setAttribute("aria-current", tab === i ? "page" : "false");
    }
  }
  function resetRead() {
    current?.abort();
    current = null;
    retry = null;
    status.hidden = true;
    status.replaceChildren();
    search.removeAttribute("aria-busy");
  }
  async function read(label, work, apply, options = {}) {
    resetRead();
    const request = (current = new AbortController());
    const get = (name, body) =>
      sdk
        .apiResponse("/" + name, body ? { method: "POST", body } : undefined, request.signal)
        .then((r) => r.json());
    status.hidden = !options.cancel;
    status.classList.toggle("an-quiet", Boolean(options.quiet));
    status.innerHTML =
      '<span class="an-busy">' +
      e(label) +
      "</span>" +
      (options.cancel ? btn("cancel", "取消", "an-link") : "");
    if (options.search) search.setAttribute("aria-busy", "true");
    try {
      const data = await work(get);
      if (request.signal.aborted) return;
      apply(data);
      resetRead();
    } catch (error) {
      if (request.signal.aborted) return;
      status.classList.remove("an-quiet");
      search.removeAttribute("aria-busy");
      status.hidden = false;
      retry = () => read(label, work, apply, options);
      status.innerHTML =
        "<span>" +
        e(error.message || "暂时无法连接") +
        "</span>" +
        btn("try", "重试") +
        (options.cancel ? btn("cancel", "取消", "an-link") : "");
    }
  }
  function track() {
    for (const [node, dispose] of menus)
      if (!node.isConnected) {
        dispose();
        menus.delete(node);
      }
    for (const node of root.querySelectorAll(".an-menu"))
      if (!menus.has(node)) menus.set(node, popoverMenu(node));
    observer.disconnect();
    for (const img of root.querySelectorAll("[data-cover]:not([src])")) observer.observe(img);
    for (const id of watching.keys()) indicate(id, true);
    markBusy();
  }
  function indicate(id, active) {
    for (const b of main.querySelectorAll('.an-plus[data-act="open:' + id + '"]')) {
      b.classList.toggle("is-syncing", active);
      b.title = active ? "已在追，正在同步蜜柑" : "查看详情";
    }
  }
  function paint(enter = false) {
    render(main, [discover, following, groups, rules, accounts][s.tab](s), enter);
    track();
  }
  const season = () => ({ year: s.catalog?.year, season: s.catalog?.season });
  function leave() {
    resetRead();
    main.hidden = false;
    search.hidden = s.tab > 2;
    pane.hidden = true;
    pane.replaceChildren();
    s.detail = null;
    s.openId = null;
  }
  function load(tab = s.tab) {
    leave();
    select(tab);
    s.results = s.diff = null;
    s.collections = null;
    search.reset();
    s.query = "";
    q('[data-act="reset"]').hidden = true;
    search.hidden = tab > 2;
    search.elements.keyword.placeholder = ["搜索番剧", "搜索在追或字幕组", "搜索字幕组"][tab] || "搜索";
    ++previewId;
    const cached = ((tab === 0 || tab === 2) && s.catalog) || (tab === 1 && s.list && !dirty);
    if (cached) paint(true);
    else render(main, skeleton(tabs[tab]));
    return read(
      "更新" + tabs[tab] + "…",
      (get) =>
        Promise.all([
          get("status"),
          [
            () => get("browse_season", season()),
            () => get("following"),
            () => get("browse_season", season()),
            () => get("preview_bangumi_rules", {}),
            () => null,
          ][tab](),
        ]),
      ([state, data]) => {
        s.status = state;
        if (tab === 1) {
          s.list = data;
          dirty = false;
          for (const row of [...data.items, ...data.blocked]) watch(row, false);
        }
        if (tab === 3) s.preview = data;
        if (tab === 0 || tab === 2) {
          if (tab === 2) s.coverage = null;
          s.catalog = data;
        }
        paint(!cached);
        if (tab === 2) void loadCoverage();
        if (tab === 3 && state.indexing && !indexing) void refresh(true);
        if (state.mikan === "expired" || state.bangumi === "expired")
          tell("追番账号已过期，请到「账号与同步」重新登录", true);
        if (tab === 0 && !indexing && data.items.some((x) => x.updated && x.cn === undefined))
          void refresh().catch(() => tell("索引更新失败，可在字幕组重试"));
      },
      { quiet: cached },
    );
  }
  function known() {
    return [
      ...(s.results ?? []),
      ...(s.catalog?.items ?? []),
      ...(s.list?.items ?? []),
      ...(s.preview?.matches ?? []),
    ];
  }
  function open(id, button) {
    position = scroll.scrollTop;
    origin = button;
    s.openId = id;
    s.back = tabs[s.tab];
    main.hidden = search.hidden = true;
    pane.hidden = false;
    const cached = details.get(id);
    if (cached) showDetail(cached);
    else
      pane.innerHTML =
        "<div>" +
        btn("back", s.back, "an-link") +
        "</div>" +
        skeleton(
          "番剧详情",
          known().find((x) => x.id === id),
        );
    track();
    playPluginMotion(
      pane,
      [
        { opacity: 0.45, transform: "translateX(14px)" },
        { opacity: 1, transform: "none" },
      ],
      "--dur-base",
    );
    scroll.scrollTop = 0;
    pane.querySelector("button").focus({ preventScroll: true });
    return read(
      "加载发布记录与字幕组…",
      (get) => get("get_detail", { id }),
      (data) => {
        // A cached page can already have an edit, open version or new write.
        if (cached && details.get(id) !== cached) return;
        if (data.rows.length <= 300) details.set(id, data);
        else details.delete(id);
        if (details.size > 3) details.delete(details.keys().next().value);
        if (
          cached &&
          ((pane.contains(document.activeElement) &&
            document.activeElement !== pane.querySelector("button")) ||
            pane.querySelector("details[open]") ||
            s.limit > 50 ||
            scroll.scrollTop > 0)
        )
          return;
        showDetail(data);
      },
      { quiet: !!cached },
    );
    function showDetail(data) {
      s.view = data.picks.length ? 0 : 2;
      s.ep = data.picks.at(-1)?.episode;
      s.group = data.groups[0]?.id;
      s.limit = 50;
      s.detail = data;
      if (data.sub) watch(data.sub, false);
      const focused = document.activeElement === pane.querySelector("button");
      render(pane, detail(s));
      track();
      if (focused) pane.querySelector("button").focus({ preventScroll: true });
      const bar = q(".an-eps");
      if (bar) bar.scrollLeft = (bar.querySelector(".an-active")?.offsetLeft ?? 0) - bar.offsetLeft;
    }
  }
  function back() {
    leave();
    if (dirty && s.tab === 1) updateList();
    playPluginMotion(
      main,
      [
        { opacity: 0.55, transform: "translateX(-12px)" },
        { opacity: 1, transform: "none" },
      ],
      "--dur-base",
    );
    origin?.focus({ preventScroll: true });
    scroll.scrollTop = position;
    track();
  }
  // Poll only active deliveries. A lost acknowledgement remains visible for
  // later reconciliation by the scheduler, without keeping the browser busy.
  const watching = new Map();
  let pollTimer;
  function watch(row, notify = true) {
    if (!["syncing", "checking"].includes(row.delivery?.state) || signal.aborted) return;
    indicate(row.id, true);
    const existing = watching.get(row.id);
    watching.set(row.id, { notify: notify || existing?.notify, until: Date.now() + 60000 });
    if (!pollTimer) pollTimer = setTimeout(poll, 1200);
  }
  async function poll() {
    try {
      const snapshot = new Map(watching);
      const data = await sdk.apiFetch("/following");
      if (signal.aborted) return;
      for (const row of [...data.items, ...data.blocked]) {
        const job = snapshot.get(row.id);
        if (!job || watching.get(row.id) !== job) continue;
        const d = row.delivery;
        if (!d) continue;
        const done = !["syncing", "checking"].includes(d.state);
        if (done) {
          details.delete(row.id);
          watching.delete(row.id);
          indicate(row.id, false);
          if (job.notify) tell(d.message);
        }
        if (s.detail?.id === row.id && s.detail.sub) {
          s.detail.sub.delivery = d;
          q("[data-delivery]").textContent = deliveryText(s.detail);
          q("[data-sync]").innerHTML = deliveryLabel(row);
        }
        if (s.tab === 1 && s.list) {
          const old = [...s.list.items, ...s.list.blocked].find((x) => x.id === row.id);
          if (!old || old.delivery?.message === d.message) continue;
          Object.assign(old, row);
          const view = document.createElement("template");
          view.innerHTML = following(s);
          const selector = '[data-show="' + row.id + '"],[data-blocked="' + row.id + '"]';
          const next = view.content.querySelector(selector);
          const slot = q(selector);
          if (next && slot) {
            const part = ".an-meta";
            slot.querySelector(part).replaceWith(next.querySelector(part));
          } else if (slot) slot.remove();
          const caption = slot?.querySelector(".an-mini small");
          if (caption && next) caption.textContent = next.querySelector(".an-mini small").textContent;
          if (slot?.querySelector(".an-episode") && next)
            slot.querySelector(".an-episode").replaceWith(next.querySelector(".an-episode"));
          const head = main.querySelector('[data-act="scope:2"]');
          if (head) head.textContent = view.content.querySelector('[data-act="scope:2"]').textContent;
        }
      }
    } catch {
      /* The durable queue remains authoritative during connectivity loss. */
    }
    for (const [id, job] of watching)
      if (job.until < Date.now()) {
        watching.delete(id);
        indicate(id, false);
      }
    pollTimer = watching.size && !signal.aborted ? setTimeout(poll, 2500) : undefined;
  }
  function updateList() {
    dirty = true;
    if (s.tab !== 1 || s.openId || search.hasAttribute("aria-busy")) return;
    return read(
      "更新在追清单…",
      (get) => get("following"),
      (data) => {
        dirty = false;
        s.list = data;
        paint();
      },
    );
  }
  function searchFor(keyword) {
    return read(
      "搜索「" + keyword + "」…",
      (get) =>
        Promise.all([
          get("search", { keyword }),
          s.catalog ?? get("browse_season", {}),
          s.status ?? get("status"),
        ]),
      ([result, catalog, state]) => {
        select(0);
        s.catalog = catalog;
        s.status = state;
        s.keyword = keyword;
        s.results = result.items;
        paint();
      },
      { search: true, cancel: true },
    );
  }

  async function loadCoverage() {
    const catalog = s.catalog;
    try {
      const data = await api("group_coverage", season());
      if (signal.aborted || s.catalog !== catalog || s.tab !== 2) return;
      s.coverage = data;
      paint();
    } catch {
      if (s.tab === 2) tell("覆盖率暂不可用，可刷新重试");
    }
  }
  async function refresh(resume = false) {
    if (indexing) return;
    indexing = true;
    try {
      if (!resume) await api("refresh");
      if (q("#index-progress")) q("#index-progress").innerHTML = progress({ indexing: true });
      if (signal.aborted) return;
      async function check() {
        try {
          const state = await sdk.apiFetch("/status");
          if (signal.aborted) return;
          if (q("#index-progress")) q("#index-progress").innerHTML = progress(state);
          if (state.indexing) {
            indexTimer = setTimeout(check, 1500);
            return;
          }
          indexing = false;
          if (s.tab === 3) live(q("#rules"));
          if ([0, 2].includes(s.tab) && !s.openId && !s.results && !current) {
            const page = s.catalog;
            const data = await api("browse_season", season());
            if (
              signal.aborted ||
              page !== s.catalog ||
              s.openId ||
              s.results ||
              current ||
              ![0, 2].includes(s.tab)
            )
              return;
            s.catalog = data;
            if (!main.contains(document.activeElement)) paint();
            if (s.tab === 2) void loadCoverage();
          }
        } catch {
          indexing = false;
        }
      }
      indexTimer = setTimeout(check, 500);
    } catch (error) {
      indexing = false;
      throw error;
    }
  }
  function compare(append = false) {
    const list = q("#compare");
    const expanded = append ? [...list.querySelectorAll("details[open]")].map((x) => x.dataset.release) : [];
    render(list, releases(s), !append);
    for (const id of expanded) list.querySelector('[data-release="' + id + '"]')?.setAttribute("open", "");
    if (!append) list.querySelector(".an-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    markBusy();
  }
  function keyFor(button) {
    const [key, id] = button.dataset.act?.split(":") ?? [button.form?.id];
    if (["follow", "retry"].includes(key)) return "show:" + id;
    if (["prefs", "unfollow", "lock"].includes(key))
      return "show:" + (key === "unfollow" && id ? id : s.openId);
    if (key === "prefer" || key === "block") return "preference:" + id;
    if (["login", "logout", "bind", "apply", "import"].includes(key)) return "account";
    return button.dataset.act ?? key;
  }
  function markBusy() {
    for (const button of root.querySelectorAll(
      ".an-plus, .an-hero button, .an-card button, .an-list .lm-btn, #compare .lm-btn",
    )) {
      const trigger = writes.get(keyFor(button));
      const busy =
        trigger &&
        (trigger === button ||
          (trigger.dataset.act && trigger.dataset.act === button.dataset.act && !trigger.isConnected));
      if (busy) {
        button.disabled = true;
        button.setAttribute("aria-busy", "true");
      } else if (button.hasAttribute("aria-busy")) {
        button.disabled = false;
        button.removeAttribute("aria-busy");
      }
    }
  }
  async function perform(button, fn) {
    const key = keyFor(button);
    if (writes.has(key)) return tell("上一项修改仍在保存，请稍后再试");
    writes.set(key, button);
    markBusy();
    try {
      await fn();
    } catch (error) {
      if (!signal.aborted) tell(error.message || "操作失败，请稍后再试", true);
    } finally {
      writes.delete(key);
      markBusy();
    }
  }
  // Write completions update the affected item only, even after the user navigates.
  function changed(id, sub) {
    if (signal.aborted) return;
    details.delete(id);
    for (const item of known()) if (item.id === id) item.following = !!sub;
    for (const b of main.querySelectorAll('.an-plus[data-act$=":' + id + '"]')) {
      b.dataset.act = (sub ? "open:" : "follow:") + id;
      b.setAttribute(
        "aria-label",
        (sub ? "查看 " : "追番 ") + b.closest("article").querySelector("strong").textContent,
      );
      b.innerHTML = icon(sub ? "check" : "plus", 20);
      b.classList.toggle("is-on", !!sub);
    }
    if (s.detail?.id === id) {
      s.detail.sub = sub;
      const template = document.createElement("template");
      template.innerHTML = detail(s);
      for (const selector of [".an-hero-actions", "[data-delivery]", "#prefs"])
        pane.querySelector(selector).replaceWith(template.content.querySelector(selector));
      track();
    }
    if (s.detail?.id === id) compare(true);
    dirty = true;
    if (s.tab === 1) updateList();
  }
  async function follow(data) {
    const saved = await api("subscribe", data);
    changed(data.id, saved);
    watch(saved);
    tell(saved.delivery?.message ?? "已在追");
  }
  async function act(button) {
    const [key, arg] = button.dataset.act.split(":"),
      n = Number(arg),
      x = s.detail ?? s.list?.items.find((row) => row.id === n);
    if (key === "reset") return resetSearch();
    if (key === "prefer" || key === "block") {
      const r = s.status.rule;
      const remove = (key === "prefer" ? r.preferredGroups : r.blockedGroups).includes(n);
      const config = await api("preference", { id: n, mode: remove ? "reset" : key });
      s.status.rule = config;
      details.clear();
      dirty = true;
      if (s.tab === 2) paint();
      return tell(remove ? "已恢复默认" : "已更新跨组择优偏好");
    }
    if (key === "dismiss") {
      note.hidden = true;
      return;
    }
    if (key === "unblock") {
      await api("unblock", { id: n });
      if (s.tab === 1) updateList();
      return tell("已移出名单，未重新追番");
    }
    if (key === "try") return retry?.();
    if (key === "cancel") {
      const seasonField = q("[name=season]");
      if (seasonField) seasonField.value = s.catalog.year + "-" + s.catalog.season;
      resetRead();
      if (main.querySelector(".an-ghost")) load();
      return;
    }
    if (key === "tab") {
      if (s.openId && n === s.tab) return back();
      return load(n);
    }
    if (key === "open") return open(n, button);
    if (key === "back") return back();
    if (key === "sync" || key === "collections") {
      const sync = key === "sync";
      return read(
        sync ? "核对蜜柑订阅差异…" : "加载 Bangumi 收藏…",
        (get) => (sync ? get("sync_mikan", { direction: arg }) : get("account", { op: key })),
        (data) => {
          if (sync) s.diff = data;
          else s.collections = data.items;
          const template = document.createElement("template");
          template.innerHTML = accounts(s);
          const newer = template.content.querySelector(sync ? "#sync-diff" : "#collections");
          q(sync ? "#sync-diff" : "#collections").replaceWith(newer);
          newer.scrollIntoView({ block: "nearest" });
          markBusy();
        },
        { cancel: true },
      );
    }
    if (key === "refresh") {
      await refresh();
      return tell("正在后台更新本季索引，已保存的规则不变");
    }
    if (key === "clear" || key === "latest") {
      resetRead();
      s.results = null;
      s.mode = key === "latest" ? 1 : 0;
      s.filter = 0;
      search.reset();
      q('[data-act="reset"]').hidden = true;
      return paint(true);
    }
    if (["scope", "mode", "filter", "kind"].includes(key)) {
      s[key] = n;
      return paint(true);
    }
    if (["view", "ep", "group", "more"].includes(key)) {
      if (key === "more") s.limit += 50;
      else {
        s[key] = n;
        s.limit = 50;
      }
      if (key === "group") s.view = 1;
      return compare(key === "more");
    }
    if (key === "follow") return follow({ id: n });
    if (key === "retry") {
      const saved = await api("retry", { id: n });
      if (saved.blocked) updateList();
      else changed(n, saved);
      watch(saved);
      return tell(saved.delivery.message);
    }
    if (key === "unfollow") {
      if (
        !(await confirmDialog({
          root,
          title: "退订并防止自动复订",
          target: x.title,
          description: "同时退订当前登录的蜜柑账号。远端字幕组已变化时，将保留并提示核对。",
          destructive: true,
          confirmLabel: "退订",
          signal,
        }))
      )
        return;
      const result = await api("unsubscribe", { id: x.id });
      watch(result);
      changed(x.id, null);
      return tell(result.delivery.message);
    }
    if (key === "lock") {
      details.delete(x.id);
      x.picks = await api("lock", {
        id: x.id,
        episode: n,
        releaseId: Number(button.dataset.act.split(":")[2]) || undefined,
      });
      if (x.sub?.delivery?.state === "waiting") watch({ id: x.id, delivery: { state: "syncing" } });
      if (s.detail === x) compare();
      return tell("已锁定本集");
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
      if (s.tab === 4) load(4);
      return tell("已断开连接");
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
      details.clear();
      dirty = true;
      s.diff = null;
      if (s.tab === 4) load(4);
      else if (s.tab === 1) updateList();
      return tell("同步完成");
    }
    if (key === "import") {
      const row = s.collections[n];
      const saved = await api("account", { op: key, keyword: row.name, subject: row.id });
      if (saved.id) changed(saved.id, saved);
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
      resolution: data.resolution,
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
        if (seq === previewId && form.isConnected) tell("预览不可用，请稍后重试");
      }
    }, 260);
  }
  async function submit(form) {
    const data = values(form);

    if (form.id === "rules") {
      const config = rule(form);
      s.status.rule = await api("configure_bangumi_rules", config);
      details.clear();
      dirty = true;
      live(form);
      return tell("已保存追番规则");
    }
    if (form.id === "prefs")
      return follow({
        id: s.detail.id,
        groups: data.groups === "keep" ? s.detail.sub.groups : data.groups ? [+data.groups] : [],
        wait: data.wait === "" ? null : +data.wait,
      });
    form.reset();
    await api("account", { op: form.id, ...data });
    if (s.tab === 4) load(4);
    tell("已连接");
  }
  root.onclick = (evt) => {
    const item = evt.target.closest("[data-act]");
    if (!item) return;
    if (
      [
        "follow",
        "unfollow",
        "prefer",
        "block",
        "unblock",
        "apply",
        "logout",
        "import",
        "retry",
        "collect",
        "lock",
        "refresh",
        "copy",
      ].includes(item.dataset.act.split(":")[0])
    )
      void perform(item, () => act(item));
    else void act(item);
  };
  root.onchange = (evt) => {
    if (["sort", "filter"].includes(evt.target.name)) {
      s[evt.target.name] = Number(evt.target.value);
      return paint(true);
    }
    if (evt.target.name !== "season") return;
    const [year, season] = evt.target.value.split("-");
    void read(
      "更新季度番表…",
      (get) => get("browse_season", { year: +year, season }),
      (catalog) => {
        s.catalog = catalog;
        paint();
      },
      { cancel: true },
    );
  };
  root.onsubmit = (evt) => {
    evt.preventDefault();
    const form = evt.target;
    if (form === search) {
      const val = values(form).keyword.trim();
      if (!val) return resetSearch();
      if (s.tab === 0) void searchFor(val);
      return;
    }
    void perform(evt.submitter ?? form.querySelector("button"), () => submit(form));
  };
  function resetSearch() {
    search.reset();
    s.query = "";
    q('[data-act="reset"]').hidden = true;
    if (s.tab === 0) {
      resetRead();
      s.results = null;
      if (s.catalog) paint(true);
      else load(0);
    } else if ((s.tab === 2 && s.catalog) || (s.tab === 1 && s.list)) paint();
    search.elements.keyword.focus();
  }
  root.onkeydown = (evt) => {
    if (evt.key === "Escape" && !evt.isComposing && !evt.target.closest("dialog,.an-menu")) {
      if (s.openId) back();
      else if (!search.hidden) resetSearch();
    }
  };
  root.addEventListener(
    "toggle",
    (ev) => {
      if (ev.target.matches("details[open]"))
        playPluginMotion(
          ev.target.lastElementChild,
          [
            { opacity: 0.25, transform: "translateY(-5px)" },
            { opacity: 1, transform: "none" },
          ],
          "--dur-base",
        );
    },
    true,
  );
  root.oninput = (evt) => {
    if (evt.target.form === search) {
      s.query = evt.target.value.trim();
      q('[data-act="reset"]').hidden = !evt.target.value;
      if ((s.tab === 1 && s.list) || (s.tab === 2 && s.catalog)) paint();
      else if (s.tab === 0 && search.hasAttribute("aria-busy")) resetRead();
    }
    if (evt.target.form?.id === "rules") live(evt.target.form);
  };
  void load();
  return () => {
    life.abort();
    resetRead();
    clearTimeout(indexTimer);
    clearTimeout(pollTimer);
    clearTimeout(toast);
    clearTimeout(delay);
    observer.disconnect();
    for (const dispose of menus.values()) dispose();
    for (const url of images.values()) URL.revokeObjectURL(url);
    root.remove();
  };
}
