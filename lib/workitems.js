import { API_BASE, YunxiaoError, describeError, firstText, isAbortError, isRecord, jsonList, jsonRecord } from "./core.js";
const DEFAULT_STATUS_IDS = { TODO: "100005", IN_PROGRESS: "100010", DONE: "100014" };
const WORK_TYPE = "\u540E\u7AEF";
const HOLIDAY_API_URLS = [
  "https://www.timor.cn/api/holiday/info/{}",
  "https://timor.tech/api/holiday/info/{}"
];
const enc = (value) => encodeURIComponent(String(value));
const str = (value) => typeof value === "string" ? value.trim() : "";
const pad2 = (value) => String(value).padStart(2, "0");
function shanghaiParts(now = /* @__PURE__ */ new Date()) {
  const shifted = new Date(now.getTime() + 8 * 3600 * 1e3);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hours = shifted.getUTCHours();
  const minutes = shifted.getUTCMinutes();
  const seconds = shifted.getUTCSeconds();
  return {
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    timeStr: `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`,
    minutes: hours * 60 + minutes
  };
}
const STATUS_ALIASES = {
  TODO: ["TODO", "\u5F85\u5904\u7406"],
  IN_PROGRESS: ["IN_PROGRESS", "\u5904\u7406\u4E2D", "\u8FDB\u884C\u4E2D"],
  DONE: ["DONE", "\u5DF2\u5B8C\u6210"]
};
function canonicalStatusKey(status) {
  if (!isRecord(status)) return null;
  const candidates = [status.nameEn, status.name, status.displayName].filter((value) => typeof value === "string").map((value) => value.trim().toUpperCase());
  for (const [key, aliases] of Object.entries(STATUS_ALIASES)) {
    if (aliases.some((alias) => candidates.includes(alias.toUpperCase()))) return key;
  }
  return null;
}
function resolveStatusMapFromWorkflow(workflow) {
  const out = {};
  for (const status of jsonList(jsonRecord(workflow).statuses)) {
    const key = canonicalStatusKey(status);
    const id = isRecord(status) ? status.id : void 0;
    if (key && out[key] === void 0 && id != null) out[key] = String(id);
  }
  return out;
}
function customFieldValue(item, fieldName) {
  const fields = jsonList(jsonRecord(item).customFieldValues);
  const field = fields.find((entry) => isRecord(entry) && entry.fieldName === fieldName);
  const values = isRecord(field) ? jsonList(field.values) : [];
  const value = jsonRecord(values[0]).displayValue;
  return value == null ? "" : String(value);
}
function planStartDate(item) {
  const raw = customFieldValue(item, "\u8BA1\u5212\u5F00\u59CB\u65F6\u95F4").trim();
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : "";
}
function planStartRaw(item) {
  return customFieldValue(item, "\u8BA1\u5212\u5F00\u59CB\u65F6\u95F4").trim();
}
function expectedHours(item) {
  const raw = customFieldValue(item, "\u9884\u8BA1\u5DE5\u65F6").trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}
function hasEffortToday(records, dateStr, hours) {
  for (const raw of Array.isArray(records) ? records : []) {
    const record = jsonRecord(raw);
    if (String(record.gmtCreate ?? "").startsWith(dateStr) && Number(record.actualTime) === hours) return true;
  }
  return false;
}
function buildEffortPayload(item, now = /* @__PURE__ */ new Date()) {
  const hours = expectedHours(item);
  if (hours == null) throw new YunxiaoError("\u300C\u9884\u8BA1\u5DE5\u65F6\u300D\u4E3A\u7A7A\u6216\u65E0\u6548\uFF0C\u672A\u767B\u8BB0\u5DE5\u65F6");
  const { dateStr, timeStr } = shanghaiParts(now);
  return { actualTime: hours, gmtStart: `${dateStr} 09:00:00`, gmtEnd: `${dateStr} ${timeStr}`, workType: WORK_TYPE };
}
async function getHolidayInfo(dateStr, { fetchImpl = globalThis.fetch, timeoutMs = 1e4 } = {}) {
  for (const template of HOLIDAY_API_URLS) {
    const url = template.replace("{}", encodeURIComponent(String(dateStr)));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const response = await fetchImpl(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = JSON.parse(await response.text());
      const record = jsonRecord(result);
      if (record.code !== 0) throw new Error("\u63A5\u53E3\u8FD4\u56DE\u5F02\u5E38");
      const type = jsonRecord(record.type);
      const holiday = jsonRecord(record.holiday);
      return { isHoliday: Boolean(holiday.holiday) || type.type === 2, name: String(holiday.name || type.name || ""), checked: true };
    } catch {
    } finally {
      clearTimeout(timer);
    }
  }
  return { isHoliday: false, name: "", checked: false };
}
function asList(data, keys) {
  if (Array.isArray(data)) return data;
  if (isRecord(data)) {
    for (const key of keys) if (Array.isArray(data[key])) return data[key];
  }
  return null;
}
const JOB_DEFS = {
  start: { label: "\u5F85\u5904\u7406 \u2192 \u5904\u7406\u4E2D", from: "TODO", to: "IN_PROGRESS", defaultTime: "09:00" },
  finish: { label: "\u5904\u7406\u4E2D \u2192 \u5DF2\u5B8C\u6210 + \u767B\u8BB0\u5DE5\u65F6", from: "IN_PROGRESS", to: "DONE", defaultTime: "18:00" }
};
const JOB_KEYS = ["start", "finish"];
const CATCH_UP_MODES = ["off", "sameDay", "window"];
const GRACE_MINUTES = 2;
function parseHhmm(value) {
  const raw = String(value ?? "").trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) throw new YunxiaoError("\u65F6\u95F4\u683C\u5F0F\u5E94\u4E3A HH:mm");
  const [hours, minutes] = raw.split(":").map(Number);
  return hours * 60 + minutes;
}
function formatHhmm(minutes) {
  const value = (Math.trunc(Number(minutes)) % 1440 + 1440) % 1440;
  return `${pad2(Math.floor(value / 60))}:${pad2(value % 60)}`;
}
function nextRunAt(time, now = /* @__PURE__ */ new Date()) {
  const { dateStr } = shanghaiParts(now);
  const target = Date.parse(`${dateStr}T${formatHhmm(parseHhmm(time))}:00+08:00`);
  return new Date(target > now.getTime() ? target : target + 24 * 3600 * 1e3);
}
function hasSchedulePassedToday(time, now = /* @__PURE__ */ new Date()) {
  return shanghaiParts(now).minutes >= parseHhmm(time);
}
function shouldRunScheduled({ time, lastRunDate = "", now = /* @__PURE__ */ new Date(), catchUp = { mode: "sameDay", windowHours: 2 } }) {
  const parts = shanghaiParts(now);
  if (lastRunDate === parts.dateStr) return null;
  const target = parseHhmm(time);
  if (parts.minutes < target) return null;
  const delta = parts.minutes - target;
  if (delta <= GRACE_MINUTES) return "on-time";
  if (catchUp?.mode === "sameDay") return "catch-up";
  if (catchUp?.mode === "window" && delta <= Number(catchUp.windowHours) * 60) return "catch-up";
  return "missed";
}
function defaultWorkitemsState(overrides = {}) {
  const base = {
    organizationId: "",
    userId: "",
    jobs: {
      start: { enabled: false, time: JOB_DEFS.start.defaultTime, lastRunDate: "", lastStatus: "idle" },
      finish: { enabled: false, time: JOB_DEFS.finish.defaultTime, lastRunDate: "", lastStatus: "idle" }
    },
    catchUp: { mode: "sameDay", windowHours: 2 },
    statusOverrides: { TODO: "", IN_PROGRESS: "", DONE: "" },
    statusCache: { organizationId: "", fetchedAt: 0, projects: {} },
    runs: []
  };
  const input = isRecord(overrides) ? overrides : {};
  const jobsInput = isRecord(input.jobs) ? input.jobs : {};
  return {
    ...base,
    ...input,
    jobs: {
      start: { ...base.jobs.start, ...jsonRecord(jobsInput.start) },
      finish: { ...base.jobs.finish, ...jsonRecord(jobsInput.finish) }
    },
    catchUp: { ...base.catchUp, ...jsonRecord(input.catchUp) },
    statusOverrides: { ...base.statusOverrides, ...jsonRecord(input.statusOverrides) },
    statusCache: isRecord(input.statusCache) ? input.statusCache : base.statusCache,
    runs: Array.isArray(input.runs) ? input.runs : base.runs
  };
}
function normalizeWorkitemsState(raw) {
  const input = isRecord(raw) ? raw : {};
  const base = defaultWorkitemsState();
  const jobs = {};
  const jobsInput = isRecord(input.jobs) ? input.jobs : {};
  for (const key of JOB_KEYS) {
    const item = isRecord(jobsInput[key]) ? jobsInput[key] : {};
    let time = base.jobs[key].time;
    if (typeof item.time === "string") {
      try {
        time = formatHhmm(parseHhmm(item.time));
      } catch {
        time = base.jobs[key].time;
      }
    }
    const lastStatus = typeof item.lastStatus === "string" && item.lastStatus ? item.lastStatus : "idle";
    jobs[key] = {
      enabled: item.enabled === true,
      time,
      // lastStatus idle 表示从未执行过；此时残留的 lastRunDate（旧版本开启开关时写入）不应阻止今天的补跑。
      lastRunDate: lastStatus === "idle" ? "" : typeof item.lastRunDate === "string" ? item.lastRunDate.trim() : "",
      lastStatus
    };
  }
  const catchUpInput = isRecord(input.catchUp) ? input.catchUp : {};
  const mode = typeof catchUpInput.mode === "string" && CATCH_UP_MODES.includes(catchUpInput.mode) ? catchUpInput.mode : base.catchUp.mode;
  const hours = Number(catchUpInput.windowHours);
  const windowHours = Number.isFinite(hours) && hours >= 0.5 && hours <= 24 ? hours : base.catchUp.windowHours;
  const overridesInput = isRecord(input.statusOverrides) ? input.statusOverrides : {};
  const statusOverrides = {};
  for (const key of Object.keys(base.statusOverrides)) {
    const value = overridesInput[key];
    statusOverrides[key] = typeof value === "string" ? value.trim() : "";
  }
  const cacheInput = isRecord(input.statusCache) ? input.statusCache : {};
  const statusCache = {
    organizationId: typeof cacheInput.organizationId === "string" ? cacheInput.organizationId : "",
    fetchedAt: Number.isFinite(Number(cacheInput.fetchedAt)) ? Number(cacheInput.fetchedAt) : 0,
    projects: isRecord(cacheInput.projects) ? cacheInput.projects : {}
  };
  const runs = jsonList(input.runs).filter((item) => isRecord(item) && typeof item.id === "string");
  return {
    organizationId: typeof input.organizationId === "string" ? input.organizationId.trim() : "",
    userId: typeof input.userId === "string" ? input.userId.trim() : "",
    jobs,
    catchUp: { mode, windowHours },
    statusOverrides,
    statusCache,
    runs
  };
}
function statusIdsForKey(projectCache, key, statusOverrides = {}) {
  const overrideValue = statusOverrides?.[key];
  const override = typeof overrideValue === "string" ? overrideValue.trim() : "";
  if (override) return [override];
  const types = isRecord(projectCache) && isRecord(projectCache.types) ? projectCache.types : {};
  const ids = [];
  for (const type of Object.values(types)) {
    const id = isRecord(type) && isRecord(type.resolved) ? type.resolved[key] : void 0;
    if (id && !ids.includes(String(id))) ids.push(String(id));
  }
  if (ids.length) return ids;
  return DEFAULT_STATUS_IDS[key] ? [DEFAULT_STATUS_IDS[key]] : [];
}
function targetStatusIdFor(projectCache, typeId, key, statusOverrides = {}) {
  const overrideValue = statusOverrides?.[key];
  const override = typeof overrideValue === "string" ? overrideValue.trim() : "";
  if (override) return override;
  const types = isRecord(projectCache) && isRecord(projectCache.types) ? projectCache.types : {};
  const type = typeof typeId === "string" && isRecord(types[typeId]) ? types[typeId] : {};
  const resolved = isRecord(type.resolved) ? type.resolved[key] : void 0;
  return resolved ? String(resolved) : DEFAULT_STATUS_IDS[key] ?? "";
}
function createProjexApi({ organizationId = () => "", token, fetchImpl = globalThis.fetch, timeoutMs = 6e4, baseUrl = API_BASE } = {}) {
  if (typeof fetchImpl !== "function") throw new YunxiaoError("\u5F53\u524D\u8FD0\u884C\u73AF\u5883\u4E0D\u652F\u6301 fetch");
  const org = () => {
    const value = str(typeof organizationId === "function" ? organizationId() : organizationId);
    if (!value) throw new YunxiaoError("\u5C1A\u672A\u914D\u7F6E\u5DE5\u4F5C\u9879\u7EC4\u7EC7 ID");
    return value;
  };
  async function request(method, path, { query, body } = {}) {
    const url = new URL(baseUrl + path);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== void 0 && value !== null && value !== "") url.searchParams.set(key, String(value));
    }
    const secret = str(typeof token === "function" ? await token() : token);
    if (!secret) throw new YunxiaoError("\u5C1A\u672A\u914D\u7F6E\u5DE5\u4F5C\u9879\u8BBF\u95EE\u4EE4\u724C\uFF0C\u8BF7\u5148\u5728\u4EFB\u52A1\u6D41\u8F6C\u8BBE\u7F6E\u4E2D\u914D\u7F6E");
    const headers = { Accept: "application/json", "x-yunxiao-token": secret };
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
      message = message.replaceAll(secret, "***");
      if (response.status === 401) throw new YunxiaoError(`\u4E91\u6548\u8BA4\u8BC1\u5931\u8D25\uFF08401\uFF09\uFF0C\u8BF7\u68C0\u67E5\u5DE5\u4F5C\u9879\u8BBF\u95EE\u4EE4\u724C\uFF1A${message}`, 401);
      if (response.status === 403) throw new YunxiaoError(`\u4E91\u6548\u6743\u9650\u4E0D\u8DB3\uFF08403\uFF09\uFF1A${message}`, 403);
      if (response.status === 404) throw new YunxiaoError(`\u4E91\u6548\u8D44\u6E90\u672A\u627E\u5230\uFF08404\uFF09\uFF1A${message}`, 404);
      throw new YunxiaoError(`\u4E91\u6548\u63A5\u53E3\u9519\u8BEF\uFF08${response.status}\uFF09\uFF1A${message}`, response.status);
    }
    if (isRecord(data) && (data.success === false || data.code && !["200", "0", "OK", "SUCCESS"].includes(String(data.code)) && !data.data && !Array.isArray(data))) {
      const message = firstText(payload.errorMessage, payload.message, payload.errorMsg) || String(data.code ?? "");
      throw new YunxiaoError(`\u4E91\u6548\u63A5\u53E3\u8FD4\u56DE\u5931\u8D25\uFF1A${message}`);
    }
    return data ?? {};
  }
  const root = () => `/oapi/v1/projex/organizations/${enc(org())}`;
  const MAX_PAGES = 50;
  const PER_PAGE = 200;
  return {
    async listProjects() {
      const projects = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const batch = await request("POST", `${root()}/projects:search`, { body: { orderBy: "gmtCreate", page, perPage: PER_PAGE, sort: "desc" } });
        if (!Array.isArray(batch)) throw new YunxiaoError("\u83B7\u53D6\u9879\u76EE\u5217\u8868\u8FD4\u56DE\u5F02\u5E38");
        for (const item of batch) {
          if (!isRecord(item) || !item.id) continue;
          projects.push({ id: String(item.id), name: String(item.name ?? "") });
        }
        if (batch.length < PER_PAGE) break;
      }
      return projects;
    },
    async searchAllWorkitems(spaceId, { userId, statusIds = [] } = {}) {
      const conditions = {
        conditionGroups: [[
          { fieldIdentifier: "assignedTo", operator: "CONTAINS", value: [String(userId)], toValue: null, className: "user", format: "list" }
        ]]
      };
      if (Array.isArray(statusIds) && statusIds.length) {
        conditions.conditionGroups[0].push({ fieldIdentifier: "status", operator: "CONTAINS", value: statusIds.map(String), toValue: null, className: "status", format: "list" });
      }
      const rows = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const batch = await request("POST", `${root()}/workitems:search`, {
          body: { category: "Workitem", orderBy: "gmtCreate", page, perPage: PER_PAGE, sort: "desc", spaceId, conditions: JSON.stringify(conditions) }
        });
        if (!Array.isArray(batch)) throw new YunxiaoError("\u641C\u7D22\u5DE5\u4F5C\u9879\u8FD4\u56DE\u5F02\u5E38");
        for (const row of batch) rows.push(jsonRecord(row));
        if (batch.length < PER_PAGE) break;
      }
      return rows;
    },
    getWorkitem: async (id) => jsonRecord(await request("GET", `${root()}/workitems/${enc(id)}`)),
    updateStatus: (id, statusId) => request("PUT", `${root()}/workitems/${enc(id)}`, { body: { status: statusId } }),
    async listEffortRecords(id) {
      const data = await request("GET", `${root()}/workitems/${enc(id)}/effortRecords`);
      return Array.isArray(data) ? data : [];
    },
    createEffortRecord: (id, payload) => request("POST", `${root()}/workitems/${enc(id)}/effortRecords`, { body: payload }),
    async listWorkitemTypes(projectId) {
      const data = await request("GET", `${root()}/projects/${enc(projectId)}/workitemTypes`, { query: { category: "Task" } });
      const list = asList(data, ["data", "items", "workitemTypes"]);
      if (!list) throw new YunxiaoError("\u83B7\u53D6\u5DE5\u4F5C\u9879\u7C7B\u578B\u8FD4\u56DE\u5F02\u5E38");
      return list;
    },
    async getWorkitemWorkflow(projectId, typeId) {
      const data = await request("GET", `${root()}/projects/${enc(projectId)}/workitemTypes/${enc(typeId)}/workflows`);
      if (isRecord(data) && isRecord(data.workflow)) return data.workflow;
      return isRecord(data) ? data : {};
    }
  };
}
export {
  CATCH_UP_MODES,
  DEFAULT_STATUS_IDS,
  GRACE_MINUTES,
  HOLIDAY_API_URLS,
  JOB_DEFS,
  JOB_KEYS,
  WORK_TYPE,
  buildEffortPayload,
  canonicalStatusKey,
  createProjexApi,
  defaultWorkitemsState,
  expectedHours,
  formatHhmm,
  getHolidayInfo,
  hasEffortToday,
  hasSchedulePassedToday,
  nextRunAt,
  normalizeWorkitemsState,
  parseHhmm,
  planStartDate,
  planStartRaw,
  resolveStatusMapFromWorkflow,
  shanghaiParts,
  shouldRunScheduled,
  statusIdsForKey,
  targetStatusIdFor
};
