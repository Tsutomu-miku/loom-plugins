import { ensure, UserError, mik, bgm, idOK } from "./mikan.mjs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const site = "https://mikanani.me";
const agent = "Tsutomu-miku/Loom/1.0 (https://github.com/Tsutomu-miku/loom-plugins)";
const expired = "登录已失效，请在账号与同步重新登录";
export function network(ctx, signal, request = fetch) {
  const kv = ctx.kv;
  async function call(url, { headers, body, jar } = {}) {
    const options = {
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      headers: { "User-Agent": agent, ...headers },
      method: body ? "POST" : "GET",
      body,
    };
    if (jar) {
      ensure(new URL(url).origin === site);
      options.headers.Cookie = Object.entries(jar)
        .map(([k, v]) => k + "=" + v)
        .join("; ");
    }
    const r = await request(url, options);
    if (jar)
      for (const line of r.headers.getSetCookie()) {
        const pair = /^([\w.-]+)=([^;]*)/.exec(line);
        if (pair) {
          if (pair[2]) jar[pair[1]] = pair[2];
          else delete jar[pair[1]];
        }
      }
    const chunks = [];
    let total = 0;
    for await (const part of r.body ?? []) {
      total += part.length;
      ensure(total < 6 * 1024 * 1024);
      chunks.push(part);
    }
    return { status: r.status, ok: r.ok, bytes: Buffer.concat(chunks) };
  }
  async function invalidate(name) {
    if (!kv.get(name)?.expired) {
      kv.set(name, { expired: true });
      try {
        await ctx.getService("notify")?.send({
          title: "追番账号需要重新登录",
          body: (name === "mikan" ? "蜜柑" : "Bangumi") + " 登录已过期，本地追番不受影响。",
          level: "warn",
          category: "media",
          source: "anime",
          url: "/p/anime",
          groupKey: "anime-" + name,
        });
      } catch {
        /* Banner remains available. */
      }
    }
    throw new UserError(expired);
  }
  async function json(url, opts, account) {
    const r = await call(url, opts);
    if (account && [301, 302, 303, 401, 403].includes(r.status)) return invalidate(account);
    ensure(r.ok, "上游暂时无法访问，请稍后重试");
    if (account && /^\s*</.test(r.bytes.toString())) return invalidate(account);
    return JSON.parse(r.bytes.toString());
  }
  async function pages(url, opts, account) {
    const rows = [];
    for (let i = 1; ; i++) {
      const u = new URL(url);
      u.searchParams.set("page", i);
      u.searchParams.set("pageSize", 100);
      const result = await json(u, opts, account);
      const items = Array.isArray(result) ? result : result.items;
      ensure(Array.isArray(items));
      rows.push(...items);
      if (!result.hasMore) return rows;
      ensure(items.length && i < 500);
    }
  }
  async function login({ username, password }) {
    ensure(
      typeof username === "string" && username.trim() && typeof password === "string" && password,
      "请输入账号和密码",
    );
    const jar = Object.create(null),
      url = site + "/Account/Login";
    const form = await call(url, { jar });
    const csrf = form.bytes
      .toString()
      .match(/<input\b(?=[^>]*name=["']__RequestVerificationToken["'])[^>]*value=["']([^"']+)/i)?.[1];
    ensure(form.ok && csrf, "蜜柑登录表单不可用");
    const login = await call(url, {
      jar,
      headers: { Origin: site, Referer: url },
      body: new URLSearchParams({
        UserName: username.trim(),
        Password: password,
        RememberMe: "true",
        __RequestVerificationToken: csrf,
      }),
    });
    ensure([200, 302, 303].includes(login.status), "登录失败，请检查账号或稍后重试");
    const page = await call(site + "/Home/MyBangumi", { jar });
    const token = page.bytes.toString().match(/\/RSS\/MyBangumi\?token=([a-z0-9%_.~+=/-]+)/i)?.[1];
    ensure(page.ok && token && Object.keys(jar).length, "未取得订阅权限，请检查账号或重新登录");
    kv.set("mikan", { jar, user: username.trim().slice(0, 1) + "***", token: decodeURIComponent(token) });
  }
  async function privateMikan(path, data) {
    const auth = kv.get("mikan");
    ensure(auth?.jar, expired);
    const { jar } = auth;
    const response = await json(
      site + path,
      {
        jar,
        ...(data
          ? {
              headers: {
                Origin: site,
                "Content-Type": "application/json",
                RequestVerificationToken: data.token,
              },
              body: JSON.stringify(data.payload),
            }
          : {}),
      },
      "mikan",
    );
    kv.set("mikan", auth);
    return response;
  }
  // Mikan's web form takes numeric values. The subscription API returns strings.
  async function write(id, group, subscribe, language = "CHS") {
    if (subscribe) ensure(idOK(group) && ["CHS", "CHT"].includes(language), "请核对字幕组和订阅语言");
    const { token } = await privateMikan("/Home/AntiforgeryToken");
    ensure(token);
    const result = await privateMikan("/Home/" + (subscribe ? "SubscribeBangumi" : "UnsubscribeBangumi"), {
      token,
      payload: {
        BangumiID: id,
        SubtitleGroupID: group ?? null,
        Language: subscribe ? (language === "CHT" ? 2 : 1) : undefined,
      },
    });
    ensure(result.success === true, "蜜柑未确认操作，请重新预览");
  }
  async function subscriptions() {
    const auth = kv.get("mikan");
    ensure(auth?.token, expired);
    await privateMikan("/Home/AntiforgeryToken");
    return pages(mik + "subscriptions?token=" + encodeURIComponent(auth.token), {}, "mikan");
  }
  const bearer = (token) => ({ Authorization: "Bearer " + token });
  async function bind(token) {
    ensure(typeof token === "string" && /^\S{5,512}$/.test(token), "请输入正确的访问令牌");
    const me = await json(bgm + "me", { headers: bearer(token) });
    ensure(idOK(me.id), "Bangumi 校验失败");
    kv.set("bangumi", { token, id: me.id });
  }
  async function collections() {
    const auth = kv.get("bangumi");
    ensure(auth?.token, expired);
    const list = [];
    for (const type of [3, 1]) {
      const url = bgm + "users/" + auth.id + "/collections?subject_type=2&type=" + type + "&limit=50";
      for (let offset = 0; ;) {
        const page = await json(url + "&offset=" + offset, { headers: bearer(auth.token) }, "bangumi");
        ensure(Array.isArray(page.data));
        list.push(
          ...page.data.map((x) => ({ id: x.subject_id, name: x.subject?.name_cn || x.subject?.name, type })),
        );
        offset += page.data.length;
        if (!page.data.length || offset >= page.total) break;
      }
    }
    return list;
  }
  async function collect(id, type) {
    const auth = kv.get("bangumi");
    ensure(auth?.token && idOK(id) && [1, 3].includes(type), "请先绑定 Bangumi");
    const r = await call(bgm + "users/-/collections/" + id, {
      headers: { ...bearer(auth.token), "Content-Type": "application/json" },
      body: JSON.stringify({ type }),
    });
    if (r.status === 401) return invalidate("bangumi");
    ensure(r.ok, "Bangumi 未确认收藏状态");
  }
  const dir = join(ctx.dataDir, "posters");
  async function poster(id, url) {
    ensure(idOK(id) && /^\/images\/Bangumi\/[\w/-]+\.(jpg|jpeg|png|webp)$/i.test(url));
    const file = join(dir, id + "-" + url.split("/").at(-1));
    let bytes;
    try {
      bytes = await readFile(file);
    } catch {
      const r = await call(site + url);
      ensure(r.ok);
      bytes = r.bytes;
      ensure(bytes[0] === 255 || bytes[0] === 137 || bytes.toString("ascii", 0, 4) === "RIFF");
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(file, bytes);
    }
    return {
      raw: bytes,
      contentType: bytes[0] === 255 ? "image/jpeg" : bytes[0] === 137 ? "image/png" : "image/webp",
      headers: { "Cache-Control": "private, max-age=3600" },
    };
  }
  return { json, pages, poster, login, subscriptions, write, bind, collections, collect };
}
