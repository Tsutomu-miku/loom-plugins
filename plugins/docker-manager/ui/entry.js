import { usePluginStyles, keepTabPanel } from "./generated-styles.js";
import { diagnostics } from "./diagnostics.js";
import { icon } from "./icons.js";
import { mb, metrics, needsAttention, percent, resourcePanel, short, stopped } from "./resources.js";

const strings = {
  connection: ["连接配置","Connection"],
  connectionMode: ["连接模式","Connection mode"],
  autoConnection: ["自动","Auto"],
  localConnection: ["本机 Docker","Local Docker"],
  agentConnection: ["外部 Agent","External Agent"],
  dockerSocket: ["Docker Unix socket","Docker Unix socket"],
  dockerBinary: ["Docker 路径","Docker binary"],
  composeRoots: ["Compose 目录（每行一个）","Compose roots (one per line)"],
  agentUrl: ["Agent URL","Agent URL"],
  agentToken: ["Agent 令牌（留空保留）","Agent token (blank to keep)"],
  title: ["Docker 管理", "Docker"],
  compose: ["Compose", "Compose"],
  standalone: ["独立容器", "Standalone"],
  check: ["检查更新", "Check for updates"],
  batch: ["批量更新", "Update in sequence"],
  settings: ["设置", "Settings"],
  reload: ["刷新列表", "Refresh inventory"],
  all: ["全部", "All"],
  attention: ["需关注", "Needs attention"],
  guarded: ["已保护", "Protected"],
  search: ["搜索容器或镜像", "Search containers or images"],
  name: ["容器", "Container"],
  image: ["镜像", "Image"],
  status: ["更新状态", "Update status"],
  protection: ["保护", "Protection"],
  actions: ["操作", "Actions"],
  select: ["选择", "Select"],
  update: ["更新", "Update"],
  rollback: ["切回旧版", "Switch back"],
  logs: ["查看日志", "View logs"],
  retry: ["重试", "Retry"],
  cancel: ["取消", "Cancel"],
  close: ["关闭", "Close"],
  save: ["保存", "Save"],
  confirm: ["确认执行", "Confirm"],
  confirmUpdate: ["确认更新", "Confirm update"],
  confirmRollback: ["确认切回旧版", "Confirm switch back"],
  retained: [
    "旧镜像会保留。独立容器的旧实例会保留为原名加 -prev。启动异常时会保留新版现场。",
    "The old image is kept. Standalone containers keep the old instance under its name with -prev appended. Startup failures leave the new container available for inspection.",
  ],
  rollbackNote: [
    "切回会重启容器并继续使用当前数据。请先确认旧版可以读取当前数据。",
    "Switching back restarts the container and keeps the current data. Verify that the older version can read it.",
  ],
  proxy: ["使用 NAS 代理", "Use NAS proxy"],
  direct: ["直连 Registry", "Direct to registry"],
  proxyUrl: ["代理地址", "Proxy address"],
  defaultProxy: ["使用 Agent 默认地址", "Use the agent default"],
  timeout: ["拉取超时（秒）", "Pull timeout (seconds)"],
  protectAll: ["保护全部", "Protect all"],
  unprotectAll: ["取消全部保护", "Clear protection"],
  selfLock: [
    "防止更新工作台或 Agent 导致中断",
    "Locked to keep the workbench and agent online",
  ],
  locked: ["已锁定", "Locked"],
  yes: ["已开启", "On"],
  no: ["已关闭", "Off"],
  loading: ["正在读取容器…", "Loading containers…"],
  empty: ["没有匹配的容器", "No matching containers"],
  unavailable: ["无法读取容器列表", "Could not load the container list"],
  running: ["运行中", "Running"],
  exited: ["已停止", "Stopped"],
  created: ["已创建", "Created"],
  restarting: ["重启中", "Restarting"],
  paused: ["已暂停", "Paused"],
  dead: ["已终止", "Dead"],
  healthy: ["健康", "Healthy"],
  unhealthy: ["不健康", "Unhealthy"],
  unchecked: ["未检查", "Unchecked"],
  up_to_date: ["已是最新", "Up to date"],
  update_available: ["有更新", "Update available"],
  pinned: ["固定摘要", "Pinned digest"],
  local_only: ["本地镜像", "Local image"],
  error: ["检查失败", "Check failed"],
  pulling: ["1/4 拉取镜像", "1/4 Pulling image"],
  tagging: ["2/4 设置镜像标签", "2/4 Tagging images"],
  recreating: ["3/4 切换容器", "3/4 Switching container"],
  observing: ["4/4 观察状态", "4/4 Watching status"],
  updated: ["已更新", "Updated"],
  restored: ["已切回旧版", "Previous version restored"],
  starting: ["仍在启动", "Still starting"],
  check_logs: ["启动异常 · 请看日志", "Startup issue · check logs"],
  failed: ["操作失败", "Operation failed"],
  approval: ["等待审批", "Awaiting approval"],
  checked: ["镜像检查完成", "Image check complete"],
  noLogs: ["暂时没有日志", "No logs yet"],
  exit: ["退出码", "Exit code"],
  restarts: ["重启次数", "Restarts"],
  oom: ["内存耗尽", "Out of memory"],
  healthlog: ["健康检查日志", "Health check logs"],
  previous: ["旧镜像", "Previous image"],
  proxy_unreachable: ["无法连接代理", "Proxy unreachable"],
  timeout_error: ["请求超时", "Request timed out"],
  rate_limited: ["Registry 限流", "Registry rate limit"],
  auth_required: [
    "Registry 要求登录或拒绝访问",
    "Registry requires authentication or denied access",
  ],
  platform_unavailable: ["Registry 没有匹配架构", "No matching image platform"],
  registry_error: ["Registry 查询失败", "Registry request failed"],
  invalid_proxy_url: [
    "请输入合法的 HTTP、HTTPS 或 SOCKS5 代理地址",
    "Enter a valid HTTP, HTTPS or SOCKS5 proxy URL",
  ],
  host_self_lock: ["该容器已锁定", "Container is locked"],
  service_protected: [
    "请先关闭该容器的保护",
    "Turn off protection for this container first",
  ],
  target_image_changed: [
    "远端镜像已变更，请重新检查",
    "Remote image changed. Check again first.",
  ],
  current_image_changed: [
    "当前镜像已变更，请重新检查",
    "Current image changed. Check again first.",
  ],
  previous_version_missing: ["旧版已不可用", "Previous version is unavailable"],
  previous_container_name_occupied: [
    "旧实例名称已被占用，请先检查现有容器",
    "The previous name is occupied. Inspect the existing container first.",
  ],
  another_docker_change_running: [
    "有容器正在切换，请稍后重试",
    "Another container change is in progress",
  ],
  auto_remove_container: [
    "该容器设置了退出即删除，停止时无法保留旧实例",
    "Docker removes this container on exit, so the old instance cannot be kept",
  ],
  agent_unavailable: [
    "无法连接 NAS Docker Agent",
    "Cannot reach the NAS Docker Agent",
  ],
  containers: ["容器", "Containers"],
  images: ["镜像", "Images"],
  volumes: ["存储卷", "Volumes"],
  networks: ["网络", "Networks"],
  overview: ["资源概览", "Resource overview"],
  total: ["总容器", "Total"],
  localImages: ["本地镜像", "Local images"],
  memory: ["内存", "RAM"],
  maintenance: ["更新与保护", "Updates and protection"],
  proxyReady: ["代理已连通", "Proxy reachable"],
  unavailableShort: ["状态未知", "Status unknown"],
  loadingShort: ["读取中…", "Loading…"],
  inUse: ["使用中", "In use"],
  unused: ["未使用", "Unused"],
  dangling: ["悬空", "Dangling"],
  resourceEmpty: ["没有可显示的资源", "No resources to display"],
  resourceUnavailable: ["暂时无法读取这类资源", "Could not load these resources"],
  agentUpgrade: ["Docker Agent 升级后可使用此功能", "Update the Docker agent to use this feature"],
  start: ["启动", "Start"],
  stop: ["停止", "Stop"],
  restart: ["重启", "Restart"],
  delete: ["删除", "Delete"],
  prune: ["清理悬空镜像", "Prune dangling images"],
  composeFile: ["查看 Compose", "View Compose"],
  composeRedacted: ["源文件的敏感字段、命令、注释和复杂值已遮盖。", "Sensitive fields, commands, comments and complex values are masked in the source."],
  details: ["容器详情", "Container details"],
  basic: ["基本信息", "Overview"],
  createdAt: ["创建时间", "Created"],
  startedAt: ["启动时间", "Started"],
  containerId: ["容器 ID", "Container ID"],
  restartPolicy: ["重启策略", "Restart policy"],
  command: ["命令", "Command"],
  entrypoint: ["入口", "Entrypoint"],
  ports: ["端口映射", "Published ports"],
  mounts: ["挂载", "Mounts"],
  healthcheck: ["健康检查配置", "Health check"],
  interval: ["间隔", "Interval"],
  timeoutShort: ["超时", "Timeout"],
  retries: ["重试次数", "Retries"],
  environment: ["环境变量（已脱敏）", "Environment (redacted)"],
  labels: ["标签", "Labels"],
  noData: ["无", "None"],
  follow: ["跟随刷新", "Follow"],
  filterLog: ["筛选日志", "Filter logs"],
  timestamps: ["时间戳", "Timestamps"],
  lines: ["日志行数", "Log lines"],
  copy: ["复制日志", "Copy logs"],
  copied: ["日志已复制", "Logs copied"],
  done: ["操作已完成", "Operation complete"],
  stack_partial: ["部分容器操作失败", "Some containers could not be changed"],
  stacking: ["此操作作用于 Compose 项目中现有的容器。", "This operation affects the existing containers in the Compose project."],
  containerChange: ["确认后立即执行容器操作。", "The container operation runs after confirmation."],
  removeContainerNote: ["删除已停止的容器，保留挂载的卷。", "Delete the stopped container and keep its volumes."],
  removeImageNote: ["确认删除这个未被引用的镜像。", "Delete this unreferenced image."],
  removeVolumeNote: ["卷内数据将永久删除。请确认已备份需要保留的数据。", "The volume and its data will be permanently deleted. Make sure any data you need is backed up."],
  pruneNote: ["清理无标签且未被引用的悬空镜像。", "Remove dangling images with no tags or container references."],
  container_must_be_stopped: ["请先停止容器", "Stop the container first"],
  container_changed: ["容器已变更，请刷新", "The container changed. Refresh and try again."],
  image_in_use: ["镜像正在使用", "The image is in use"],
  rollback_image_protected: ["已保留作回滚的镜像不可删除", "The rollback image is protected"],
  volume_in_use: ["存储卷仍被引用", "The volume is still referenced"],
  compose_path_forbidden: ["Compose 路径不在只读白名单内", "The Compose path is outside the read-only allowlist"],
  statusFilter: ["容器状态", "Container status"],
  sourceFilter: ["容器来源", "Container source"],
  allStatuses: ["全部状态", "All statuses"],
  allSources: ["全部来源", "All sources"],
};
const delay = () => new Promise((resolve) => setTimeout(resolve, 650));
const tabs = { containers: "box", images: "layers", volumes: "disk", networks: "network" };

export function mountLegacy(_root, ctx) {
  queueMicrotask(() => ctx.navigate("/p/docker", { replace: true }));
}

export function mountPage(root, ctx) {
  usePluginStyles(root, ctx, "docker-manager", import.meta.url);
  let locale = ctx.locale;
  const t = (id) => strings[id]?.[locale === "en" ? 1 : 0] ?? id;
  const formatError = (id) =>
    id === "timeout" ? t("timeout_error") : strings[id] ? t(id) : t("failed");
  const lookup = new Map();
  const jobs = new Map();
  const chosen = new Set();
  let rows = [];
  let prefs;
  let connection;
  let busy;
  let statusFilter = "all";
  let source = "all";
  let search = new URLSearchParams(globalThis.location?.search).get("container")??"";
  let dialogView;
  let releaseDialog;
  let tab = "containers";
  const assets = new Map(), assetErrors = new Set(), fetching = new Set();
  let stats = new Map(), fetchingStats = false, refreshOrder = 0;
  let loaded = false;
  let loadError;
  let disposed = false;

  const node = (tag, text, className) => {
    const item = document.createElement(tag);
    if (text !== undefined) item.textContent = text;
    if (className) item.className = className;
    return item;
  };
  const button = (
    label,
    handler,
    { disabled = false, primary = false, title, glyph, iconOnly = false } = {},
  ) => {
    const item = node("button", t(label), primary ? "lm-btn lm-btn-primary" : "lm-btn lm-btn-sm");
    item.type = "button";
    if(label==="cancel")item.autofocus=true;
    if(label==="confirm")item.className="lm-btn lm-btn-destructive";
    item.disabled = disabled;
    if (title) item.title = title;
    if (glyph) item.prepend(icon(glyph));
    if (iconOnly) {
      item.replaceChildren(icon(glyph));
      item.classList.add("dm-icon-button");
      item.setAttribute("aria-label", t(label));
      item.title = title ?? t(label);
    }
    item.addEventListener("click", handler);
    return item;
  };
  root.replaceChildren();
  const shell = node("section", undefined, "docker-simple");
  const page = node("div", undefined, "lm-page");
  const dialog = node("dialog", undefined, "lm-dialog lm-dialog--lg");
  root.append(shell);
  shell.append(page, dialog);
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    releaseDialog?.();
    releaseDialog = undefined;
    dialogView = undefined;
  });
  function show(title, body, controls = []) {
    dialog.replaceChildren();
    dialog.setAttribute("aria-label", title);
    const header = node("header", undefined, "lm-dialog-head");
    const close = button("close", () => dialog.close());
    close.textContent = "×";
    close.setAttribute("aria-label", t("close"));
    close.classList.add("lm-btn-ghost", "lm-dialog-close");
    header.append(node("h2", title), close);
    const bodyBox = node("div", undefined, "lm-dialog-body dm-dialog-body");
    bodyBox.append(...body);
    dialog.append(header, bodyBox);
    if (controls.length) {
      const footer = node("footer", undefined, "lm-dialog-foot");
      footer.append(...controls);
      dialog.append(footer);
    }
    if (!dialog.open) dialog.showModal();
  }
  function open(view, release) {
    releaseDialog?.();
    releaseDialog = release;
    dialogView = view;
    view();
  }
  const troubleshoot = diagnostics({ ctx, t, node, button, show, open, dialog, formatError });
  const management = () => Boolean(prefs?.capabilities?.management);

  async function loadResource(name, force = false) {
    if (!management() || fetching.has(name) || (!force && assets.has(name))) return;
    fetching.add(name);
    try {
      assets.set(name, await ctx.apiFetch("/" + name));
      assetErrors.delete(name);
    } catch {
      assetErrors.add(name);
    } finally {
      fetching.delete(name);
      if (!disposed) render();
    }
  }
  function statText(row) {
    return "CPU " + percent(row?.cpuPercent) + " · " + t("memory") + " " + mb(row?.memUsageBytes);
  }
  async function loadStats() {
    if (!management() || fetchingStats || tab !== "containers" || !rows.length) return;
    fetchingStats = true;
    try {
      stats = new Map((await ctx.apiFetch("/stats")).map(row => [row.containerId, row]));
    } catch {
      stats.clear();
    } finally {
      fetchingStats = false;
      if (!disposed) for (const el of page.querySelectorAll("[data-dm-stat]")) el.textContent = statText(stats.get(el.dataset.dmStat));
    }
  }

  async function refresh() {
    const order = ++refreshOrder;
    try {
      const [inventory, settings] = await Promise.all([
        ctx.apiFetch("/inventory"),
        ctx.apiFetch("/settings"),
      ]);
      if (order !== refreshOrder || disposed) return;
      rows = inventory;
      prefs = settings;
      loadError = undefined;
    } catch (error) {
      if (order === refreshOrder) loadError = error.message;
    } finally {
      if (order === refreshOrder && !disposed) {
        loaded = true;
        render();
        void loadResource("images", true);
        if (tab !== "containers" && tab !== "images") void loadResource(tab, true);
        void loadStats();
      }
    }
  }
  function confirmManagement(action, input, subject, explanation) {
    if (busy) return;
    open(() => show(t("confirm") + " · " + subject, [node("p", explanation)], [
      button("cancel", () => dialog.close()),
      button("confirm", async () => {
        if (busy) return;
        dialog.close();
        busy = action;
        render();
        try {
          let run = await ctx.invokeAction("docker-manager." + action, input, false, true);
          while (!disposed && ["queued", "running"].includes(run.status)) {
            await delay();
            run = await ctx.getRun(run.run_id);
          }
          if (disposed) return;
          const result = run.result;
          const failed = result?.data?.items?.filter(item => !item.ok).map(item => item.containerName).join(", ");
          const label = run.status === "pending_approval" ? t("approval") :
            result?.ok ? t("done") : formatError(result?.summary);
          ctx.toast(label + (failed ? " · " + failed : ""));
        } catch (error) {
          if (!disposed) ctx.toast(formatError(error.message));
        } finally {
          busy = undefined;
          if (!disposed) await refresh();
        }
      }, { primary: true }),
    ]));
  }
  function checked(row) {
    const check = lookup.get(row.targetKey);
    return check?.imageId === row.imageId ? check : null;
  }
  function protectedTarget(row) {
    return row.protected || row.selfLocked;
  }
  function actionable(row) {
    return !protectedTarget(row) && checked(row)?.status === "update_available";
  }
  function availableRows() {
    const available = rows.filter(actionable);
    return chosen.size
      ? available.filter((row) => chosen.has(row.targetKey))
      : available;
  }

  async function execute(action, input, row) {
    const isCheck = action === "check_updates";
    const key = row?.targetKey;
    if (!isCheck)
      jobs.set(key, {
        phase: action === "apply_update" ? "pulling" : "tagging",
      });
    render();
    try {
      let run = await ctx.invokeAction(
        "docker-manager." + action,
        input,
        false,
        true,
      );
      while (!disposed && ["queued", "running"].includes(run.status)) {
        if (!isCheck) {
          const job = await ctx
            .apiFetch("/jobs/" + run.run_id)
            .catch(() => null);
          if (job) {
            jobs.set(key, job);
            render();
          }
        }
        await delay();
        run = await ctx.getRun(run.run_id);
      }
      if (disposed) return;
      if (run.status === "pending_approval") {
        if (!isCheck) jobs.set(key, { phase: "approval" });
        ctx.toast(t("approval"));
      } else if (isCheck && run.result?.ok) {
        for (const item of run.result.data.items) {
          lookup.set(item.targetKey, item);
          jobs.delete(item.targetKey);
        }
        ctx.toast(t("checked"));
      } else if (!isCheck && run.result?.data?.phase) {
        const result = run.result.data;
        const phase =
          result.phase === "updated" && action === "rollback_previous"
            ? "restored"
            : result.phase;
        jobs.set(key, { ...result, phase });
        lookup.delete(key);
        ctx.toast(result.error ? formatError(result.error) : t(phase));
      } else {
        ctx.toast(formatError(run.result?.summary));
        if (!isCheck)
          jobs.set(key, { phase: "failed", error: run.result?.summary });
      }
    } catch (error) {
      if (key) jobs.set(key, { phase: "failed", error: error.message });
      ctx.toast(formatError(error.message));
    }
  }
  async function operate(action, targets) {
    if (busy) return;
    busy = action;
    try {
      if (action === "check_updates") {
        const [targetKey] = targets;
        await execute(action, targetKey ? { targetKey } : {});
      } else
        for (const row of targets) {
          if (disposed) break;
          const check = checked(row);
          await execute(
            action,
            {
              targetKey: row.targetKey,
              ...(action === "apply_update" && {
                expectedCurrentImageId: row.imageId,
                expectedContainerId: row.containerId,
                targetImageId: check?.targetImageId,
              }),
            },
            row,
          );
          chosen.delete(row.targetKey);
          await refresh();
        }
    } finally {
      busy = undefined;
      if (!disposed) await refresh();
    }
  }
  function confirmChange(action, targets) {
    const isUpdate = action === "apply_update";
    open(() => {
      const list = node("ul");
      for (const row of targets) {
        const target = isUpdate
          ? checked(row)?.targetImageId
          : row.previousVersion;
        list.append(
          node(
            "li",
            row.containerName +
              " · " +
              row.image +
              " · " +
              short(row.imageId) +
              " → " +
              short(target),
          ),
        );
      }
      const details = isUpdate
        ? [node("p", t(prefs?.useProxy ? "proxy" : "direct"))]
        : [];
      show(
        t(isUpdate ? "confirmUpdate" : "confirmRollback"),
        [
          list,
          ...details,
          node("p", t(isUpdate ? "retained" : "rollbackNote")),
        ],
        [
          button("cancel", () => dialog.close()),
          button(
            "confirm",
            () => {
              dialog.close();
              void operate(action, targets);
            },
            { primary: true },
          ),
        ],
      );
    });
  }
  async function protect(targetKey, value) {
    try {
      await ctx.apiFetch("/protection", {
        method: "PUT",
        body: { targetKey, protected: value },
      });
      await refresh();
    } catch (error) {
      ctx.toast(formatError(error.message));
    }
  }
  function openConnection() {
    void ctx.apiFetch("/connection").then(current => {
      const grid=node("div",undefined,"dm-settings");
      function field(key,input){
        const label=node("label",undefined,"lm-field");
        label.append(node("span",t(key),"lm-label"),input);
        grid.append(label);
      }
      const mode=node("select",undefined,"lm-select");
      for(const [value,label] of [["auto","autoConnection"],["local","localConnection"],["agent","agentConnection"]]){
        const item=node("option",t(label));item.value=value;mode.append(item);
      }
      mode.value=current.connectionMode;
      field("connectionMode",mode);
      function control(key,value,type="text"){
        const input=node("input",undefined,"lm-input");input.type=type;input.value=value;field(key,input);return input;
      }
      const sock=control("dockerSocket",current.socket_path);
      const bin=control("dockerBinary",current.docker_bin);
      const roots=node("textarea",undefined,"lm-input");roots.value=current.compose_roots.join("\n");field("composeRoots",roots);
      const url=control("agentUrl",current.agent_url,"url");
      const token=control("agentToken","","password");token.autocomplete="new-password";
      show(t("connection"),[grid],[
        button("cancel",()=>dialog.close()),
        button("save",async()=>{
          if(!url.reportValidity())return;
          try {
            connection=await ctx.apiFetch("/connection",{method:"PUT",body:{connectionMode:mode.value,socket_path:sock.value.trim(),
              docker_bin:bin.value.trim(),compose_roots:roots.value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean),
              agent_url:url.value.trim(),...(token.value||!url.value?{agent_token:token.value}:{})}});
            lookup.clear();jobs.clear();assets.clear();chosen.clear();stats.clear();
            dialog.close();await refresh();
          }catch(error){ctx.toast(formatError(error.message));}
        },{primary:true}),
      ]);
    }).catch(error=>ctx.toast(formatError(error.message)));
  }
  function openSettings() {
    if (!prefs) return;
    const draft = { ...prefs };
    open(() => {
      const grid = node("div", undefined, "dm-form");
      const field = (label, input) => {
        const checkbox = input.type === "checkbox";
        const row = node("label", undefined, checkbox ? "lm-switch" : "lm-field");
        if (checkbox) row.append(input, t(label));
        else {
          input.classList.add("lm-input");
          row.append(node("span", t(label), "lm-label"), input);
        }
        grid.append(row);
      };
      const useProxy = node("input");
      useProxy.type = "checkbox";useProxy.className="lm-toggle";useProxy.setAttribute("role","switch");
      useProxy.checked = draft.useProxy;
      useProxy.onchange = () => {
        draft.useProxy = useProxy.checked;
      };
      field("proxy", useProxy);
      const proxyUrl = node("input");
      proxyUrl.type = "url";
      proxyUrl.value = draft.proxyUrl;
      proxyUrl.placeholder =
        prefs.capabilities?.defaultProxyUrl || t("defaultProxy");
      proxyUrl.oninput = () => {
        draft.proxyUrl = proxyUrl.value;
      };
      field("proxyUrl", proxyUrl);
      const timeout = node("input");
      timeout.type = "number";
      timeout.min = "1";
      timeout.max = "1800";
      timeout.value = draft.pullTimeoutSec;
      timeout.oninput = () => {
        draft.pullTimeoutSec = timeout.valueAsNumber;
      };
      field("timeout", timeout);
      const protection = node("div", undefined, "lm-actions");
      protection.append(
        button("protectAll", () => void protect(undefined, true)),
        button("unprotectAll", () => void protect(undefined, false)),
        node("span", t("selfLock"), "dm-muted"),
      );
      show(
        t("settings"),
        [grid, protection],
        [
          button("cancel", () => dialog.close()),
          button(
            "save",
            async () => {
              if (!proxyUrl.reportValidity() || !timeout.reportValidity())
                return;
              try {
                await ctx.apiFetch("/settings", {
                  method: "PUT",
                  body: {
                    useProxy: draft.useProxy,
                    proxyUrl: draft.proxyUrl.trim(),
                    pullTimeoutSec: draft.pullTimeoutSec,
                  },
                });
                lookup.clear();
                dialog.close();
                await refresh();
              } catch (error) {
                ctx.toast(formatError(error.message));
              }
            },
            { primary: true },
          ),
        ],
      );
    });
  }
  function stateOf(row) {
    return (
      jobs.get(row.targetKey)?.phase ??
      checked(row)?.status ??
      row.lastUpdate?.phase ??
      "unchecked"
    );
  }
  function matches(row) {
    const state = stateOf(row);
    return (
      (source === "all" || row.sourceType === source) &&
      (!search ||
        (row.containerName + " " + row.image + " " + (row.stack ?? ""))
          .toLowerCase()
          .includes(search.trim().toLowerCase())) &&
      (statusFilter === "all" ||
        (statusFilter === "guarded" && protectedTarget(row)) ||
        (statusFilter === "running" && row.state === "running") ||
        (statusFilter === "exited" && stopped(row)) ||
        (statusFilter === "attention" &&
          (["error", "failed", "check_logs", "starting"].includes(state) ||
            needsAttention(row))) ||
        state === statusFilter)
    );
  }
  function badge(id) {
    const tone = ["updated", "restored", "running", "healthy", "inUse"].includes(id) ? "is-ok"
      : ["starting", "update_available", "locked", "dangling"].includes(id) ? "is-warn"
      : ["check_logs", "error", "failed", "unhealthy"].includes(id) ? "is-danger" : "";
    return node("span", t(id), "lm-badge " + tone);
  }
  function filter(name, labels, value, onChange) {
    const select = node("select", undefined, "lm-select dm-filter");
    select.setAttribute("aria-label", t(name));
    for (const label of labels) {
      const option = node("option", t(label === "all" ? (name === "statusFilter" ? "allStatuses" : "allSources") : label));
      option.value = label;
      select.append(option);
    }
    select.value = value;
    select.onchange = () => {
      onChange(select.value);
      updateGroups(page.querySelector("#dm-panel"));
    };
    return select;
  }

  function containerRow(row) {
    const result = jobs.get(row.targetKey);
    const state = stateOf(row);
    const tr = node("article", undefined, "dm-container-row");
    tr.dataset.target = row.targetKey;
    const pick = node("div", undefined, "dm-pick");
    const box = node("input");
    box.type = "checkbox"; box.className="lm-check-input";
    box.setAttribute("aria-label", t("select") + " " + row.containerName);
    box.checked = chosen.has(row.targetKey);
    box.disabled = !actionable(row) || Boolean(busy);
    box.onchange = () => {
      if (box.checked) chosen.add(row.targetKey);
      else chosen.delete(row.targetKey);
      const batch=page.querySelector("[data-batch]");
      if(batch){const count=availableRows().length;batch.disabled=!count||Boolean(busy);batch.textContent=t("batch")+" ("+count+")";}
    };
    const pickLabel = node("label", undefined, "lm-check");
    pickLabel.append(box);
    pick.append(pickLabel);
    const container = node("div", undefined, "dm-container-name");
    const name = node("div", undefined, "dm-line");
    const stateTone = needsAttention(row) ? "danger" : row.state === "running" ? "ok" : "muted";
    const status = node("span", undefined, "dm-dot is-" + stateTone);
    status.setAttribute("role", "img");
    status.setAttribute("aria-label", t(row.state));
    status.title = t(row.state);
    const label = node("strong", row.containerName);
    label.title = row.containerName;
    name.append(status, label);
    const sub = node("div", undefined, "dm-line");
    if (row.healthStatus) sub.append(badge(row.healthStatus));
    else sub.append(badge(row.state));
    const ports = [...new Set(row.ports ?? [])];
    if (ports.length) {
      const value = node("span", ports.slice(0, 3).map(port => ":" + port).join(" ") +
        (ports.length > 3 ? " +" + (ports.length - 3) : ""), "dm-tag dm-port");
      value.title = ports.join(", ");
      sub.append(value);
    }
    container.append(name, sub);
    const image = node("div", undefined, "dm-container-image");
    const tag = node("code", row.image);
    tag.title = row.image;
    const version = checked(row)?.targetImageId;
    image.append(
      tag,
      node("small", short(row.imageId) +
        (version && version !== row.imageId ? " → " + short(version) : ""), "dm-muted"),
    );
    if (row.canRollback)
      image.append(
        node(
          "small",
          t("previous") + " " + short(row.previousVersion),
          "dm-muted dm-previous",
        ),
      );
    const progress = node("div", undefined, "dm-container-progress");
    progress.append(badge(state));
    const error =
      result?.error ?? checked(row)?.errorCode ?? row.lastUpdate?.error;
    if (error)
      progress.append(
        node(
          "small",
          formatError(error) +
            (strings[error] || error === "timeout" ? "" : " (" + error + ")"),
          "dm-muted",
        ),
      );
    if (state === "error")
      progress.append(
        button("retry", () => void operate("check_updates", [row.targetKey]), {
          disabled: Boolean(busy),
        }),
      );
    const usage = node("small", row.state === "running" ? statText(stats.get(row.containerId)) : "—", "dm-container-usage");
    if (row.state === "running") usage.dataset.dmStat = row.containerId;
    const permission = node("div", undefined, "dm-container-permission");
    if (row.selfLocked) {
      const lock = node("span", undefined, "dm-static-lock");
      lock.setAttribute("aria-label", t("locked"));
      lock.setAttribute("role", "img");
      lock.append(icon("lock"));
      permission.append(lock);
      permission.title = t("selfLock");
    } else {
      const toggle = button(
        row.protected ? "yes" : "no",
        () => void protect(row.targetKey, !row.protected),
        { disabled: Boolean(busy) },
      );
      toggle.className = "lm-switch";
      toggle.title = t(row.protected ? "yes" : "no");
      const track = node("span", undefined, "lm-switch-track");
      track.setAttribute("aria-hidden", "true");
      toggle.replaceChildren(track);
      toggle.setAttribute("role", "switch");
      toggle.setAttribute("aria-checked", String(row.protected));
      toggle.setAttribute(
        "aria-label",
        t("protection") + " · " + row.containerName,
      );
      permission.append(toggle);
    }
    const buttons = node("div", undefined, "dm-container-actions");
    const operation = stopped(row) ? "start" : "stop";
    const identified = { targetKey: row.targetKey, containerId: row.containerId };
    const locked = row.selfLocked || row.restoreOnly || Boolean(busy);
    if (management()) {
      const lifecycle = (action, glyph, disabled) => button(action, () =>
        confirmManagement("container_lifecycle", { ...identified, operation: action },
          t(action) + " · " + row.containerName, t("containerChange")), { glyph, iconOnly: true, disabled });
      buttons.append(
        lifecycle(operation, operation === "start" ? "play" : "stop", locked || (operation !== "start" && protectedTarget(row))),
        lifecycle("restart", "refresh", locked || protectedTarget(row)),
      );
    }
    buttons.append(button("logs", () => troubleshoot.logs(row), { glyph: "logs", iconOnly: true }));
    if (management()) buttons.append(button("details", () => troubleshoot.details(row), { glyph: "info", iconOnly: true }));
    buttons.append(button("update", () => confirmChange("apply_update", [row]), {
      disabled: !actionable(row) || Boolean(busy), glyph: "download", iconOnly: true,
    }));
    if (row.canRollback)
      buttons.append(
        button("rollback", () => confirmChange("rollback_previous", [row]), {
          disabled: protectedTarget(row) || Boolean(busy), glyph: "rollback", iconOnly: true,
        }),
      );
    if (management() && stopped(row) && !row.selfLocked && !row.restoreOnly) buttons.append(button("delete", () =>
      confirmManagement("remove_container", identified, row.containerName, t("removeContainerNote")),
      { glyph: "delete", iconOnly: true, disabled: protectedTarget(row) || Boolean(busy) }));
    tr.append(pick, container, image, progress, usage, permission, buttons);
    return tr;
  }

  function switchTab(next, focus = false) {
    tab = next;
    render();
    if (focus) page.querySelector("#dm-tab-" + next)?.focus();
    if (next === "containers") void loadStats();
    else void loadResource(next);
  }

  let renderedTab;
  function render() {
    if (disposed) return;
    const enter = renderedTab !== undefined && renderedTab !== tab;
    const previousPanel = page.querySelector("#dm-panel");
    renderedTab = tab;
    const activeSearch =
      document.activeElement?.classList.contains("dm-search");
    const cursor = activeSearch ? document.activeElement.selectionStart : null;
    const head = node("header", undefined, "lm-page-head");
    const toolbar = node("div", undefined, "dm-nav-row");
    const navigation = node("div", undefined, "lm-segmented dm-tabs");
    navigation.setAttribute("role", "tablist");
    navigation.setAttribute("aria-label", t("title"));
    const keys = Object.keys(tabs);
    for (const [key, glyph] of Object.entries(tabs)) {
      const option = button(key, () => switchTab(key, true), { glyph });
      option.className="dm-tab";option.id = "dm-tab-" + key;
      option.tabIndex = key === tab ? 0 : -1;
      option.setAttribute("role", "tab");
      option.setAttribute("aria-selected", String(key === tab));
      option.setAttribute("aria-pressed", String(key === tab));
      option.setAttribute("aria-controls", "dm-panel");
      option.addEventListener("keydown", event => {
        const index = keys.indexOf(key);
        const next = { ArrowLeft: keys[(index + keys.length - 1) % keys.length],
          ArrowRight: keys[(index + 1) % keys.length], Home: keys[0], End: keys.at(-1) }[event.key];
        if (next) { event.preventDefault(); switchTab(next, true); }
      });
      navigation.append(option);
    }
    const controls = node("div", undefined, "lm-actions dm-tools");
    const bulk = availableRows();
    const batch = button("batch", () => confirmChange("apply_update", availableRows()), {
      disabled: !bulk.length || Boolean(busy),
    });
    batch.dataset.batch="";
    batch.textContent += " (" + bulk.length + ")";
    controls.append(
      button("connection", openConnection, { disabled: Boolean(busy), glyph: "settings" }),
      button("check", () => void operate("check_updates", []), {
        primary: true, glyph: "refresh",
        disabled: !rows.length || Boolean(busy),
      }),
      batch,
      button("settings", openSettings, { disabled: !prefs || Boolean(busy), glyph: "settings" }),
      button("reload", () => void refresh(), { disabled: Boolean(busy), glyph: "refresh" }),
    );
    head.append(node("h1", t("title"), "lm-title"));
    if(connection)head.append(node("span",t(connection.activeMode==="agent"?"agentConnection":"localConnection"),"lm-badge"));
    toolbar.append(navigation, controls);
    const replacement = node("section", undefined, "dm-panel");
    replacement.id = "dm-panel";
    replacement.setAttribute("role", "tabpanel");
    replacement.setAttribute("aria-labelledby", "dm-tab-" + tab);
    const focusTab = page.contains(document.activeElement) && document.activeElement.getAttribute("role") === "tab";
    const strip=metrics({ t, node, rows, images: assets.get("images"), prefs,
      actionable: row => checked(row)?.status === "update_available", protectedTarget });
    if(previousPanel){
      page.querySelector("header.lm-page-head").replaceWith(head);
      page.querySelector(".dm-kpis").replaceWith(strip);
      page.querySelector(".dm-nav-row").replaceWith(toolbar);
      previousPanel.replaceWith(replacement);
    }else page.append(head,strip,toolbar,replacement);
    const panel = keepTabPanel(previousPanel, replacement, enter);
    if (focusTab) page.querySelector("#dm-tab-" + tab)?.focus({ preventScroll: true });
    if (tab !== "containers") {
      panel.append(resourcePanel(tab, assets.get(tab), assetErrors.has(tab), {
        t, node, button, badge, confirm: confirmManagement, reload: () => void loadResource(tab, true), busy: Boolean(busy), management: management(),
      }));
      return;
    }
    const filters = node("div", undefined, "dm-filters");
    const input = node("input", undefined, "lm-input dm-search");
    input.type = "search";
    input.placeholder = t("search");
    input.setAttribute("aria-label", t("search"));
    input.value = search;
    input.oninput = () => {
      search = input.value;
      updateGroups(panel);
    };
    filters.append(
      input,
      filter(
        "statusFilter", ["all", "running", "exited", "attention", "update_available", "guarded"],
        statusFilter,
        (item) => {
          statusFilter = item;
        },
      ),
      filter("sourceFilter", ["all", "compose", "standalone"], source, (item) => {
        source = item;
      }),
    );
    panel.append(filters);
    if (busy === "check_updates")
      panel.append(node("p", t("loading"), "lm-banner is-info"));
    if (loadError)
      panel.append(
        node(
          "p",
          t("unavailable") + " · " + formatError(loadError),
          "dm-muted",
        ),
      );
    if (!loaded && !loadError) panel.append(node("p", t("loading"), "lm-banner is-info"));
    if (activeSearch) {
      input.focus();
      try {
        input.setSelectionRange(cursor, cursor);
      } catch {
        /* search control */
      }
    }
    updateGroups(panel);
  }
  function updateGroups(panel){
    for(const item of panel.querySelectorAll(".dm-group,.lm-empty-state"))item.remove();
    const visible = rows
      .filter(matches)
      .sort(
        (a, b) =>
          (a.stack ?? "\uffff").localeCompare(b.stack ?? "\uffff") ||
          a.containerName.localeCompare(b.containerName),
      );
    if (loaded && !loadError && !visible.length) {
      const empty=node("div",undefined,"lm-empty lm-empty-state");
      empty.append(icon("refresh"),node("p",t("empty")),button("reload",()=>void refresh()));
      panel.append(empty); }
    const groups = new Map();
    for (const row of visible) {
      const group = row.sourceType === "compose" ? row.stack : null;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(row);
    }
    for (const [group, members] of groups) {
      const section = node("section", undefined, "lm-card dm-group");
      const groupHead = node("header", undefined, "dm-group-head");
      const heading = node("h2");
      const all = group ? rows.filter(row => row.stack === group) : rows.filter(row => row.sourceType === "standalone");
      const count = all.filter(row => row.state === "running").length;
      heading.append(icon(group ? "layers" : "box"), node("span", group ?? t("standalone")),
        node("small", count + "/" + all.length + " " + t("running"), "dm-group-count"));
      groupHead.append(heading);
      if (group && management()) {
        const commands = node("div", undefined, "dm-stack-actions");
        const guarded = all.some(protectedTarget);
        commands.append(button("composeFile", () => troubleshoot.compose(group), { glyph: "file" }));
        for (const [operation, glyph] of [["start", "play"], ["stop", "stop"], ["restart", "refresh"]]) {
          commands.append(button(operation, () => confirmManagement("stack_lifecycle", { stack: group, operation },
            t(operation) + " · " + group, t("stacking")), {
            glyph, iconOnly: operation !== "restart",
            disabled: Boolean(busy) || (operation === "start" ? all.every(row => !stopped(row) || row.selfLocked) : guarded),
            title: guarded && operation !== "start" ? t("service_protected") : undefined,
          }));
        }
        groupHead.append(commands);
      }
      const list = node("div", undefined, "dm-container-list");
      list.append(...members.map(containerRow));
      section.append(groupHead, list);
      panel.append(section);
    }
  }

  const unsubscribe = ctx.onLocaleChange((value) => {
    locale = value;
    render();
    dialogView?.();
  });
  render();
  void ctx.apiFetch("/connection").then(value=>{connection=value;if(!disposed)render();}).catch(()=>{});
  void refresh();
  const timer = setInterval(loadStats, 5000);
  return () => {
    disposed = true;
    releaseDialog?.();
    clearInterval(timer);
    unsubscribe?.();

    root.replaceChildren();
  };
}
