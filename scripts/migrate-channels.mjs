import { providers } from "../src/channels/channel-host.mjs";

// Run under the host's SQLite transaction while the previous graph is stopped.
export function migrateChannels(storeFor) {
  const unified = storeFor("channels");
  let accounts = 0;
  for (const [platform, types] of Object.entries(providers)) {
    for (const { key, value } of storeFor("channel-" + platform).list("channel:")) {
      if (!types.includes(value?.type) || key !== "channel:" + value.id)
        throw new Error("Invalid legacy channel record");
      const previous = unified.get(key);
      if (previous && previous.type !== value.type) throw new Error("Duplicate legacy channel ID");
      if (!previous) unified.set(key, value);
      accounts++;
    }
  }
  return { accounts };
}
