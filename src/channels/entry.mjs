import { installChannelProvider, providers } from "./channel-host.mjs";

export function apply(ctx) {
  installChannels(ctx);
}

export function installChannels(ctx, transport) {
  const platforms = new Map(Object.keys(providers).map(platform => [
    platform, installChannelProvider(ctx, platform, transport, "/" + platform),
  ]));
  ctx.provideService("channel-defaults", {
    matches(channelId, conversationId, senderId) {
      const [platform, id] = channelId.split(":");
      return conversationId.endsWith(":" + senderId) || conversationId === senderId
        ? platforms.get(platform)?.isDefault(id, conversationId) === true
        : false;
    },
  });
  const channel = { type: "string", pattern: "^(weixin|qq|webhook):[a-z0-9-]+$" };
  const schema = (properties, required = []) => ({
    type: "object", additionalProperties: false, properties, required,
  });
  const actions = [
    ["list", "列出通信渠道", "read", schema({}), () => ({
      ok: true, summary: "channels", data: { channels: [...platforms.values()].flatMap(provider => provider.list()) },
    })],
    ["send", "发送渠道消息", "write", schema({
      channelId: channel, title: { type: "string", maxLength: 120 },
      text: { type: "string", minLength: 1, maxLength: 4000 },
      url: { type: "string", maxLength: 400 },
      conversationId: { type: "string", maxLength: 160 }, replyTo: { type: "string", maxLength: 160 },
    }, ["channelId", "text"]), deliver],
    ["test", "测试渠道投递", "write", schema({ channelId: channel }, ["channelId"]),
      ({ channelId }) => deliver({ channelId, title: "Loom", text: "This is a test message from Loom." })],
  ];
  async function deliver({ channelId, ...message }) {
    const data = await ctx.channels.send(channelId, message);
    return { ok: data.ok, summary: data.ok ? "channel_sent" : data.error ?? "channel_send_failed", data };
  }
  for (const [id, name, risk, input_schema, handler] of actions) {
    ctx.registerAction({ id, name, description: name, risk, timeout_seconds: 30, input_schema,
      handler: ({ input }) => handler(input),
    });
  }
}
