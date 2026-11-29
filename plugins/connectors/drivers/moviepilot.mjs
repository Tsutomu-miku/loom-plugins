import { ConnectorError } from "../client.mjs";
import { assertion, authenticated, list, metric, number, object, optional, string, variants } from "./common.mjs";

const api = "/api/v1";
const unwrap = body => object(body) && Object.hasOwn(body, "data") ? body.data : body;
const rows = value => {
  const body = unwrap(value);
  return Array.isArray(body) ? body : list(body?.items ?? body?.list ?? body?.results ?? body?.data);
};
const media = row => ({
  name: string(row.title ?? row.name), year: string(String(row.year ?? ""), 12), type: string(row.type, 30),
  state: string(row.state ?? row.status, 40), tmdbid: number(row.tmdbid ?? row.tmdb_id),
  doubanid: string(String(row.doubanid ?? row.douban_id ?? ""), 32),
});
const activity = row => ({ name: string(row.title ?? row.name ?? row.mediainfo?.title ?? row.torrent?.title),
  time: string(row.date ?? row.created_at ?? row.start_time), state: string(row.state ?? row.status, 36) });

export function moviepilot(record, client, remember) {
  const { apiToken, password } = record.secrets;
  const direct = (path, options) => client.request(api + path, options);
  const request = record.config.authentication === "token" ? (path, options = {}) =>
    direct(path, { ...options, headers: { "x-api-key": apiToken } }) : authenticated(direct, {
    async login(signal) {
      const { body } = await direct("/login/access-token", { method: "POST",
        form: { username: record.config.username, password }, signal });
      const value = unwrap(body)?.access_token;
      if (typeof value !== "string" || !value || value.length > 4096) throw new ConnectorError("authentication_failed");
      return value;
    }, header: jwt => ({ authorization: "Bearer " + jwt }), refreshOn: [401], remember,
  });
  const subscriptions = record.config.authentication === "token" ? ["/subscribe/list", "/subscribe/"] : ["/subscribe/", "/subscribe/list"];
  async function subscriptionPage(signal, count) {
    const reply = await variants(request, subscriptions, { signal, query: { count } });
    assertion(!reply.body || reply.body.success !== false, "operation_rejected");
    assertion(Array.isArray(unwrap(reply.body)) || object(unwrap(reply.body)), "unexpected_response");
    return reply;
  }
  async function version(signal) {
    const system = await request("/system/version", { signal }).catch(() => undefined);
    const raw = unwrap(system?.body);
    return string(typeof raw === "string" ? raw : raw?.version);
  }
  async function check(signal) {
    const reply = await subscriptionPage(signal, 1);
    return { latencyMs: reply.latencyMs, version: await version(signal) };
  }
  function supplementary(paths, signal, query) {
    return optional(() => variants(request, paths, { signal, query })).catch(error => {
      if (record.config.authentication === "token" && [401, 403].includes(error.status)) return undefined;
      throw error;
    });
  }
  async function status({ limit = 12 }, signal) {
    const [app, stats, subscriptionsPage, downloads, transfers] = await Promise.all([
      version(signal), supplementary(["/dashboard/statistic", "/dashboard/statistics"], signal), subscriptionPage(signal, limit),
      supplementary(["/download/", "/download/list"], signal),
      supplementary(["/history/transfer", "/history/transfer/"], signal, { count: limit }),
    ]);
    const subscriptionRows = rows(subscriptionsPage?.body), downloadRows = rows(downloads?.body), transferRows = rows(transfers?.body);
    const stat = unwrap(stats?.body), subscriptionData = unwrap(subscriptionsPage?.body), transferData = unwrap(transfers?.body);
    return { version: app, latencyMs: subscriptionsPage.latencyMs, totals: {
      subscriptions: number(subscriptionData?.total) ?? number(subscriptionData?.total_count) ?? subscriptionRows.length,
      downloading: downloads ? downloadRows.length : undefined,
      transfers: transfers ? number(transferData?.total) ?? transferRows.length : undefined,
    }, statistics: stat && object(stat) ? { movie: number(stat.movie ?? stat.movie_count), tv: number(stat.tv ?? stat.tv_count) } : undefined,
    subscriptions: subscriptionRows.slice(0, limit).map(media), downloading: downloadRows.slice(0, limit).map(activity),
    transfers: transferRows.slice(0, limit).map(activity) };
  }
  return {
    check,
    async summary(signal) {
      const data = await status({ limit: 5 }, signal);
      return { status: "ok", subtitle: data.version, metrics: [
        metric("活跃订阅", "Subscriptions", data.totals.subscriptions), metric("正在下载", "Downloading", data.totals.downloading),
        metric("整理记录", "Transfers", data.totals.transfers),
      ], items: [...data.transfers, ...data.subscriptions].filter(row => row.name).slice(0, 3)
        .map(row => ({ label: row.name, detail: row.time ?? row.year })) };
    },
    actions: {
      moviepilot_status: status,
      async moviepilot_search({ keyword, limit = 8 }, signal) {
        const { body } = await request("/media/search", { query: { title: keyword, count: limit }, signal });
        assertion(body?.success !== false, "operation_rejected");
        return { items: rows(body).slice(0, limit).map(media) };
      },
      async moviepilot_subscribe({ name, year, type, tmdbid, doubanid }, signal) {
        const { body } = await request("/subscribe/", { method: "POST", signal, json: {
          name, ...(year && { year: String(year) }), ...(type && { type: type === "tv" ? "电视剧" : "电影" }),
          ...(tmdbid !== undefined && { tmdbid }), ...(doubanid && { doubanid }),
        } });
        assertion(body?.success !== false, "operation_rejected");
        return { subscribed: true, id: number(unwrap(body)?.id) ?? string(unwrap(body)?.id, 80) };
      },
    },
  };
}
