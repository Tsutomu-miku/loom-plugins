import { join } from "node:path";
import { rm } from "node:fs/promises";

export const digestPattern = /^sha256:[a-f0-9]{64}$/;
export const tagPattern =
  /^(?:[a-z0-9][a-z0-9.:-]*\/)*[a-z0-9]+(?:[._-]+[a-z0-9]+)*(?::[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127})?$/;
export const repository = (tag) =>
  tag.lastIndexOf(":") > tag.lastIndexOf("/")
    ? tag.slice(0, tag.lastIndexOf(":"))
    : tag;
export function canonicalTag(reference) {
  if (typeof reference !== "string" || !tagPattern.test(reference)) return null;
  const tag =
    repository(reference) === reference ? reference + ":latest" : reference;
  const first = tag.split("/")[0];
  if (!tag.includes("/")) return "docker.io/library/" + tag;
  if (!first.includes(".") && !first.includes(":") && first !== "localhost")
    return "docker.io/" + tag;
  if (
    ["docker.io", "index.docker.io", "registry-1.docker.io"].includes(first)
  ) {
    const rest = tag.slice(first.length + 1);
    return "docker.io/" + (rest.includes("/") ? rest : "library/" + rest);
  }
  return tag;
}
export class AgentError extends Error {
  constructor(code, status = 422) {
    super(code);
    this.code = code;
    this.status = status;
  }
}
function registryError(error) {
  if (error instanceof AgentError) return error;
  const message = String(error.stderr ?? error.message ?? "");
  if (
    error.killed ||
    error.code === "ETIMEDOUT" ||
    /deadline exceeded|i\/o timeout/i.test(message)
  )
    return new AgentError("timeout");
  if (/proxyconnect|proxy error|proxy authentication/i.test(message))
    return new AgentError("proxy_unreachable");
  if (/too many requests|toomanyrequests|\b429\b/i.test(message))
    return new AgentError("rate_limited");
  if (/unauthorized|authentication required|denied|\b40[13]\b/i.test(message))
    return new AgentError("auth_required");
  if (
    /no child with platform|no matching manifest|no match for platform/i.test(
      message,
    )
  )
    return new AgentError("platform_unavailable");
  return new AgentError("registry_read_failed");
}

export function proxyAddress(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new AgentError("invalid_proxy_url");
  }
  if (
    !["http:", "https:", "socks5:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["", "/"].includes(url.pathname)
  )
    throw new AgentError("invalid_proxy_url");
  return url.origin === "null" ? url.href : url.origin;
}

export function networkSettings(input, defaultProxyUrl) {
  const {
    useProxy = true,
    proxyUrl = "",
    timeoutMs = 20000,
    pullTimeoutMs = 420000,
  } = input;
  if (
    typeof useProxy !== "boolean" ||
    typeof proxyUrl !== "string" ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1000 ||
    timeoutMs > 60000 ||
    !Number.isInteger(pullTimeoutMs) ||
    pullTimeoutMs < 1000 ||
    pullTimeoutMs > 1800000
  )
    throw new AgentError("invalid_network_settings");
  return {
    proxy: useProxy
      ? proxyUrl
        ? proxyAddress(proxyUrl)
        : defaultProxyUrl
      : "",
    timeoutMs,
    pullTimeoutMs,
  };
}

export function createRegistry({
  run,
  docker,
  tmpDir,
  craneBin,
  insecureRegistries = [],
}) {
  const insecure = new Set(insecureRegistries);
  function crane(args, reference, proxy, timeout) {
    if (proxy === undefined) throw new AgentError("proxy_unreachable");
    return run(
      craneBin,
      [
        ...args,
        ...(insecure.has(reference.split("/")[0]) ? ["--insecure"] : []),
      ],
      timeout,
      {
        env: {
          ...process.env,
          HTTP_PROXY: proxy,
          HTTPS_PROXY: proxy,
          http_proxy: proxy,
          https_proxy: proxy,
          NO_PROXY: "",
          no_proxy: "",
          ALL_PROXY: "",
          all_proxy: "",
          TMPDIR: tmpDir,
        },
      },
    );
  }
  async function inspectImage(id) {
    if (!id) return null;
    try {
      const [result] = JSON.parse(await docker(["image", "inspect", id], 8000));
      return result ?? null;
    } catch {
      return null;
    }
  }
  async function check(row, net) {
    if (row.image?.includes("@") || digestPattern.test(row.image))
      return { status: "pinned" };
    const reference = canonicalTag(row.image);
    if (
      !reference ||
      /^(?:docker\.io\/)?(?:local|nashub-backup)\//.test(row.image)
    )
      return { status: "local_only" };
    try {
      const clock = Date.now() + net.timeoutMs;
      const image = await inspectImage(row.imageId);
      if (!image?.Os || !image.Architecture)
        throw new AgentError("platform_unavailable");
      const platform = [image.Os, image.Architecture, image.Variant]
        .filter(Boolean)
        .join("/");
      const manifestDigest = (
        await crane(
          ["digest", "--platform", platform, reference],
          reference,
          net.proxy,
          Math.max(1, clock - Date.now()),
        )
      ).trim();
      if (!digestPattern.test(manifestDigest))
        throw new AgentError("registry_error");
      const pinned = repository(reference) + "@" + manifestDigest;
      const manifest = JSON.parse(
        await crane(
          ["manifest", pinned],
          reference,
          net.proxy,
          Math.max(1, clock - Date.now()),
        ),
      );
      const targetImageId = manifest.config?.digest;
      if (!digestPattern.test(targetImageId))
        throw new AgentError("platform_unavailable");
      return {
        status:
          targetImageId === row.imageId ? "up_to_date" : "update_available",
        manifestDigest,
        targetImageId,
      };
    } catch (error) {
      const code = registryError(error).code;
      return {
        status: "error",
        errorCode: code === "registry_read_failed" ? "registry_error" : code,
      };
    }
  }
  async function pull(reference, target, runId, net) {
    if ((await inspectImage(target.targetImageId))?.Id === target.targetImageId)
      return true;
    const pinned = repository(reference) + "@" + target.manifestDigest;
    const archive = join(tmpDir, runId + ".tar");
    const deadline = Date.now() + net.pullTimeoutMs;
    try {
      await crane(
        ["pull", pinned, archive],
        reference,
        net.proxy,
        net.pullTimeoutMs,
      );
      try {
        await docker(
          ["image", "load", "--input", archive],
          Math.max(1, deadline - Date.now()),
        );
      } catch (error) {
        throw new AgentError(error.killed ? "timeout" : "image_import_failed");
      }
      if (
        (await inspectImage(target.targetImageId))?.Id !== target.targetImageId
      )
        throw new AgentError("target_image_mismatch");
      return false;
    } catch (error) {
      throw registryError(error);
    } finally {
      await rm(archive, { force: true });
    }
  }
  return { check, pull, inspectImage };
}
