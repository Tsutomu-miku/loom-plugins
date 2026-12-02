import { request } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { AgentError } from "./registry.mjs";

export const containerName = (value) => String(value ?? "").replace(/^\//, "");
const encode = encodeURIComponent;

export function dockerEngine(socketPath = "/var/run/docker.sock") {
  return (method, path, body, accepted = []) =>
    new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const call = request(
        {
          socketPath,
          method,
          path,
          headers: data
            ? {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(data),
              }
            : {},
          timeout: 65000,
        },
        (response) => {
          let text = "";
          response.setEncoding("utf8");
          response.on("data", (chunk) => {
            text += chunk;
            if (text.length > 16 * 1024 * 1024)
              response.destroy(new AgentError("engine_response_too_large"));
          });
          response.on("error", reject);
          response.on("end", () => {
            const status = response.statusCode;
            if (status < 300 || accepted.includes(status)) {
              try {
                resolve(status === 404 ? null : text ? JSON.parse(text) : null);
              } catch {
                reject(new AgentError("engine_invalid_response"));
              }
            } else {
              reject(
                new AgentError(
                  "engine_request_failed",
                  status === 409 ? 409 : 502,
                ),
              );
            }
          });
        },
      );
      call.on("timeout", () =>
        call.destroy(new AgentError("engine_timeout", 504)),
      );
      call.on("error", reject);
      call.end(data);
    });
}

export const inspect = (engine, id) =>
  engine("GET", "/containers/" + encode(id) + "/json", undefined, [404]);
export const stopContainer = (engine, id) =>
  engine("POST", "/containers/" + encode(id) + "/stop?t=30", undefined, [304]);
export const startContainer = (engine, id) =>
  engine("POST", "/containers/" + encode(id) + "/start", undefined, [304]);
export const restartContainer = (engine, id) =>
  engine("POST", "/containers/" + encode(id) + "/restart?t=30");
export const renameContainer = (engine, id, name) =>
  engine("POST", "/containers/" + encode(id) + "/rename?name=" + encode(name));
export const removeContainer = (engine, id) =>
  engine("DELETE", "/containers/" + encode(id) + "?v=false", undefined, [404]);

export function cloneSpec(old, oldImage, reference) {
  const config = { ...old.Config, Image: reference };
  const host = structuredClone(old.HostConfig ?? {});
  for (const key of ["Entrypoint", "Cmd", "Healthcheck"]) {
    if (
      config[key] == null ||
      isDeepStrictEqual(config[key], oldImage.Config?.[key])
    )
      delete config[key];
  }
  if (config.Hostname === old.Id.slice(0, 12)) delete config.Hostname;
  // Image-declared anonymous volumes are absent from HostConfig. Bind the same
  // volume by name so Docker does not create an empty replacement.
  for (const mount of old.Mounts ?? []) {
    if (mount.Type !== "volume" || !mount.Name) continue;
    if (
      (host.Mounts ?? []).some((item) => item.Target === mount.Destination) ||
      (host.Binds ?? []).some((bind) =>
        bind.split(":").slice(1).includes(mount.Destination),
      )
    )
      continue;
    if ((host.VolumesFrom ?? []).length) continue;
    (host.Mounts ??= []).push({
      Type: "volume",
      Source: mount.Name,
      Target: mount.Destination,
      ReadOnly: !mount.RW,
    });
  }
  const endpoints = {};
  if (!/^(?:host$|none$|container:)/.test(host.NetworkMode ?? "")) {
    for (const [key, network] of Object.entries(
      old.NetworkSettings?.Networks ?? {},
    )) {
      const endpoint = {};
      if (network.IPAMConfig) endpoint.IPAMConfig = network.IPAMConfig;
      if (network.Aliases)
        endpoint.Aliases = network.Aliases.filter(
          (alias) => alias !== old.Id.slice(0, 12) && alias !== old.Id,
        );
      if (network.Links) endpoint.Links = network.Links;
      if (network.DriverOpts) endpoint.DriverOpts = network.DriverOpts;
      if (network.GwPriority) endpoint.GwPriority = network.GwPriority;
      endpoints[key] = endpoint;
    }
  }
  const mode = host.NetworkMode === "default" ? "bridge" : host.NetworkMode;
  const primary =
    Object.keys(endpoints).find(
      (key) =>
        key === mode || old.NetworkSettings.Networks[key].NetworkID === mode,
    ) ?? Object.keys(endpoints)[0];
  return {
    create: {
      ...config,
      HostConfig: host,
      ...(primary && {
        NetworkingConfig: {
          EndpointsConfig: { [primary]: endpoints[primary] },
        },
      }),
    },
    additionalNetworks: Object.entries(endpoints).filter(
      ([key]) => key !== primary,
    ),
  };
}
