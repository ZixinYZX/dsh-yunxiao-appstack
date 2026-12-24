const defaultSetInterval = (fn, ms) => setInterval(fn, ms);
const defaultClearInterval = (handle) => {
  clearInterval(handle);
};
const API_BASE = "https://openapi-rdc.aliyuncs.com";
const ENV_BRANCH_MAP = {
  \u6D4B\u8BD5: "test",
  \u5F00\u53D1: "dev",
  UAT: "master",
  \u751F\u4EA7: "master",
  test: "test",
  dev: "dev",
  uat: "master",
  prod: "master"
};
const ENVIRONMENTS = Object.keys(ENV_BRANCH_MAP);
const TERMINAL = /* @__PURE__ */ new Set(["SUCCESS", "FAIL", "FAILED", "CANCELED", "CANCELLED"]);
const DEPLOY_TERMINAL = /* @__PURE__ */ new Set(["SUCCESS", "FAILED", "FAIL", "CANCELED", "CANCELLED"]);
const COMMON = ["namespace", "function", "cpuLimit", "memoryLimit", "cpuRequest", "memoryRequest", "replicas", "nacosNamespace"];
class YunxiaoError extends Error {
  status;
  constructor(message, status = 0) {
    super(message);
    this.name = "YunxiaoError";
    this.status = status;
  }
}
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
function jsonRecord(value) {
  return isRecord(value) ? value : {};
}
function jsonList(value) {
  return Array.isArray(value) ? value : [];
}
function isAbortError(error) {
  return isRecord(error) && error.name === "AbortError";
}
const enc = (value) => encodeURIComponent(String(value));
const str = (value) => typeof value === "string" ? value.trim() : "";
function firstText(...values) {
  for (const value of values) {
    if (typeof value === "string" && value) return value;
  }
  return "";
}
function parseJson(value, fallback = null) {
  if (isRecord(value) || Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}
function getCodeSources(stage) {
  const stageRecord = jsonRecord(stage);
  const pipeline = isRecord(stageRecord.pipeline) ? stageRecord.pipeline : {};
  const cfg = isRecord(pipeline.pipeline) ? pipeline.pipeline : pipeline;
  const vo = isRecord(cfg.pipelineConfigVo) ? cfg.pipelineConfigVo : cfg;
  const sources = parseJson(vo.sources, []);
  if (!Array.isArray(sources)) return [];
  return sources.flatMap((source) => {
    const sourceRecord = jsonRecord(source);
    const data = jsonRecord(sourceRecord.data);
    const sign = firstText(sourceRecord.sign, sourceRecord.name);
    if (!sign) return [];
    return [{ sign, repo: typeof data.repo === "string" ? data.repo : null, defaultBranch: typeof data.branch === "string" ? data.branch : null }];
  });
}
function workflowEnvNames(workflow) {
  const names = /* @__PURE__ */ new Set();
  for (const stage of jsonList(jsonRecord(workflow).releaseStages)) {
    const yaml = jsonRecord(jsonRecord(stage).pipeline).pipelineYaml;
    if (typeof yaml !== "string" || !yaml) continue;
    for (const match of yaml.matchAll(/ENV_NAME['"]?\s*[:=]\s*['"]?([^\s'",}\]]+)/g)) {
      if (match[1]) names.add(match[1]);
    }
  }
  return [...names];
}
function pickWorkflow(workflows, envName) {
  if (!Array.isArray(workflows)) return null;
  const target = str(envName).toLowerCase();
  if (!target) return null;
  const items = workflows.filter(isRecord);
  const byName = items.find((item) => String(item.name ?? "").toLowerCase().includes(target));
  if (byName) return byName;
  return items.find((item) => workflowEnvNames(item).some((name) => {
    const value = name.toLowerCase();
    return value === target || value.split(/[-_]/).includes(target);
  })) ?? null;
}
function buildReleasePlan(workflows, envName, explicitBranch = "") {
  const envKey = str(envName);
  const workflow = pickWorkflow(workflows, envKey);
  if (!workflow) throw new YunxiaoError(`\u672A\u627E\u5230\u73AF\u5883\u300C${envKey}\u300D\u5BF9\u5E94\u7684\u53D1\u5E03\u6D41\u7A0B\uFF0C\u5DF2\u505C\u6B62\uFF0C\u672A\u89E6\u53D1\u4EFB\u4F55\u53D1\u5E03`);
  const stage = jsonRecord(jsonList(workflow.releaseStages)[0]);
  const workflowSn = typeof workflow.sn === "string" ? workflow.sn : "";
  const stageSn = typeof stage.sn === "string" ? stage.sn : "";
  if (!workflowSn || !stageSn) throw new YunxiaoError("\u53D1\u5E03\u6D41\u7A0B\u7F3A\u5C11 workflowSn \u6216 stageSn\uFF0C\u65E0\u6CD5\u89E6\u53D1");
  const sources = getCodeSources(stage);
  const mapped = ENV_BRANCH_MAP[envKey] || ENV_BRANCH_MAP[envKey.toLowerCase()] || "";
  const branch = str(explicitBranch) || mapped || sources.map((source) => source.defaultBranch).find(Boolean) || "";
  if (!branch) throw new YunxiaoError(`\u73AF\u5883\u300C${envKey}\u300D\u6CA1\u6709\u9ED8\u8BA4\u5206\u652F\uFF0C\u8BF7\u624B\u52A8\u586B\u5199\u5206\u652F`);
  const params = {};
  for (const source of sources) params[source.sign] = branch;
  const workflowName = typeof workflow.name === "string" && workflow.name ? workflow.name : workflowSn;
  return { workflowSn, stageSn, workflowName, branch, sources, params };
}
function isDeployJob(job) {
  const name = String(jsonRecord(job).name ?? "");
  return name.includes("AppStack") || name.includes("\u90E8\u7F72");
}
function isDeployTrigger(job) {
  const record = jsonRecord(job);
  return isDeployJob(job) && record.status === "RUNNING" && String(record.result ?? "").includes("\u8BF7\u70B9\u51FB\u4E0A\u65B9\u94FE\u63A5\u521B\u5EFA\u90E8\u7F72\u5355");
}
function allJobs(run) {
  const root = jsonRecord(run);
  const pipelineRun = isRecord(root.pipelineRun) ? root.pipelineRun : root;
  return jsonList(pipelineRun.stages).flatMap((stage) => {
    const stageRecord = jsonRecord(stage);
    const info = isRecord(stageRecord.stageInfo) ? stageRecord.stageInfo : stageRecord;
    return jsonList(info.jobs).map((job) => {
      const jobRecord = jsonRecord(job);
      return { ...jobRecord, stageName: typeof info.name === "string" ? info.name : "", stageStatus: typeof info.status === "string" ? info.status : "" };
    });
  });
}
function pipelineStatus(run) {
  const root = jsonRecord(run);
  const raw = isRecord(root.pipelineRun) ? root.pipelineRun : root;
  return String(raw.status ?? root.status ?? "UNKNOWN").toUpperCase();
}
function extractDeployEnv(job) {
  const jobParams = parseJson(jsonRecord(job).params, null);
  const step = isRecord(jobParams) ? jsonList(jobParams.steps)[0] : null;
  return str(jsonRecord(step).ENV_NAME);
}
function buildDeploymentSpec({ appName, orchestration, job, now = /* @__PURE__ */ new Date() }) {
  const jobParamsRaw = parseJson(jsonRecord(job).params, null);
  const jobParams = isRecord(jobParamsRaw) ? jobParamsRaw : null;
  const step = jobParams ? jsonRecord(jsonList(jobParams.steps)[0]) : null;
  const envName = step ? str(step.ENV_NAME) : "";
  if (!jobParams || !step || !envName) throw new YunxiaoError("\u65E0\u6CD5\u4ECE\u90E8\u7F72\u4EFB\u52A1\u53C2\u6570\u4E2D\u63D0\u53D6\u73AF\u5883\u540D\u79F0\uFF0C\u5DF2\u8DF3\u8FC7\u521B\u5EFA\u90E8\u7F72\u5355");
  const orchestrationRecord = jsonRecord(orchestration);
  const revision = jsonRecord(orchestrationRecord.revision);
  const sha = typeof revision.sha === "string" ? revision.sha : "";
  if (!sha) throw new YunxiaoError("\u65E0\u6CD5\u83B7\u53D6\u6700\u65B0\u7F16\u6392\u7248\u672C\u7684 revision.sha\uFF0C\u5DF2\u8DF3\u8FC7\u521B\u5EFA\u90E8\u7F72\u5355");
  const params = {};
  for (const key of COMMON) if (jobParams[key]) params[key] = jobParams[key];
  if (jobParams.javaOps) params.JAVA_OPTS = jobParams.javaOps;
  params.envName = envName;
  params.appName = appName;
  for (const item of jsonList(orchestrationRecord.placeholderList)) {
    const entry = jsonRecord(item);
    const name = typeof entry.name === "string" ? entry.name : "";
    if (name && entry.value && !(name in params)) params[name] = entry.value;
  }
  for (const item of jsonList(step.IMAGE_LIST)) {
    const entry = jsonRecord(item);
    const image = parseJson(entry.value, null);
    const label = typeof entry.label === "string" && entry.label ? entry.label : "backend";
    if (isRecord(image) && image.dockerUrl) params[`image.${label}`] = image.dockerUrl;
  }
  if (typeof step.CUSTOM_PARAMS === "string" && step.CUSTOM_PARAMS) {
    const custom = parseJson(decodeURIComponent(step.CUSTOM_PARAMS), null);
    if (isRecord(custom)) Object.assign(params, custom);
  }
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return {
    envName,
    orchestrationRevisionSha: sha,
    changeOrderName: `${stamp}-\u81EA\u52A8\u90E8\u7F72-flow`,
    // ponytail: a duplicate click on the same second can share a name; the automation key + API read-back remain authoritative.
    params,
    payload: {
      changeOrderName: `${stamp}-\u81EA\u52A8\u90E8\u7F72-flow`,
      type: "Deploy",
      deploymentChangedCheck: true,
      envs: { [envName]: { values: params } },
      orchestrationRevisionSha: sha,
      description: "\u81EA\u52A8\u521B\u5EFA\u7684\u90E8\u7F72\u5355"
    }
  };
}
function findFailedBuildJobs(run) {
  const root = jsonRecord(run);
  const pipelineRun = isRecord(root.pipelineRun) ? root.pipelineRun : root;
  const failed = [];
  for (const stage of jsonList(pipelineRun.stages)) {
    const stageRecord = jsonRecord(stage);
    const info = isRecord(stageRecord.stageInfo) ? stageRecord.stageInfo : stageRecord;
    const stageName = String(info.name ?? "");
    if (info.status !== "FAIL" && info.status !== "FAILED") continue;
    if (!/(构建|build|编译|compile)/i.test(stageName)) continue;
    for (const job of jsonList(info.jobs)) {
      const jobRecord = jsonRecord(job);
      if (jobRecord.status === "FAIL" || jobRecord.status === "FAILED") failed.push({ ...jobRecord, stageName });
    }
  }
  return failed;
}
function describeError(error) {
  if (isAbortError(error)) return "\u8BF7\u6C42\u8D85\u65F6\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u6216\u7A0D\u540E\u91CD\u8BD5";
  return error instanceof Error ? error.message : String(error);
}
function createApi({ organizationId = () => "", token, fetchImpl = globalThis.fetch, timeoutMs = 6e4, baseUrl = API_BASE } = {}) {
  if (typeof fetchImpl !== "function") throw new YunxiaoError("\u5F53\u524D\u8FD0\u884C\u73AF\u5883\u4E0D\u652F\u6301 fetch");
  const org = () => {
    const value = str(typeof organizationId === "function" ? organizationId() : organizationId);
    if (!value) throw new YunxiaoError("\u5C1A\u672A\u914D\u7F6E\u7EC4\u7EC7 ID");
    return value;
  };
  const resolveToken = async () => str(typeof token === "function" ? await token() : token);
  async function request(method, path, { query, body, auth = true } = {}) {
    const url = new URL(baseUrl + path);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== void 0 && value !== null && value !== "") url.searchParams.set(key, String(value));
    }
    const headers = { Accept: "application/json" };
    if (auth) {
      const secret = await resolveToken();
      if (!secret) throw new YunxiaoError("\u5C1A\u672A\u914D\u7F6E\u4E91\u6548\u8BBF\u95EE\u4EE4\u724C\uFF0C\u8BF7\u5148\u5728\u4E91\u6548 AppStack \u5DE5\u4F5C\u53F0\u5B8C\u6210\u8BBE\u7F6E");
      headers["x-yunxiao-token"] = secret;
    }
    if (body !== void 0) headers["Content-Type"] = "application/json";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    let response;
    try {
      response = await fetchImpl(url, { method, headers, body: body === void 0 ? void 0 : JSON.stringify(body), signal: controller.signal });
    } catch (error) {
      if (isAbortError(error)) throw new YunxiaoError("\u4E91\u6548\u63A5\u53E3\u8BF7\u6C42\u8D85\u65F6");
      throw new YunxiaoError(`\u4E91\u6548\u63A5\u53E3\u8FDE\u63A5\u5931\u8D25\uFF1A${describeError(error)}`);
    } finally {
      clearTimeout(timer);
    }
    const raw = await response.text();
    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = null;
      }
    }
    const payload = jsonRecord(data);
    if (!response.ok) {
      const payloadError = jsonRecord(payload.error);
      let message = firstText(payload.errorMessage, payload.message, payload.errorMsg, payloadError.message) || raw.slice(0, 300) || response.statusText;
      if (auth) message = message.replaceAll(await resolveToken(), "***");
      if (response.status === 401) throw new YunxiaoError(`\u4E91\u6548\u8BA4\u8BC1\u5931\u8D25\uFF08401\uFF09\uFF0C\u8BF7\u68C0\u67E5\u8BBF\u95EE\u4EE4\u724C\uFF1A${message}`, 401);
      if (response.status === 403) throw new YunxiaoError(`\u4E91\u6548\u6743\u9650\u4E0D\u8DB3\uFF08403\uFF09\uFF1A${message}`, 403);
      if (response.status === 404) throw new YunxiaoError(`\u4E91\u6548\u8D44\u6E90\u672A\u627E\u5230\uFF08404\uFF09\uFF1A${message}`, 404);
      throw new YunxiaoError(`\u4E91\u6548\u63A5\u53E3\u9519\u8BEF\uFF08${response.status}\uFF09\uFF1A${message}`, response.status);
    }
    if (isRecord(data) && (data.success === false || data.code && !["200", "0", "OK", "SUCCESS"].includes(String(data.code)) && !data.pipelineRun && !data.data && !Array.isArray(data))) {
      const message = firstText(payload.errorMessage, payload.message, payload.errorMsg) || String(data.code ?? "");
      throw new YunxiaoError(`\u4E91\u6548\u63A5\u53E3\u8FD4\u56DE\u5931\u8D25\uFF1A${message}`);
    }
    return data ?? {};
  }
  const root = () => `/oapi/v1/appstack/organizations/${enc(org())}`;
  const app = (name) => `${root()}/apps/${enc(name)}`;
  return {
    async listApps({ tags = [] } = {}) {
      const apps = [];
      let nextToken;
      for (let page = 0; page < 1e3; page++) {
        const query = { pagination: "keyset", orderBy: "id", sort: "asc", perPage: 100, nextToken };
        if (tags.length) query.tags = tags.join(",");
        const payload = jsonRecord(await request("GET", `${root()}/apps:search`, { query }));
        const rows = payload.data ?? payload.items ?? payload.apps ?? [];
        if (Array.isArray(rows)) apps.push(...rows);
        nextToken = payload.nextToken ? String(payload.nextToken) : void 0;
        if (!nextToken) break;
      }
      return apps;
    },
    async listEnvironments(appName) {
      const envs = [];
      let nextToken;
      for (let page = 0; page < 100; page++) {
        const payload = jsonRecord(await request("GET", `${app(appName)}/envs`, { query: { pagination: "keyset", perPage: 100, orderBy: "id", sort: "asc", nextToken } }));
        const rows = payload.data ?? payload.items ?? payload.envs ?? [];
        if (Array.isArray(rows)) envs.push(...rows);
        nextToken = payload.nextToken ? String(payload.nextToken) : void 0;
        if (!nextToken) break;
      }
      return envs;
    },
    listWorkflows: (appName) => request("GET", `${app(appName)}/releaseWorkflows`),
    executeStage: (appName, workflowSn, stageSn, params) => request("POST", `${app(appName)}/releaseWorkflows/${enc(workflowSn)}/releaseStages/${enc(stageSn)}:execute`, { body: { params } }),
    getPipelineRun: (run) => request("GET", `${app(run.appName)}/releaseWorkflows/${enc(run.workflowSn)}/releaseStages/${enc(run.stageSn)}/executions/${enc(run.pipelineRunId)}:getPipelineRun`),
    getJobLog: (run, jobId) => request("GET", `${app(run.appName)}/releaseWorkflows/${enc(run.workflowSn)}/releaseStages/${enc(run.stageSn)}/executions/${enc(run.pipelineRunId)}:pipelineJobLog`, { query: { jobId } }),
    getLatestOrchestration: (appName, envName) => request("GET", `${app(appName)}/envs/${enc(envName)}/orchestration:latestAvailable`),
    createChangeOrder: (appName, payload) => request("POST", `${app(appName)}/changeOrders`, { body: payload }),
    getChangeOrder: (appName, sn) => request("GET", `${app(appName)}/changeOrders/${enc(sn)}`),
    cancelExecution: (run) => request("POST", `${app(run.appName)}/releaseWorkflows/${enc(run.workflowSn)}/releaseStages/${enc(run.stageSn)}/executions/${enc(run.pipelineRunId)}:cancel`)
  };
}
export {
  API_BASE,
  DEPLOY_TERMINAL,
  ENVIRONMENTS,
  ENV_BRANCH_MAP,
  TERMINAL,
  YunxiaoError,
  allJobs,
  buildDeploymentSpec,
  buildReleasePlan,
  createApi,
  defaultClearInterval,
  defaultSetInterval,
  describeError,
  extractDeployEnv,
  findFailedBuildJobs,
  firstText,
  getCodeSources,
  isAbortError,
  isDeployJob,
  isDeployTrigger,
  isRecord,
  jsonList,
  jsonRecord,
  pickWorkflow,
  pipelineStatus,
  workflowEnvNames
};
