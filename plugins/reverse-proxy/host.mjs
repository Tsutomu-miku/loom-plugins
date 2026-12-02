import { appLabel, formatGb, notifier } from "./alerts.mjs";

const route = "/p/proxy";
const slugPattern = /^[a-z0-9][a-z0-9-]{1,31}$/;
const noInput = { type: "object", additionalProperties: false, properties: {} };
const validSlug = slug => {
  if (!slugPattern.test(slug)) throw Object.assign(new Error("invalid_slug"), { statusCode: 422 });
  return slug;
};
const appInfo = ({ slug, name, enabled, allowPublic, highBandwidth, ingressMode = "path", publicPort, authMode = "loom" }) =>
  ({ slug, name, enabled, allowPublic, highBandwidth, ingressMode, publicPort, authMode });

export function apply(ctx) {
  const gateway = ctx.getService("gateway");
  const notify = notifier(ctx, gateway);
  let timer;
  function serve(method, path, handler) {
    ctx.registerRoute({ method, path, auth: "admin", handler: async request => {
      if (!gateway) return { status: 503, body: { error: "gateway_unavailable" } };
      try { return { body: await handler(request) }; }
      catch (error) {
        const status = error.statusCode ?? (error.name === "ZodError" ? 422 : 500);
        return { status, body: { error: status === 422 || status === 409 ? "invalid_gateway_settings" : "gateway_request_failed" } };
      }
    } });
  }
  const inventory = request => {
    const days = request.query?.days === "30" ? 30 : 7;
    return { ...gateway.status(days), accessScope: request.accessScope ?? "lan",
      apps: gateway.list().map(app => ({ ...app, entryUrl: gateway.entryUrl?.(app) })), notifyAvailable: Boolean(ctx.getService("notify")) };
  };
  serve("GET", "/overview", inventory);
  serve("PUT", "/settings", ({ body, actor }) => gateway.updateSettings(body, actor.actor));
  serve("PUT", "/apps/:slug", ({ params, body, actor }) => gateway.put({ ...body, slug: validSlug(params.slug) }, actor.actor));
  serve("DELETE", "/apps/:slug", ({ params, actor }) => gateway.remove(validSlug(params.slug), actor.actor));
  serve("POST", "/apps/:slug/test", ({ params }) => gateway.test(validSlug(params.slug)));
  serve("DELETE", "/sessions", ({ actor }) => gateway.revokeAll(actor.actor));
  ctx.registerAction({ id: "list_apps", name: "查询反代应用", description: "查询已登记应用、入口和鉴权方式。",
    risk: "read", input_schema: noInput, handler: () => ({ ok: Boolean(gateway), summary: gateway ? "proxy_apps" : "gateway_unavailable",
      data: gateway?.list().map(app => ({ ...appInfo(app), entryUrl: gateway.entryUrl?.(app) })) }),
  });
  ctx.registerAction({ id: "cloud_traffic", name: "查询本月公网流量", description: "读取套餐用量、剩余容量和流量排行。",
    risk: "read", input_schema: noInput, handler: () => ({ ok: Boolean(gateway), summary: gateway ? "cloud_traffic" : "gateway_unavailable",
      data: gateway?.traffic() }),
  });
  if (!gateway) return;
  ctx.provideService("reverse-proxy-panel", true);
  ctx.registerSummary({ id: "cloud-traffic", order: 12, collect({ locale }) {
    const data = gateway.traffic();
    const en = locale === "en";
    return { title: en ? "Cloud traffic" : "云端流量", route,
      status: data.level === "critical" || data.level === "exceeded" ? "danger" : data.level === "warning" ? "warn" : "info",
      metrics: [
        { label: en ? "Used" : "已用", value: formatGb(data.usedBytes) },
        { label: en ? "Allowance" : "套餐", value: data.quotaBytes ? formatGb(data.quotaBytes) : "—" },
      ],
      items: data.apps.slice(0, 3).map(({ appKey, bytes }) => ({ label: appLabel(appKey, gateway.list(), locale), detail: formatGb(bytes) })),
    };
  } });
  ctx.onActivate(() => {
    const check = () => { void notify.check().catch(() => {}); };
    check();
    timer = setInterval(check, 60_000);
    timer.unref();
  });
  ctx.onDispose(() => { clearInterval(timer); notify.close(); });
}
