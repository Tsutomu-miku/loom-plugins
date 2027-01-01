import { readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";

// Operator-controlled origin only. Do not forward redirects, env proxies or client headers.
export function receiver(env) {
  if (!env.LOOM_HYPERVAULT_URL || !env.LOOM_HYPERVAULT_PASSWORD_FILE)
    return null;
  const url = new URL(env.LOOM_HYPERVAULT_URL);
  if (
    url.origin + "/" !== url.href ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["127.0.0.1", "[::1]"].includes(url.hostname)
      ))
  )
    throw new Error("Invalid receiver origin");
  const transport = url.protocol === "https:" ? https : http;
  const controller = new AbortController();
  let cookie;
  let login;
  function send(path, body, session) {
    return new Promise((resolve, reject) => {
      const headers = { Accept: "application/json" };
      if (session) headers.Cookie = session;
      if (body) headers["Content-Type"] = "application/json";
      // A full digest pass over hundreds of GB can take hours.
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(path === "/backups/verify" ? 6 * 3600000 : 30000),
      ]);
      const req = transport.request(
        new URL("/api/v1" + path, url),
        {
          method: body ? "POST" : "GET",
          signal,
          headers,
          agent: false,
        },
        async (res) => {
          try {
            if (res.statusCode !== 200) {
              res.destroy();
              throw Object.assign(new Error("Receiver unavailable"), {
                status: res.statusCode,
              });
            }
            let size = 0;
            const chunks = [];
            for await (const chunk of res) {
              size += chunk.length;
              if (size > 16 * 1024 * 1024)
                throw new Error("Response too large");
              chunks.push(chunk);
            }
            resolve({
              data: JSON.parse(Buffer.concat(chunks).toString()),
              cookies: res.headers["set-cookie"],
            });
          } catch (error) {
            reject(error);
          }
        },
      );
      req.on("error", reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }
  async function authenticate() {
    const status = await send("/auth/status");
    if (status.data.authRequired !== true)
      throw new Error("Authentication required");
    const password = (
      await readFile(env.LOOM_HYPERVAULT_PASSWORD_FILE, "utf8")
    ).replace(/\r?\n$/, "");
    if (!password) throw new Error("Missing password");
    const { cookies } = await send("/auth/login", {
      username: env.LOOM_HYPERVAULT_USER || "admin",
      password,
    });
    cookie = cookies?.find((c) => /^hv_session=[^;]+/.test(c))?.split(";")[0];
    if (!cookie) throw new Error("Login failed");
    return cookie;
  }
  async function request(path, body) {
    for (let attempt = 0; ; attempt++) {
      const session =
        cookie ||
        (await (login ??= authenticate().finally(() => {
          login = null;
        })));
      try {
        return (await send(path, body, session)).data;
      } catch (error) {
        if (error.status !== 401 || attempt) throw error;
        if (session === cookie) cookie = null;
      }
    }
  }
  return {
    close: () => controller.abort(),
    list: async () => (await request("/backups")).snapshots,
    descriptor: ({ accountId, relPath }) =>
      request(
        "/backups/descriptor?" +
          new URLSearchParams({ accountId, path: relPath }),
      ),
    verify: ({ accountId, relPath }) =>
      request("/backups/verify", { accountId, path: relPath, checkMd5: true }),
  };
}
