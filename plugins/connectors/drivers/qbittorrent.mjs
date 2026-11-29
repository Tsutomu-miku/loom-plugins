import { ConnectorError, checkPublicTarget } from "../client.mjs";
import { assertion, authenticated, list, metric, number, rate, string } from "./common.mjs";

const api = "/api/v2";
const stateOf = row => string(row.state, 48) ?? "";
const count = (rows, match) => rows.filter(row => match.test(stateOf(row))).length;
const task = row => ({ name: string(row.name), hash: string(row.hash, 64), state: stateOf(row),
  progress: number(row.progress), download: number(row.dlspeed), upload: number(row.upspeed),
  size: number(row.size), category: string(row.category), eta: number(row.eta) });

export function qbittorrent(record, client, remember) {
  const { username } = record.config;
  const origin = new URL(record.baseUrl).origin;
  const direct = (path, options = {}) => client.request(api + path, {
    ...options, headers: { ...options.headers, origin, referer: origin + "/" },
  });
  const request = username ? authenticated(direct, {
    async login(signal) {
      const reply = await direct("/auth/login", { method: "POST", form: { username, password: record.secrets.password }, signal });
      const cookie = reply.headers["set-cookie"]?.map(value => value.split(";")[0]).find(value => /^SID=[^;\s]+$/.test(value));
      if (reply.body?.trim?.() !== "Ok." || !cookie) throw new ConnectorError("authentication_failed");
      remember(cookie);
      return cookie.slice(4);
    },
    header: sid => ({ cookie: "SID=" + sid }), refreshOn: [403, 401], remember,
  }) : direct;
  const version = async signal => {
    const reply = await request("/app/version", { signal });
    if (!/^v?\d+\.\d+(?:\.\d+)?/i.test(reply.body)) throw new ConnectorError("unexpected_response");
    return reply;
  };
  const modern = app => Number(String(app.body).match(/\d+/)?.[0]) >= 5;
  async function status(input, signal, all = false) {
    const [app, traffic, torrents] = await Promise.all([
      version(signal), request("/transfer/info", { signal }),
      request("/torrents/info", { signal, query: { filter: input.filter, limit: all ? undefined : input.limit ?? 15 } }),
    ]);
    assertion(Array.isArray(torrents.body) && Number.isFinite(traffic.body?.dl_info_speed), "unexpected_response");
    return {
      version: string(app.body), latencyMs: app.latencyMs,
      download: number(traffic.body.dl_info_speed), upload: number(traffic.body.up_info_speed),
      downloadLimit: number(traffic.body.dl_rate_limit), uploadLimit: number(traffic.body.up_rate_limit),
      connection: string(traffic.body.connection_status), tasks: list(torrents.body).map(task),
    };
  }
  return {
    async check(signal) { const v = await version(signal); return { version: string(v.body), latencyMs: v.latencyMs }; },
    async summary(signal) {
      const data = await status({}, signal, true), rows = data.tasks;
      const downloading = /^(?:downloading|forcedDL|stalledDL|queuedDL|metaDL)$/i;
      return { status: "ok", metrics: [
        metric("下载速率", "Download", rate(data.download)), metric("上传速率", "Upload", rate(data.upload)),
        metric("下载中", "Downloading", count(rows, downloading)), metric("做种中", "Seeding", count(rows, /^(?:uploading|forcedUP|stalledUP)$/i)),
        metric("已暂停", "Paused", count(rows, /^(?:paused|stopped)/i)),
      ], items: rows.filter(row => downloading.test(row.state)).slice(0, 3)
        .flatMap(row => row.name ? [{ label: row.name, detail: row.progress === undefined ? undefined : Math.round(100 * row.progress) + "%" }] : []) };
    },
    actions: {
      qbit_status: status,
      async qbit_control({ operation, hashes, limitBytesPerSec }, signal) {
        if (operation === "pause" || operation === "resume") {
          assertion(Array.isArray(hashes) && hashes.length > 0 && hashes.every(hash => /^[a-f0-9]{40,64}$/i.test(hash) || hash === "all") &&
            (!hashes.includes("all") || hashes.length === 1));
          const action = modern(await version(signal)) ? (operation === "pause" ? "stop" : "start") : operation;
          await request("/torrents/" + action, { method: "POST", form: { hashes: hashes.join("|") }, signal });
        } else if (operation === "set_download_limit" || operation === "set_upload_limit") {
          assertion(Number.isSafeInteger(limitBytesPerSec) && limitBytesPerSec >= 0);
          await request("/transfer/" + (operation === "set_download_limit" ? "setDownloadLimit" : "setUploadLimit"),
            { method: "POST", form: { limit: limitBytesPerSec }, signal });
        } else if (operation === "toggle_alt_speed") await request("/transfer/toggleSpeedLimitsMode", { method: "POST", signal });
        else throw new ConnectorError("invalid_operation");
        return { operation };
      },
      async qbit_add({ urls, category, savepath, paused }, signal) {
        assertion(Array.isArray(urls) && urls.length > 0 && urls.length <= 10);
        const accepted = await Promise.all(urls.map(url => {
          assertion(typeof url === "string" && url.length <= 2048 && !/[\r\n]/.test(url));
          if (/^magnet:\?/i.test(url)) {
            const magnets = new URL(url).searchParams.getAll("xt");
            assertion(magnets.some(xt => /^urn:(?:btih|btmh):[a-z0-9]+$/i.test(xt)));
            return url;
          }
          return checkPublicTarget(url, signal);
        }));
        if (savepath !== undefined) assertion(typeof savepath === "string" && savepath.startsWith("/") &&
          !/[\r\n\\]/.test(savepath) && !savepath.split("/").includes(".."));
        const reply = await request("/torrents/add", { method: "POST", signal, form: {
          urls: accepted.join("\n"), ...(category && { category }), ...(savepath && { savepath }),
          ...(paused !== undefined && { paused: String(paused), stopped: String(paused) }),
        } });
        assertion(String(reply.body).trim() === "Ok.", "operation_rejected");
        return { added: accepted.length };
      },
    },
  };
}
