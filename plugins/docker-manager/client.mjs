export class RemoteError extends Error {
  constructor(code, status = 502) {
    super(code);
    this.code = code;
    this.status = status;
  }
}
export function client(address, token) {
  const base = new URL(address);
  if (
    !["http:", "https:"].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  )
    throw new Error("Invalid NAS Docker agent URL");
  return async (
    path,
    {
      body,
      signal,
      timeout = 12000,
      method = body === undefined ? "GET" : "POST",
    } = {},
  ) => {
    const deadline = AbortSignal.timeout(timeout);
    let response;
    try {
      response = await fetch(
        new URL(base.pathname.replace(/\/$/, "") + "/v1" + path, base),
        {
          method,
          redirect: "error",
          signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
          headers: {
            Authorization: "Bearer " + token,
            ...(body !== undefined && { "Content-Type": "application/json" }),
          },
          ...(body !== undefined && { body: JSON.stringify(body) }),
        },
      );
    } catch {
      throw new RemoteError("agent_unavailable", 503);
    }
    const result = await response.json().catch(() => null);
    if (!response.ok)
      throw new RemoteError(
        /^[a-z0-9_]+$/.test(result?.error ?? "")
          ? result.error
          : "agent_request_failed",
        response.status,
      );
    return result;
  };
}

export function proxyAddress(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new RemoteError("invalid_proxy_url", 422);
  }
  if (
    !["http:", "https:", "socks5:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/"].includes(url.pathname)
  )
    throw new RemoteError("invalid_proxy_url", 422);
  return url.origin === "null" ? url.href : url.origin;
}
