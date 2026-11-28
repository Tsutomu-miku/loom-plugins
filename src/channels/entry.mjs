import { installChannelProvider } from "./channel-host.mjs";
export function apply(ctx) {
  installChannelProvider(ctx, LOOM_CHANNEL_KIND);
}
