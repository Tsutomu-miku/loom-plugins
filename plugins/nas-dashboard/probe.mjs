import { lookup } from "node:dns";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { BlockList, isIP } from "node:net";

const prohibited = new BlockList();
for (const [base, prefix] of [["0.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["224.0.0.0", 4], ["240.0.0.0", 4]])
  prohibited.addSubnet(base, prefix);
prohibited.addAddress("168.63.129.16");
prohibited.addAddress("fd00:ec2::254", "ipv6");
const routedIpv6 = new BlockList();
routedIpv6.addSubnet("2000::", 3, "ipv6");
routedIpv6.addSubnet("fc00::", 7, "ipv6");
prohibited.addSubnet("2001::", 32, "ipv6"); // Teredo
prohibited.addSubnet("2002::", 16, "ipv6"); // 6to4

export function probeAddressAllowed(address) {
  const ip = isIP(address);
  return ip === 4 ? !prohibited.check(address) :
    ip === 6 && routedIpv6.check(address, "ipv6") && !prohibited.check(address, "ipv6");
}

const loopback = name => ["localhost", "127.0.0.1", "::1"].includes(name);
const localAddress = ip => ip === "127.0.0.1" || ip === "::1";

export function serviceUrl(value) {
  if (typeof value !== "string" || value.length > 500 || /[\u0000-\u0020\\]/.test(value))
    throw Error("invalid_service_url");
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw Error("invalid_service_url");
  const address = url.hostname.replace(/^\[|\]$/g, "");
  if (address === "127.0.0.1" && !/^https?:\/\/127\.0\.0\.1(?=[:/?#]|$)/i.test(value))
    throw Error("blocked_service_address");
  if ((!loopback(address) && ((isIP(address) && !probeAddressAllowed(address)) ||
    /^(?:localhost|metadata)(?:\.|$)/i.test(address))) || ["2375", "2376"].includes(url.port))
    throw Error("blocked_service_address");
  return url.href;
}

export function checkService(value, { signal, resolve = lookup, request, timeout = 3000 } = {}) {
  const url = new URL(serviceUrl(value));
  const started = performance.now();
  const deadline = AbortSignal.timeout(timeout);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const elapsed = () => Math.max(1, Math.round(performance.now() - started));
  return new Promise(resolveResult => {
    const send = request ?? (url.protocol === "https:" ? https : http);
    const req = send(url, {
      method: "HEAD",
      agent: false,
      autoSelectFamily: false,
      signal: stop,
      lookup(name, _options, done) {
        resolve(name, { all: true }, (error, addresses) => {
          if (error) return done(error);
          const allowed = loopback(name) ? localAddress : probeAddressAllowed;
          if (!addresses.length || addresses.some(({ address }) => !allowed(address)))
            return done(Object.assign(Error("blocked_service_address"), { code: "BLOCKED_ADDRESS" }));
          const selected = addresses.find(row => row.family === 4) ?? addresses[0];
          // Return the validated address to the same socket. No second DNS lookup or redirect.
          done(null, selected.address, selected.family);
        });
      },
    }, response => {
      const statusCode = response.statusCode;
      const online = (statusCode >= 200 && statusCode < 400) || statusCode === 401;
      response.destroy();
      resolveResult({ status: online ? "online" : "offline", statusCode, latencyMs: elapsed(),
        ...(online ? {} : { error: "http_status" }) });
    });
    req.once("error", error => resolveResult({
      status: "offline", latencyMs: elapsed(),
      error: deadline.aborted ? "probe_timeout" : signal?.aborted ? "probe_stopped" :
        error.code === "BLOCKED_ADDRESS" ? "blocked_service_address" : "service_unreachable",
    }));
    req.end();
  });
}
