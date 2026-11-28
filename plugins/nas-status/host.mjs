export function apply(ctx) {
  ctx.registerRoute({
    method: "GET",
    path: "/status",
    handler: () => ({ body: { label: ctx.config.node_label, online: true } }),
  });
}
