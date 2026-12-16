import { randomUUID } from "node:crypto";

const ttl = 10 * 60_000;

// A decision always belongs to one live App Server request. Never persist a
// command or replay an approval after the engine or the caller has gone away.
export function reviewable({ command, cwd }) {
  if (typeof command !== "string" || !command.trim() || typeof cwd !== "string" || !cwd || cwd.includes("\n")) return false;
  const preview = cwd + "\n" + command;
  return preview.length <= 3000 &&
    !/[\p{Cf}\p{Zl}\p{Zp}\u0000-\u0009\u000b-\u001f\u007f-\u009f]|loom_mcp_|Bearer\s|(?:password|token|api[_-]?key|cookie)\s*[:=]/iu.test(preview);
}

export function waitForDecision(pending, id, item, signal, activity) {
  if (signal.aborted || pending.has(id)) return false;
  return new Promise(resolve => {
    const expires = Date.now() + ttl;
    const decline = () => finish(false);
    const timer = setTimeout(decline, ttl);
    const heartbeat = setInterval(activity, 30_000);
    function finish(accepted) {
      if (!pending.delete(id)) return;
      clearTimeout(timer);
      clearInterval(heartbeat);
      signal.removeEventListener("abort", decline);
      resolve(accepted === true && !signal.aborted && Date.now() < expires);
      activity();
    }
    pending.set(id, { ...item, expires, finish });
    signal.addEventListener("abort", decline, { once: true });
  });
}

export function webShell() {
  const pending = new Map();
  const owns = (item, session, actor) => item && item.session === session && item.actor === actor;
  function ask(session, actor, request, signal, activity) {
    if (!actor || !reviewable(request)) return false;
    return waitForDecision(pending, randomUUID(), {
      session, actor, command: request.command, cwd: request.cwd,
    }, signal, activity);
  }
  function current(session, actor) {
    for (const [id, item] of pending) {
      if (owns(item, session, actor) && Date.now() < item.expires)
        return { id, command: item.command, cwd: item.cwd, expires: item.expires };
    }
    return null;
  }
  function decide(session, actor, id, body) {
    const item = pending.get(id);
    if (!owns(item, session, actor) || Date.now() >= item.expires ||
        !["allow", "deny"].includes(body?.decision)) return false;
    // A redacted or stale preview must never authorize a different command.
    if (body.decision === "allow" && (item.command !== body.command || item.cwd !== body.cwd)) return false;
    item.finish(body.decision === "allow");
    return true;
  }
  return { ask, current, decide };
}
