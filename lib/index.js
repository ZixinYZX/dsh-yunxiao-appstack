import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApi, describeError, isRecord, YunxiaoError } from "./core.js";
import { RunManager } from "./manager.js";
import {
  createProjexApi,
  defaultWorkitemsState,
  normalizeWorkitemsState,
  parseHhmm,
  formatHhmm,
  JOB_DEFS,
  CATCH_UP_MODES
} from "./workitems.js";
import { WorkitemManager } from "./workitem-manager.js";
const PACKAGE = "dsh-yunxiao-appstack";
const TOKEN_REF = "YUNXIAO_ACCESS_TOKEN";
const WORKITEM_TOKEN_REF = "YUNXIAO_WORKITEM_ACCESS_TOKEN";
const SERVICE = "yunxiaoAppstack";
const OUTPUT = { schema: { type: "object", additionalProperties: true }, render: (_args, value) => [{ type: "text", text: JSON.stringify(value) }] };
const AI_TOOL_SPECS = [
  { name: "yunxiao_list_apps", label: "\u5217\u51FA\u5E94\u7528", group: "\u5E94\u7528\u53D1\u5E03", risk: false, hint: "\u8BFB\u53D6 AppStack \u5E94\u7528\u53CA\u5E38\u7528\u6B21\u6570\uFF0C\u53EF\u6309\u9700\u56DE\u6E90\u5237\u65B0\u3002" },
  { name: "yunxiao_get_runs", label: "\u8BFB\u53D6\u8FD0\u884C\u8BB0\u5F55", group: "\u5E94\u7528\u53D1\u5E03", risk: false, hint: "\u67E5\u770B\u53D1\u5E03\u8FD0\u884C\u3001\u9636\u6BB5\u4EFB\u52A1\u3001\u90E8\u7F72\u5355\u4E0E\u5DF2\u4FDD\u5B58\u65E5\u5FD7\u3002" },
  { name: "yunxiao_deploy", label: "\u89E6\u53D1\u53D1\u5E03", group: "\u5E94\u7528\u53D1\u5E03", risk: true, hint: "\u89E6\u53D1\u4E00\u4E2A\u6216\u591A\u4E2A\u5E94\u7528\u7684\u53D1\u5E03\u6D41\u6C34\u7EBF\uFF0C\u9700\u7528\u6237\u786E\u8BA4\u3002" },
  { name: "yunxiao_create_deploy_order", label: "\u8865\u5EFA\u90E8\u7F72\u5355", group: "\u5E94\u7528\u53D1\u5E03", risk: true, hint: "\u5BF9\u672A\u81EA\u52A8\u5EFA\u5355\u7684\u8FD0\u884C\u8865\u5EFA\u90E8\u7F72\u5355\u5E76\u89E6\u53D1\u90E8\u7F72\uFF0C\u9700\u7528\u6237\u786E\u8BA4\u3002" },
  { name: "yunxiao_get_job_logs", label: "\u8BFB\u53D6\u4EFB\u52A1\u65E5\u5FD7", group: "\u5E94\u7528\u53D1\u5E03", risk: false, hint: "\u8BFB\u53D6\u4E00\u6B21\u53D1\u5E03\u4E2D\u67D0\u4E2A\u4EFB\u52A1\u7684\u65E5\u5FD7\u3002" },
  { name: "yunxiao_cancel_pipeline", label: "\u53D6\u6D88\u6D41\u6C34\u7EBF", group: "\u5E94\u7528\u53D1\u5E03", risk: true, hint: "\u53D6\u6D88\u672A\u7ED3\u675F\u7684\u53D1\u5E03\u6D41\u6C34\u7EBF\uFF0C\u9700\u7528\u6237\u786E\u8BA4\u3002" },
  { name: "yunxiao_list_envs", label: "\u5217\u51FA\u73AF\u5883", group: "\u5E94\u7528\u53D1\u5E03", risk: false, hint: "\u5217\u51FA\u6240\u9009\u5E94\u7528\u5171\u6709\u7684\u4E91\u6548\u73AF\u5883\u3002" },
  { name: "yunxiao_workitems_status", label: "\u4EFB\u52A1\u6D41\u8F6C\u72B6\u6001", group: "\u4EFB\u52A1\u6D41\u8F6C", risk: false, hint: "\u8BFB\u53D6\u5DE5\u4F5C\u9879\u81EA\u52A8\u6D41\u8F6C\u914D\u7F6E\u3001\u5B9A\u65F6\u4EFB\u52A1\u5F00\u5173\u4E0E\u6700\u8FD1\u8FD0\u884C\u7ED3\u679C\u3002" },
  { name: "yunxiao_workitems_today", label: "\u4ECA\u65E5\u5DE5\u4F5C\u9879", group: "\u4EFB\u52A1\u6D41\u8F6C", risk: false, hint: "\u5217\u51FA\u4ECA\u5929\u7684\u5DE5\u4F5C\u9879\u53CA\u4ECA\u65E5\u6D41\u8F6C\u7ED3\u679C\u3002" },
  { name: "yunxiao_workitems_run", label: "\u6267\u884C\u5DE5\u4F5C\u9879\u6D41\u8F6C", group: "\u4EFB\u52A1\u6D41\u8F6C", risk: true, hint: "\u7ACB\u5373\u6267\u884C\u4E00\u6B21\u5DE5\u4F5C\u9879\u6D41\u8F6C\u5E76\u767B\u8BB0\u5DE5\u65F6\uFF0C\u9700\u7528\u6237\u786E\u8BA4\u3002" }
];
const AI_TOOL_NAMES = AI_TOOL_SPECS.map((spec) => spec.name);
const TOOL_NAME_SET = new Set(AI_TOOL_NAMES);
function defaultAiToolsState() {
  return { enabled: true, disabled: [] };
}
function normalizeAiToolsState(raw) {
  if (!isRecord(raw)) return defaultAiToolsState();
  const enabled = typeof raw.enabled === "boolean" ? raw.enabled : true;
  const rawDisabled = raw.disabled;
  const disabled = Array.isArray(rawDisabled) ? AI_TOOL_NAMES.filter((name2) => rawDisabled.includes(name2)) : [];
  return { enabled, disabled };
}
function aiToolEnabled(cfg, name2) {
  return cfg.enabled && !cfg.disabled.includes(name2);
}
const name = PACKAGE;
const inject = ["tools", "credentials"];
function storageDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
  return path.join(home, "storages", PACKAGE);
}
function stateFile() {
  return path.join(storageDir(), "state.json");
}
function defaultState() {
  return { version: 1, organizationId: "", apps: [], appsFetchedAt: 0, favorites: {}, runs: [], workitems: defaultWorkitemsState(), aiTools: defaultAiToolsState() };
}
function loadState() {
  try {
    if (!fs.existsSync(stateFile())) return defaultState();
    const parsed = JSON.parse(fs.readFileSync(stateFile(), "utf8"));
    if (!isRecord(parsed)) return defaultState();
    const base = defaultState();
    const apps = Array.isArray(parsed.apps) ? parsed.apps.filter((app) => isRecord(app) && typeof app.name === "string") : [];
    const runs = Array.isArray(parsed.runs) ? parsed.runs.filter((run) => isRecord(run) && typeof run.id === "string") : [];
    const favorites = isRecord(parsed.favorites) ? parsed.favorites : {};
    return {
      ...base,
      ...parsed,
      organizationId: typeof parsed.organizationId === "string" ? parsed.organizationId.trim() : "",
      apps,
      favorites,
      runs,
      workitems: normalizeWorkitemsState(parsed.workitems),
      aiTools: normalizeAiToolsState(parsed.aiTools)
    };
  } catch {
    return defaultState();
  }
}
function saveState(state) {
  fs.mkdirSync(storageDir(), { recursive: true });
  const target = stateFile();
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmp, target);
}
const normalizeApp = (raw) => {
  const record = isRecord(raw) ? raw : {};
  const app = {
    name: String(record.name ?? record.appName ?? ""),
    id: String(record.id ?? record.appId ?? ""),
    description: String(record.description ?? "")
  };
  return app.name ? app : null;
};
const errorResult = (error) => ({ ok: false, error: describeError(error) });
const publicRun = (run) => ({
  id: run.id,
  appName: run.appName,
  envName: run.envName,
  branch: run.branch,
  pipelineRunId: run.pipelineRunId,
  pipelineId: run.pipelineId ?? null,
  workflowName: run.workflowName ?? "",
  workflowSn: run.workflowSn ?? "",
  stageSn: run.stageSn ?? "",
  status: run.status,
  createdAt: run.createdAt,
  updatedAt: run.updatedAt,
  jobs: run.jobs ?? [],
  logs: (run.logs ?? []).map((log) => ({ ...log, content: String(log.content ?? "").slice(0, 3e4) })),
  deployAttempt: run.deployAttempt ?? null,
  deployOrder: run.deployOrder ?? null,
  canceledPipeline: Boolean(run.canceledPipeline),
  canceledByUser: Boolean(run.canceledByUser),
  cancelError: run.cancelError ?? "",
  lastError: run.lastError ?? ""
});
const withFavorite = (state, app) => ({ ...app, favoriteCount: Number(state.favorites[app.name]?.count ?? 0) });
function apply(ctx) {
  const state = loadState();
  const credentials = ctx.get("credentials");
  const persist = (next) => saveState(next);
  const readToken = async () => {
    if (credentials) return (await credentials.resolve(TOKEN_REF))?.value ?? "";
    return process.env.YUNXIAO_ACCESS_TOKEN ?? "";
  };
  const api = createApi({ organizationId: () => state.organizationId, token: readToken });
  const manager = new RunManager({ api, state, save: persist });
  const readWorkitemToken = async () => {
    if (credentials) return (await credentials.resolve(WORKITEM_TOKEN_REF))?.value ?? "";
    return process.env.YUNXIAO_WORKITEM_ACCESS_TOKEN ?? "";
  };
  const workitemApi = createProjexApi({ organizationId: () => state.workitems.organizationId, token: readWorkitemToken });
  const workitemManager = new WorkitemManager({ api: workitemApi, state, save: (next) => persist(next) });
  let appsLoading = null;
  async function tokenStatus() {
    let hasToken = false;
    let masked = "";
    let writable = false;
    try {
      if (credentials) {
        const info = await credentials.describe(TOKEN_REF);
        hasToken = info.configured;
        masked = info.masked ?? "";
        writable = info.writable;
      } else {
        hasToken = Boolean(process.env.YUNXIAO_ACCESS_TOKEN);
        masked = hasToken ? "\u73AF\u5883\u53D8\u91CF" : "";
      }
    } catch {
    }
    return { hasToken, masked, writable, credentialStore: Boolean(credentials) };
  }
  async function status() {
    const token = await tokenStatus();
    return {
      ok: true,
      ...token,
      configured: token.hasToken && Boolean(state.organizationId),
      organizationId: state.organizationId,
      refreshedAt: state.appsFetchedAt || null,
      activeRuns: state.runs.filter((run) => !manager.isSettled(run)).length
    };
  }
  async function saveSettings(args = {}) {
    try {
      const org = typeof args.organizationId === "string" ? args.organizationId.trim() : "";
      const token = typeof args.token === "string" ? args.token.trim() : "";
      if (token && !credentials) {
        throw new Error("DSH \u51ED\u636E\u670D\u52A1\u4E0D\u53EF\u7528\uFF0C\u65E0\u6CD5\u5B89\u5168\u4FDD\u5B58\u8BBF\u95EE\u4EE4\u724C");
      }
      if (org) state.organizationId = org;
      persist(state);
      if (token) {
        await credentials.set(TOKEN_REF, token);
      }
      if (args.clearToken === true) {
        if (credentials) await credentials.unset(TOKEN_REF);
        else delete process.env.YUNXIAO_ACCESS_TOKEN;
      }
      return await status();
    } catch (error) {
      return errorResult(error);
    }
  }
  async function listApps(args = {}) {
    try {
      const force = args.refresh === true || args.force === true;
      if (!force && state.apps.length) {
        return { ok: true, apps: state.apps.map((app) => withFavorite(state, app)), refreshedAt: state.appsFetchedAt, cached: true };
      }
      if (appsLoading) return await appsLoading;
      appsLoading = (async () => {
        const rows = await api.listApps({ tags: Array.isArray(args.tags) ? args.tags.map(String) : [] });
        const seen = /* @__PURE__ */ new Map();
        for (const row of rows) {
          const app = normalizeApp(row);
          if (app) seen.set(app.name, app);
        }
        state.apps = [...seen.values()];
        state.appsFetchedAt = Date.now();
        persist(state);
        return { ok: true, apps: state.apps.map((app) => withFavorite(state, app)), refreshedAt: state.appsFetchedAt, cached: false };
      })();
      try {
        return await appsLoading;
      } finally {
        appsLoading = null;
      }
    } catch (error) {
      return errorResult(error);
    }
  }
  function buildSnapshot(args = {}) {
    const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
    let runs = state.runs;
    if (args.activeOnly === true) runs = runs.filter((run) => !manager.isSettled(run));
    return {
      ok: true,
      organizationId: state.organizationId,
      refreshedAt: state.appsFetchedAt || null,
      apps: state.apps.map((app) => withFavorite(state, app)),
      favorites: state.favorites,
      runs: runs.slice(0, limit).map(publicRun)
    };
  }
  function getSnapshot(args = {}) {
    try {
      return buildSnapshot(args);
    } catch (error) {
      return errorResult(error);
    }
  }
  async function listEnvironments(args = {}) {
    try {
      const names = [...new Set((Array.isArray(args.apps) ? args.apps : []).map((name2) => String(name2).trim()).filter(Boolean))];
      if (!names.length) return { ok: true, apps: [], environments: [] };
      const perApp = await Promise.all(names.map(async (appName) => [appName, await api.listEnvironments(appName)]));
      const merged = /* @__PURE__ */ new Map();
      for (const [appName, rows] of perApp) {
        for (const row of rows) {
          const record = isRecord(row) ? row : {};
          const name2 = String(record.name ?? "").trim();
          if (!name2) continue;
          const entry = merged.get(name2) ?? { name: name2, descriptiveName: String(record.descriptiveName ?? ""), state: String(record.state ?? ""), apps: [] };
          if (!entry.descriptiveName) entry.descriptiveName = String(record.descriptiveName ?? "");
          if (!entry.apps.includes(appName)) entry.apps.push(appName);
          merged.set(name2, entry);
        }
      }
      const all = [...merged.values()];
      return { ok: true, apps: names, environments: all.filter((env) => env.apps.length === names.length) };
    } catch (error) {
      return errorResult(error);
    }
  }
  async function execute(args = {}) {
    try {
      const envName = typeof args.envName === "string" ? args.envName.trim() : "";
      if (!envName) throw new Error("\u8BF7\u5148\u9009\u62E9\u76EE\u6807\u73AF\u5883");
      if (args.branch !== void 0 && args.branch !== null && typeof args.branch !== "string") throw new Error("\u5206\u652F\u53C2\u6570\u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
      const branch = typeof args.branch === "string" ? args.branch : "";
      const result = await manager.startWorkflows({ apps: args.apps, envName, branch });
      return { ...result, snapshot: buildSnapshot({ limit: 20 }).runs };
    } catch (error) {
      return errorResult(error);
    }
  }
  async function syncNow() {
    await manager.kick();
    return getSnapshot({ limit: 50 });
  }
  async function getJobLog(args = {}) {
    try {
      const run = manager.runById(String(args.runId ?? ""));
      if (!run) throw new Error("\u672A\u627E\u5230\u8BE5\u8FD0\u884C\u8BB0\u5F55");
      const entry = await manager.fetchLog(run, String(args.jobId ?? ""), String(args.name ?? ""));
      return { ok: true, log: entry };
    } catch (error) {
      return errorResult(error);
    }
  }
  async function cancelRun(args = {}) {
    try {
      const result = await manager.cancelRun(String(args.runId ?? ""));
      return { ...result, snapshot: buildSnapshot({ limit: 50 }).runs };
    } catch (error) {
      return errorResult(error);
    }
  }
  async function retryDeployOrder(args = {}) {
    try {
      const result = await manager.retryDeployOrder(String(args.runId ?? ""));
      return { ...result, snapshot: buildSnapshot({ limit: 50 }).runs };
    } catch (error) {
      return errorResult(error);
    }
  }
  function removeRun(args = {}) {
    try {
      manager.removeRun(String(args.runId ?? ""));
      return { ok: true };
    } catch (error) {
      return errorResult(error);
    }
  }
  async function workitemTokenStatus() {
    let hasToken = false;
    let masked = "";
    let writable = false;
    try {
      if (credentials) {
        const info = await credentials.describe(WORKITEM_TOKEN_REF);
        hasToken = info.configured;
        masked = info.masked ?? "";
        writable = info.writable;
      } else {
        hasToken = Boolean(process.env.YUNXIAO_WORKITEM_ACCESS_TOKEN);
        masked = hasToken ? "\u73AF\u5883\u53D8\u91CF" : "";
      }
    } catch {
    }
    return { hasToken, masked, writable, credentialStore: Boolean(credentials) };
  }
  function statusResolutionSummary(cache) {
    const projects = cache?.projects && typeof cache.projects === "object" ? cache.projects : {};
    const failed = [];
    let dynamic = 0;
    for (const [projectId, entry] of Object.entries(projects)) {
      const types = entry?.types && typeof entry.types === "object" ? Object.values(entry.types) : [];
      const hasResolved = types.some((type) => type?.resolved && Object.keys(type.resolved).length > 0);
      if (entry?.error || !hasResolved) failed.push({ projectId, name: entry?.name ?? "", error: entry?.error || "\u5DE5\u4F5C\u6D41\u4E2D\u672A\u5339\u914D\u5230\u72B6\u6001" });
      else dynamic++;
    }
    return { fetchedAt: cache?.fetchedAt || null, dynamicProjects: dynamic, fallbackProjects: failed.length, failedProjects: failed };
  }
  async function workitemSnapshot() {
    const st = state.workitems;
    const token = await workitemTokenStatus();
    const jobPublic = (key) => {
      const job = st.jobs[key];
      return { enabled: job.enabled, time: job.time, lastRunDate: job.lastRunDate, lastStatus: job.lastStatus, nextRunAt: workitemManager.nextRunAt(key) };
    };
    return {
      ok: true,
      configured: Boolean(st.organizationId && st.userId && token.hasToken),
      token,
      organizationId: st.organizationId,
      userId: st.userId,
      jobs: { start: jobPublic("start"), finish: jobPublic("finish") },
      catchUp: { ...st.catchUp },
      statusOverrides: { ...st.statusOverrides },
      statusResolution: statusResolutionSummary(st.statusCache),
      runs: (st.runs ?? []).slice(0, 30)
    };
  }
  async function saveWorkitemSettings(args = {}) {
    try {
      const st = state.workitems;
      const org = typeof args.organizationId === "string" ? args.organizationId.trim() : "";
      const user = typeof args.userId === "string" ? args.userId.trim() : "";
      const token = typeof args.token === "string" ? args.token.trim() : "";
      const clearToken = args.clearToken === true;
      if (token && !credentials) throw new Error("DSH \u51ED\u636E\u670D\u52A1\u4E0D\u53EF\u7528\uFF0C\u65E0\u6CD5\u5B89\u5168\u4FDD\u5B58\u8BBF\u95EE\u4EE4\u724C");
      const jobPatches = {};
      if (isRecord(args.jobs)) {
        const jobsInput = args.jobs;
        for (const key of Object.keys(JOB_DEFS)) {
          const patch = jobsInput[key];
          if (!isRecord(patch)) continue;
          const next = {};
          if (typeof patch.time === "string") next.time = formatHhmm(parseHhmm(patch.time));
          if (typeof patch.enabled === "boolean") next.enabled = patch.enabled;
          jobPatches[key] = next;
        }
      }
      let catchUpPatch = null;
      if (isRecord(args.catchUp)) {
        const catchUpInput = args.catchUp;
        catchUpPatch = {};
        if (catchUpInput.mode !== void 0) {
          if (typeof catchUpInput.mode !== "string" || !CATCH_UP_MODES.includes(catchUpInput.mode)) throw new YunxiaoError("\u8865\u8DD1\u7B56\u7565\u65E0\u6548");
          catchUpPatch.mode = catchUpInput.mode;
        }
        if (catchUpInput.windowHours !== void 0) {
          const hours = Number(catchUpInput.windowHours);
          if (!Number.isFinite(hours) || hours < 0.5 || hours > 24) throw new YunxiaoError("\u8865\u8DD1\u7A97\u53E3\u5E94\u4E3A 0.5\u201324 \u5C0F\u65F6");
          catchUpPatch.windowHours = hours;
        }
      }
      const overridePatch = {};
      if (isRecord(args.statusOverrides)) {
        const overridesInput = args.statusOverrides;
        for (const key of ["TODO", "IN_PROGRESS", "DONE"]) {
          const value = overridesInput[key];
          if (typeof value === "string") overridePatch[key] = value.trim();
        }
      }
      if (org) st.organizationId = org;
      if (user) st.userId = user;
      for (const [key, patch] of Object.entries(jobPatches)) {
        const job = st.jobs[key];
        if (patch.time) job.time = patch.time;
        if (typeof patch.enabled === "boolean") job.enabled = patch.enabled;
      }
      if (catchUpPatch) Object.assign(st.catchUp, catchUpPatch);
      if (Object.keys(overridePatch).length) Object.assign(st.statusOverrides, overridePatch);
      if (token) await credentials.set(WORKITEM_TOKEN_REF, token);
      if (clearToken) {
        if (credentials) await credentials.unset(WORKITEM_TOKEN_REF);
        else delete process.env.YUNXIAO_WORKITEM_ACCESS_TOKEN;
      }
      persist(state);
      return await workitemSnapshot();
    } catch (error) {
      return errorResult(error);
    }
  }
  async function runWorkitemJob(args = {}) {
    try {
      const job = String(args.job ?? "");
      if (!JOB_DEFS[job]) throw new YunxiaoError("job \u5FC5\u987B\u662F start \u6216 finish");
      const st = state.workitems;
      const token = await readWorkitemToken();
      if (!st.organizationId || !st.userId || !token) throw new YunxiaoError("\u5DE5\u4F5C\u9879\u81EA\u52A8\u5316\u5C1A\u672A\u914D\u7F6E\u5B8C\u6574\uFF08\u7EC4\u7EC7 ID\u3001\u7528\u6237 ID \u6216\u8BBF\u95EE\u4EE4\u724C\uFF09");
      const run = await workitemManager.runJob(job, { trigger: "manual" });
      return { ok: true, run, snapshot: await workitemSnapshot() };
    } catch (error) {
      return errorResult(error);
    }
  }
  async function previewTodayWorkitems(args = {}) {
    try {
      return await workitemManager.todayWorkitems({ fresh: args.fresh === true });
    } catch (error) {
      return errorResult(error);
    }
  }
  async function resolveWorkitemStatuses() {
    try {
      await workitemManager.resolveStatuses({ force: true });
      return await workitemSnapshot();
    } catch (error) {
      return errorResult(error);
    }
  }
  const toolEnabled = (name2) => aiToolEnabled(state.aiTools, name2);
  function aiToolsSnapshot() {
    const cfg = state.aiTools;
    return {
      ok: true,
      enabled: cfg.enabled,
      tools: AI_TOOL_SPECS.map((spec) => ({ ...spec, enabled: aiToolEnabled(cfg, spec.name) }))
    };
  }
  async function saveAiToolSettings(args = {}) {
    try {
      const next = normalizeAiToolsState(state.aiTools);
      if (args.enabled !== void 0) {
        if (typeof args.enabled !== "boolean") throw new YunxiaoError("enabled \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
        next.enabled = args.enabled;
      }
      if (args.tools !== void 0) {
        if (!isRecord(args.tools)) throw new YunxiaoError("tools \u5FC5\u987B\u662F\u5BF9\u8C61");
        const disabled = new Set(next.disabled);
        for (const [name2, value] of Object.entries(args.tools)) {
          if (!TOOL_NAME_SET.has(name2)) continue;
          if (typeof value !== "boolean") throw new YunxiaoError(`\u5DE5\u5177 ${name2} \u7684\u5F00\u5173\u5FC5\u987B\u662F\u5E03\u5C14\u503C`);
          if (value) disabled.delete(name2);
          else disabled.add(name2);
        }
        next.disabled = AI_TOOL_NAMES.filter((name2) => disabled.has(name2));
      }
      state.aiTools = next;
      persist(state);
      syncAiTools();
      return aiToolsSnapshot();
    } catch (error) {
      return errorResult(error);
    }
  }
  const service = { status, saveSettings, listApps, listEnvironments, getSnapshot, syncNow, execute, getJobLog, cancelRun, removeRun, retryDeployOrder, workitemSnapshot, saveWorkitemSettings, previewTodayWorkitems, runWorkitemJob, resolveWorkitemStatuses, aiToolsSnapshot, saveAiToolSettings };
  const wrapTool = (fn) => async (args, exec) => {
    try {
      return await fn(args ?? {}, exec);
    } catch (error) {
      return errorResult(error);
    }
  };
  const tools = [
    {
      name: "yunxiao_list_apps",
      description: "\u5217\u51FA\u4E91\u6548 AppStack \u5E94\u7528\u53CA\u5E38\u7528\u6B21\u6570\u3002refresh=true \u5F3A\u5236\u56DE\u6E90\uFF1B\u53EA\u8BFB\uFF0C\u4E0D\u4F1A\u89E6\u53D1\u90E8\u7F72\u3002",
      parameters: { type: "object", additionalProperties: true, properties: { refresh: { type: "boolean" }, tags: { type: "array", items: { type: "string" } } } },
      output: OUTPUT,
      timeoutMs: 7e4,
      execute: wrapTool(async (args) => {
        const res = await listApps({ refresh: args.refresh === true, tags: args.tags });
        if (!res.ok) return res;
        return { ok: true, refreshedAt: res.refreshedAt, cached: Boolean(res.cached), apps: res.apps };
      })
    },
    {
      name: "yunxiao_get_runs",
      description: "\u8BFB\u53D6\u4E91\u6548\u53D1\u5E03\u8FD0\u884C\u3001\u9636\u6BB5\u4EFB\u52A1\u3001\u81EA\u52A8\u90E8\u7F72\u5355\u4E0E\u5DF2\u4FDD\u5B58\u7684\u5931\u8D25\u65E5\u5FD7\u3002\u53EA\u8BFB\u3002",
      parameters: { type: "object", additionalProperties: true, properties: { activeOnly: { type: "boolean" }, limit: { type: "integer", minimum: 1, maximum: 50 } } },
      output: OUTPUT,
      timeoutMs: 15e3,
      execute: wrapTool(async (args) => {
        const snap = buildSnapshot({ activeOnly: args.activeOnly === true, limit: args.limit ?? 20 });
        return { ok: true, runs: snap.runs.map((run) => ({ ...run, logs: run.logs.map((log) => ({ ...log, content: log.content.slice(0, 6e3) })) })) };
      })
    },
    {
      name: "yunxiao_deploy",
      description: "\u89E6\u53D1\u4E91\u6548 AppStack \u53D1\u5E03\u6D41\u6C34\u7EBF\uFF0C\u5E76\u6309\u539F\u9879\u76EE\u89C4\u5219\u81EA\u52A8\u521B\u5EFA\u90E8\u7F72\u5355\u3002\u5199\u64CD\u4F5C\uFF1A\u4EC5\u5728\u7528\u6237\u660E\u786E\u786E\u8BA4\u4E86\u5E94\u7528\u3001\u73AF\u5883\u3001\u5206\u652F\u4E4B\u540E\u8C03\u7528\uFF0C\u5E76\u4E14\u5FC5\u987B\u4F20 confirmed=true\uFF1B\u73AF\u5883\u540D\u7528 yunxiao_list_envs \u4ECE\u5E94\u7528\u5B9E\u9645\u73AF\u5883\u8BFB\u53D6\uFF0C\u4E0D\u8981\u81EA\u884C\u731C\u6D4B\u6216\u6269\u5927\u5E94\u7528\u5217\u8868\u3002",
      parameters: {
        type: "object",
        additionalProperties: true,
        properties: { apps: { type: "array", items: { type: "string" }, description: "\u5DF2\u786E\u8BA4\u7684\u5E94\u7528\u540D\u5217\u8868" }, envName: { type: "string", description: "\u76EE\u6807\u73AF\u5883\u540D\uFF08yunxiao_list_envs \u8FD4\u56DE\u7684 environments[].name\uFF09" }, branch: { type: "string", description: "\u663E\u5F0F\u5206\u652F\uFF1B\u4E0D\u4F20\u5219\u6309\u73AF\u5883\u9ED8\u8BA4\u5206\u652F\uFF08test/dev\u2192\u540C\u540D\u5206\u652F\uFF0Cuat/prod\u2192master\uFF09\uFF0C\u5176\u4F59\u73AF\u5883\u4F7F\u7528\u6D41\u7A0B\u914D\u7F6E\u7684\u9ED8\u8BA4\u5206\u652F" }, confirmed: { type: "boolean", description: "\u7528\u6237\u662F\u5426\u5DF2\u786E\u8BA4\u672C\u6B21\u53D1\u5E03" } },
        required: ["apps", "envName", "confirmed"]
      },
      output: OUTPUT,
      timeoutMs: 12e4,
      execute: wrapTool(async (args) => {
        if (args.confirmed !== true) return { ok: false, error: "\u53D1\u5E03\u9700\u8981\u7528\u6237\u786E\u8BA4\uFF1B\u8BF7\u5148\u5411\u7528\u6237\u6838\u5BF9\u5E94\u7528\u3001\u73AF\u5883\u3001\u5206\u652F\uFF0C\u518D\u4F20 confirmed=true" };
        if (!Array.isArray(args.apps) || !args.apps.length) return { ok: false, error: "apps \u5FC5\u987B\u662F\u975E\u7A7A\u5E94\u7528\u540D\u6570\u7EC4" };
        return await execute({ apps: args.apps, envName: args.envName, branch: args.branch });
      })
    },
    {
      name: "yunxiao_create_deploy_order",
      description: "\u5BF9\u4E00\u6B21\u672A\u81EA\u52A8\u521B\u5EFA\u90E8\u7F72\u5355\u7684\u4E91\u6548\u53D1\u5E03\u8FD0\u884C\uFF08deployAttempt \u4E3A failed/skipped\uFF09\uFF0C\u6309\u8BE5\u8FD0\u884C\u91CC AppStack \u90E8\u7F72\u4EFB\u52A1\u7684\u73AF\u5883\u4E0E\u53C2\u6570\u624B\u52A8\u8865\u5EFA\u90E8\u7F72\u5355\u3002\u5199\u64CD\u4F5C\uFF1A\u4F1A\u771F\u5B9E\u521B\u5EFA\u90E8\u7F72\u5355\u5E76\u89E6\u53D1\u90E8\u7F72\uFF0C\u4EC5\u5728\u7528\u6237\u660E\u786E\u786E\u8BA4\u540E\u8C03\u7528\uFF0C\u5E76\u4E14\u5FC5\u987B\u4F20 confirmed=true\u3002",
      parameters: {
        type: "object",
        additionalProperties: true,
        properties: { runId: { type: "string", description: "\u8FD0\u884C\u8BB0\u5F55 ID\uFF08yunxiao_get_runs \u8FD4\u56DE\u7684 runs[].id\uFF09" }, confirmed: { type: "boolean", description: "\u7528\u6237\u662F\u5426\u5DF2\u786E\u8BA4\u8865\u5EFA\u90E8\u7F72\u5355" } },
        required: ["runId", "confirmed"]
      },
      output: OUTPUT,
      timeoutMs: 12e4,
      execute: wrapTool(async (args) => {
        if (args.confirmed !== true) return { ok: false, error: "\u8865\u5EFA\u90E8\u7F72\u5355\u9700\u8981\u7528\u6237\u786E\u8BA4\uFF0C\u8BF7\u4F20 confirmed=true" };
        return await retryDeployOrder({ runId: args.runId });
      })
    },
    {
      name: "yunxiao_get_job_logs",
      description: "\u8BFB\u53D6\u4E00\u6B21\u53D1\u5E03\u4E2D\u67D0\u4E2A\u4EFB\u52A1\u7684\u65E5\u5FD7\uFF1B\u4F20 jobId \u65F6\u5373\u65F6\u62C9\u53D6\uFF0C\u4E0D\u4F20\u5219\u8FD4\u56DE\u8BE5\u8FD0\u884C\u5DF2\u4FDD\u5B58\u7684\u4EFB\u52A1\u4E0E\u65E5\u5FD7\u3002\u53EA\u8BFB\u3002",
      parameters: { type: "object", additionalProperties: true, properties: { runId: { type: "string" }, jobId: { type: "string" }, name: { type: "string" } }, required: ["runId"] },
      output: OUTPUT,
      timeoutMs: 7e4,
      execute: wrapTool(async (args) => {
        if (args.jobId) {
          const res = await getJobLog(args);
          if (!res.ok) return res;
          return { ok: true, log: { ...res.log, content: res.log.content.slice(0, 2e4) } };
        }
        const run = state.runs.find((item) => item.id === args.runId);
        if (!run) return { ok: false, error: "\u672A\u627E\u5230\u8BE5\u8FD0\u884C\u8BB0\u5F55" };
        return { ok: true, pipelineRunId: run.pipelineRunId, status: run.status, jobs: run.jobs ?? [], logs: run.logs ?? [] };
      })
    },
    {
      name: "yunxiao_cancel_pipeline",
      description: "\u53D6\u6D88\u6B63\u5728\u8FD0\u884C\u7684\u4E91\u6548\u53D1\u5E03\u6D41\u6C34\u7EBF\u3002\u7834\u574F\u6027\u5199\u64CD\u4F5C\uFF1A\u4EC5\u5728\u7528\u6237\u660E\u786E\u8981\u6C42\u53D6\u6D88\u8BE5\u8FD0\u884C\u8BB0\u5F55\u540E\u8C03\u7528\uFF0C\u5E76\u4E14\u5FC5\u987B\u4F20 confirmed=true\u3002",
      parameters: { type: "object", additionalProperties: true, properties: { runId: { type: "string" }, confirmed: { type: "boolean" } }, required: ["runId", "confirmed"] },
      output: OUTPUT,
      timeoutMs: 7e4,
      execute: wrapTool(async (args) => {
        if (args.confirmed !== true) return { ok: false, error: "\u53D6\u6D88\u6D41\u6C34\u7EBF\u9700\u8981\u7528\u6237\u786E\u8BA4\uFF0C\u8BF7\u4F20 confirmed=true" };
        return await cancelRun({ runId: args.runId });
      })
    },
    {
      name: "yunxiao_list_envs",
      description: "\u53EA\u8BFB\u5217\u51FA\u6240\u9009\u5E94\u7528\u5171\u6709\u7684\u4E91\u6548\u73AF\u5883\uFF08\u73AF\u5883\u540D\u3001\u5C55\u793A\u540D\u4E0E\u72B6\u6001\uFF09\u3002\u53D1\u5E03\u524D\u5148\u7528\u5B83\u786E\u5B9A envName\uFF1B\u4E0D\u4F1A\u89E6\u53D1\u90E8\u7F72\u3002",
      parameters: { type: "object", additionalProperties: true, properties: { apps: { type: "array", items: { type: "string" }, description: "\u5E94\u7528\u540D\u5217\u8868" } }, required: ["apps"] },
      output: OUTPUT,
      timeoutMs: 7e4,
      execute: wrapTool(async (args) => await listEnvironments({ apps: args.apps }))
    },
    {
      name: "yunxiao_workitems_status",
      description: "\u8BFB\u53D6\u4E91\u6548\u5DE5\u4F5C\u9879\u81EA\u52A8\u6D41\u8F6C\u914D\u7F6E\u72B6\u6001\uFF1A\u4E24\u4E2A\u5B9A\u65F6\u4EFB\u52A1\u7684\u5F00\u5173\u3001\u65F6\u95F4\u4E0E\u4E0B\u6B21\u6267\u884C\u65F6\u95F4\uFF0C\u4EE5\u53CA\u6700\u8FD1\u8FD0\u884C\u7ED3\u679C\u3002\u53EA\u8BFB\uFF0C\u4E0D\u8FD4\u56DE\u4EE4\u724C\u3002",
      parameters: { type: "object", additionalProperties: true, properties: {} },
      output: OUTPUT,
      timeoutMs: 15e3,
      execute: wrapTool(async () => {
        const snap = await workitemSnapshot();
        return { ...snap, runs: (snap.runs ?? []).slice(0, 10) };
      })
    },
    {
      name: "yunxiao_workitems_today",
      description: "\u53EA\u8BFB\u5217\u51FA\u4ECA\u5929\u7684\u5DE5\u4F5C\u9879\uFF08\u8D1F\u8D23\u4EBA\u4E3A\u914D\u7F6E\u7684 userId\u3001\u8BA1\u5212\u5F00\u59CB\u65F6\u95F4\u4E3A\u4ECA\u5929\uFF0C\u8DE8\u5168\u90E8\u9879\u76EE\uFF09\uFF0C\u542B\u5F53\u524D\u72B6\u6001\u4E0E\u4ECA\u65E5\u6D41\u8F6C\u7ED3\u679C\u3002",
      parameters: { type: "object", additionalProperties: true, properties: {} },
      output: OUTPUT,
      timeoutMs: 18e4,
      execute: wrapTool(async () => await previewTodayWorkitems())
    },
    {
      name: "yunxiao_workitems_run",
      description: "\u7ACB\u5373\u6267\u884C\u4E00\u6B21\u4E91\u6548\u5DE5\u4F5C\u9879\u6D41\u8F6C\uFF08start=\u5F85\u5904\u7406\u2192\u5904\u7406\u4E2D\uFF1Bfinish=\u5904\u7406\u4E2D\u2192\u5DF2\u5B8C\u6210\u5E76\u767B\u8BB0\u5DE5\u65F6\uFF09\u3002\u5199\u64CD\u4F5C\uFF1A\u4F1A\u771F\u5B9E\u4FEE\u6539\u5DE5\u4F5C\u9879\u72B6\u6001\u5E76\u767B\u8BB0\u5DE5\u65F6\uFF0C\u4EC5\u5728\u7528\u6237\u660E\u786E\u786E\u8BA4\u540E\u8C03\u7528\uFF0C\u5E76\u4E14\u5FC5\u987B\u4F20 confirmed=true\u3002",
      parameters: { type: "object", additionalProperties: true, properties: { job: { type: "string", enum: ["start", "finish"], description: "\u4EFB\u52A1\u7C7B\u578B\uFF1Astart \u6216 finish" }, confirmed: { type: "boolean", description: "\u7528\u6237\u662F\u5426\u5DF2\u786E\u8BA4\u672C\u6B21\u6267\u884C" } }, required: ["job", "confirmed"] },
      output: OUTPUT,
      timeoutMs: 18e4,
      execute: wrapTool(async (args) => {
        if (args.confirmed !== true) return { ok: false, error: "\u6267\u884C\u5DE5\u4F5C\u9879\u6D41\u8F6C\u9700\u8981\u7528\u6237\u786E\u8BA4\uFF1B\u8BF7\u5148\u5411\u7528\u6237\u6838\u5BF9\u4EFB\u52A1\u7C7B\u578B\u4E0E\u5F71\u54CD\uFF0C\u518D\u4F20 confirmed=true" };
        return await runWorkitemJob(args);
      })
    }
  ];
  for (const tool of tools) {
    const run = tool.execute;
    tool.execute = async (args, exec) => {
      if (!toolEnabled(tool.name)) return { ok: false, error: `AI \u5DE5\u5177 ${tool.name} \u5DF2\u505C\u7528\uFF0C\u8BF7\u5728\u4E91\u6548\u5DE5\u4F5C\u53F0\u7684\u300CAI \u5DE5\u5177\u300D\u4E2D\u5F00\u542F` };
      try {
        return await run(args ?? {}, exec);
      } catch (error) {
        return errorResult(error);
      }
    };
  }
  const registered = /* @__PURE__ */ new Map();
  function syncAiTools() {
    for (const tool of tools) {
      const want = toolEnabled(tool.name);
      if (want && !registered.has(tool.name)) {
        const dispose = ctx.tools.register(tool);
        registered.set(tool.name, typeof dispose === "function" ? dispose : null);
      } else if (!want && registered.has(tool.name)) {
        const dispose = registered.get(tool.name);
        if (!dispose) continue;
        registered.delete(tool.name);
        try {
          dispose();
        } catch {
        }
      }
    }
  }
  syncAiTools();
  Object.defineProperty(service, "typertRemote", {
    configurable: false,
    enumerable: false,
    writable: false,
    value: { service, serviceKey: SERVICE, namespace: SERVICE }
  });
  ctx.provide(SERVICE, service);
  manager.start();
  workitemManager.start();
  const stop = () => {
    manager.stop();
    workitemManager.stop();
  };
  if (typeof ctx.effect === "function") ctx.effect(() => () => {
    stop();
  }, `${PACKAGE}: timers`);
  else ctx.on("dispose", stop);
}
export {
  AI_TOOL_NAMES,
  AI_TOOL_SPECS,
  aiToolEnabled,
  apply,
  defaultAiToolsState,
  inject,
  name,
  normalizeAiToolsState,
  stateFile
};
