import { YunxiaoError, describeError, firstText, jsonList, jsonRecord, defaultSetInterval, defaultClearInterval } from "./core.js";
import {
  JOB_DEFS,
  JOB_KEYS,
  canonicalStatusKey,
  planStartDate,
  planStartRaw,
  expectedHours,
  hasEffortToday,
  buildEffortPayload,
  getHolidayInfo,
  resolveStatusMapFromWorkflow,
  statusIdsForKey,
  targetStatusIdFor,
  shanghaiParts,
  parseHhmm,
  nextRunAt as nextScheduledAt,
  shouldRunScheduled
} from "./workitems.js";
const MAX_WORKITEM_RUNS = 30;
async function mapLimit(list, limit, fn) {
  const results = new Array(list.length);
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const index = next++;
      results[index] = await fn(list[index], index);
    }
  }
  const workers = Array.from({ length: Math.min(Math.max(1, limit), list.length) }, () => worker());
  await Promise.all(workers);
  return results;
}
function describeFlow(statusKey, statusName, finishEntry, startEntry) {
  if (finishEntry) {
    if (finishEntry.result === "ok") {
      return finishEntry.effortSkipped ? { label: "\u5DF2\u5B8C\u6210 \xB7 \u4ECA\u65E5\u5DF2\u6709\u5DE5\u65F6\u8BB0\u5F55", tone: "green", abnormal: false } : { label: `\u5DF2\u5B8C\u6210 \xB7 \u767B\u8BB0 ${finishEntry.actualTime}h`, tone: "green", abnormal: false };
    }
    if (finishEntry.result === "verifyFailed") return { label: "\u5B8C\u6210\u72B6\u6001\u6821\u9A8C\u4E0D\u901A\u8FC7", tone: "red", abnormal: true };
    return { label: `\u5B8C\u6210\u5931\u8D25\uFF1A${finishEntry.error || "\u672A\u77E5\u9519\u8BEF"}`, tone: "red", abnormal: true };
  }
  if (startEntry) {
    if (startEntry.result === "ok") return { label: "\u5DF2\u8F6C\u5904\u7406\u4E2D", tone: "blue", abnormal: false };
    if (startEntry.result === "verifyFailed") return { label: "\u5F00\u542F\u72B6\u6001\u6821\u9A8C\u4E0D\u901A\u8FC7", tone: "red", abnormal: true };
    return { label: `\u5F00\u542F\u5931\u8D25\uFF1A${startEntry.error || "\u672A\u77E5\u9519\u8BEF"}`, tone: "red", abnormal: true };
  }
  if (statusKey === "TODO") return { label: "\u5F85\u6D41\u8F6C", tone: "amber", abnormal: false };
  if (statusKey === "IN_PROGRESS") return { label: "\u5904\u7406\u4E2D", tone: "blue", abnormal: false };
  if (statusKey === "DONE") return { label: "\u5DF2\u5B8C\u6210", tone: "green", abnormal: false };
  return { label: statusName || "\u5176\u4ED6\u72B6\u6001", tone: "", abnormal: false };
}
class WorkitemManager {
  api;
  state;
  save;
  now;
  onChange;
  fetchImpl;
  tickMs;
  setIntervalImpl;
  clearIntervalImpl;
  current;
  timer;
  kicking;
  todayCache;
  constructor({ api, state, save, now = () => /* @__PURE__ */ new Date(), onChange = () => {
  }, fetchImpl = globalThis.fetch, tickMs = 3e4, setIntervalImpl = defaultSetInterval, clearIntervalImpl = defaultClearInterval }) {
    this.api = api;
    this.state = state;
    this.save = save;
    this.now = now;
    this.onChange = onChange;
    this.fetchImpl = fetchImpl;
    this.tickMs = tickMs;
    this.setIntervalImpl = setIntervalImpl;
    this.clearIntervalImpl = clearIntervalImpl;
    this.current = false;
    this.timer = null;
    this.kicking = null;
    this.todayCache = null;
  }
  recoverInterrupted() {
    const st = this.state.workitems;
    if (!st) return false;
    let changed = false;
    const finishedAt = this.now().toISOString();
    for (const run of st.runs ?? []) {
      if (run.status === "running") {
        run.status = "interrupted";
        run.finishedAt = finishedAt;
        run.error = "\u8FDB\u7A0B\u91CD\u542F\uFF0C\u4E0A\u6B21\u6267\u884C\u4E2D\u65AD";
        changed = true;
      }
    }
    for (const key of Object.keys(JOB_DEFS)) {
      if (st.jobs?.[key]?.lastStatus === "running") {
        st.jobs[key].lastStatus = "interrupted";
        changed = true;
      }
    }
    if (changed) this.save(this.state);
    return changed;
  }
  async resolveStatuses({ force = false } = {}) {
    const st = this.state.workitems;
    const nowMs = this.now().getTime();
    let cache = st.statusCache;
    if (!cache || typeof cache !== "object") cache = st.statusCache = { organizationId: "", fetchedAt: 0, projects: {} };
    if (cache.organizationId !== st.organizationId) {
      cache = st.statusCache = { organizationId: st.organizationId, fetchedAt: 0, projects: {} };
    }
    if (!cache.projects || typeof cache.projects !== "object") cache.projects = {};
    const projects = await this.api.listProjects();
    let changed = false;
    for (const project of projects) {
      const entry = cache.projects[project.id];
      const fresh = entry && entry.fetchedAt && nowMs - entry.fetchedAt < 24 * 3600 * 1e3;
      if (!force && fresh) continue;
      try {
        const types = await this.api.listWorkitemTypes(project.id);
        const typeMap = {};
        for (const type of types) {
          const typeRecord = jsonRecord(type);
          const typeId = String(typeRecord.id ?? typeRecord.identifier ?? "");
          if (!typeId) continue;
          const workflow = await this.api.getWorkitemWorkflow(project.id, typeId);
          const statuses = jsonList(workflow.statuses);
          typeMap[typeId] = {
            typeId,
            typeName: String(typeRecord.name ?? typeRecord.displayName ?? ""),
            workflowName: String(workflow.name ?? ""),
            statuses: statuses.map((status) => {
              const statusRecord = jsonRecord(status);
              return {
                id: String(statusRecord.id ?? ""),
                name: typeof statusRecord.name === "string" ? statusRecord.name : "",
                nameEn: typeof statusRecord.nameEn === "string" ? statusRecord.nameEn : "",
                displayName: typeof statusRecord.displayName === "string" ? statusRecord.displayName : "",
                key: canonicalStatusKey(status)
              };
            }),
            resolved: resolveStatusMapFromWorkflow(workflow)
          };
        }
        cache.projects[project.id] = { name: project.name ?? "", fetchedAt: nowMs, types: typeMap, error: "" };
      } catch (error) {
        cache.projects[project.id] = { name: project.name ?? "", fetchedAt: nowMs, types: {}, error: describeError(error) };
      }
      changed = true;
    }
    cache.fetchedAt = nowMs;
    if (changed) this.save(this.state);
    return { projects, cache };
  }
  async runJob(jobKey, { trigger = "manual" } = {}) {
    const def = JOB_DEFS[jobKey];
    if (!def) throw new YunxiaoError("\u672A\u77E5\u7684\u4EFB\u52A1\u6D41\u8F6C\u7C7B\u578B");
    if (this.current) throw new YunxiaoError("\u5DF2\u6709\u4EFB\u52A1\u6D41\u8F6C\u6B63\u5728\u6267\u884C\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5");
    this.current = true;
    const st = this.state.workitems;
    const job = st.jobs[jobKey];
    const now = this.now();
    const dateStr = shanghaiParts(now).dateStr;
    const scheduled = trigger === "schedule" || trigger === "catch-up";
    const record = {
      id: `${jobKey}_${dateStr}_${now.getTime()}`,
      job: jobKey,
      date: dateStr,
      trigger,
      scheduledTime: job.time,
      startedAt: now.toISOString(),
      finishedAt: "",
      status: "running",
      note: "",
      error: "",
      counts: { total: 0, ok: 0, failed: 0, verifyFailed: 0 },
      failedProjects: [],
      items: []
    };
    st.runs.unshift(record);
    if (st.runs.length > MAX_WORKITEM_RUNS) st.runs.length = MAX_WORKITEM_RUNS;
    if (scheduled) {
      job.lastRunDate = dateStr;
      job.lastStatus = "running";
    }
    this.save(this.state);
    try {
      if (!st.organizationId || !st.userId) throw new YunxiaoError("\u5DE5\u4F5C\u9879\u81EA\u52A8\u5316\u5C1A\u672A\u914D\u7F6E\u5B8C\u6574\uFF08\u7EC4\u7EC7 ID \u6216\u7528\u6237 ID\uFF09");
      if (scheduled) {
        const holiday = await getHolidayInfo(dateStr, { fetchImpl: this.fetchImpl });
        if (holiday.isHoliday) {
          record.status = "skipped";
          record.note = `\u4ECA\u5929\u662F\u8282\u5047\u65E5\uFF08${holiday.name || "\u672A\u77E5\u8282\u65E5"}\uFF09\uFF0C\u4E0D\u5904\u7406\u4EFB\u52A1`;
          return record;
        }
      }
      await this.executeJob(record, jobKey, def, dateStr);
    } catch (error) {
      record.status = "failed";
      record.error = describeError(error);
    } finally {
      record.finishedAt = this.now().toISOString();
      if (record.status === "running") {
        record.status = record.counts.failed === 0 && record.counts.verifyFailed === 0 ? "ok" : record.counts.ok > 0 ? "partial" : "failed";
      }
      if (scheduled) job.lastStatus = record.status;
      this.current = false;
      this.todayCache = null;
      this.save(this.state);
      try {
        this.onChange();
      } catch {
      }
    }
    return record;
  }
  async executeJob(record, jobKey, def, dateStr) {
    const st = this.state.workitems;
    const { projects, cache } = await this.resolveStatuses({ force: false });
    for (const project of projects) {
      const projectCache = cache.projects[project.id];
      const statusIds = statusIdsForKey(projectCache, def.from, st.statusOverrides);
      let items = [];
      try {
        items = await this.api.searchAllWorkitems(project.id, { userId: st.userId, statusIds });
      } catch (error) {
        record.failedProjects.push({ projectId: project.id, projectName: project.name ?? "", error: describeError(error) });
        continue;
      }
      const due = items.filter((item) => planStartDate(item) === dateStr && canonicalStatusKey(item.status) === def.from).sort((a, b) => String(a.gmtCreate ?? "").localeCompare(String(b.gmtCreate ?? "")));
      for (const item of due) {
        record.counts.total++;
        const workitemId = String(item.id ?? "");
        const entry = {
          projectId: project.id,
          projectName: project.name ?? "",
          workitemId,
          serialNumber: String(item.serialNumber ?? ""),
          subject: String(item.subject ?? ""),
          result: "failed",
          error: ""
        };
        try {
          if (jobKey === "finish") {
            const hours = expectedHours(item);
            if (hours == null) throw new YunxiaoError("\u300C\u9884\u8BA1\u5DE5\u65F6\u300D\u4E3A\u7A7A\u6216\u65E0\u6548\uFF0C\u672A\u767B\u8BB0\u5DE5\u65F6\u548C\u5B8C\u6210\u72B6\u6001");
            const records = await this.api.listEffortRecords(workitemId);
            if (hasEffortToday(records, dateStr, hours)) {
              entry.effortSkipped = true;
            } else {
              await this.api.createEffortRecord(workitemId, buildEffortPayload(item, this.now()));
              entry.actualTime = hours;
            }
          }
          const typeId = jsonRecord(item.workitemType).id;
          const target = targetStatusIdFor(projectCache, typeId, def.to, st.statusOverrides);
          await this.api.updateStatus(workitemId, target);
          const fresh = await this.api.getWorkitem(workitemId);
          const freshStatus = jsonRecord(fresh.status);
          if (freshStatus.id === target || canonicalStatusKey(freshStatus) === def.to) {
            entry.result = "ok";
          } else {
            entry.result = "verifyFailed";
            entry.error = `\u7EC8\u6001\u4E3A\u300C${String(freshStatus.name ?? freshStatus.displayName ?? "\u672A\u77E5")}\u300D`;
          }
        } catch (error) {
          entry.result = "failed";
          entry.error = describeError(error);
        }
        if (entry.result === "ok") record.counts.ok++;
        else if (entry.result === "verifyFailed") record.counts.verifyFailed++;
        else record.counts.failed++;
        record.items.push(entry);
      }
    }
  }
  start() {
    this.recoverInterrupted();
    if (this.timer) return;
    this.timer = this.setIntervalImpl(() => {
      this.kick();
    }, this.tickMs);
    this.timer?.unref?.();
    this.kick();
  }
  stop() {
    if (this.timer) this.clearIntervalImpl(this.timer);
    this.timer = null;
  }
  kick() {
    if (this.kicking) return this.kicking;
    this.kicking = this.tick().catch(() => {
    }).finally(() => {
      this.kicking = null;
    });
    return this.kicking;
  }
  async tick() {
    const st = this.state.workitems;
    if (!st) return;
    const now = this.now();
    const due = [];
    for (const jobKey of JOB_KEYS) {
      const job = st.jobs?.[jobKey];
      if (!job?.enabled) continue;
      const decision = shouldRunScheduled({ time: job.time, lastRunDate: job.lastRunDate, now, catchUp: st.catchUp });
      if (decision === "missed") this.markMissed(jobKey, now);
      else if (decision) due.push({ jobKey, trigger: decision === "catch-up" ? "catch-up" : "schedule", minutes: parseHhmm(job.time) });
    }
    due.sort((a, b) => a.minutes - b.minutes);
    for (const entry of due) {
      if (!st.jobs?.[entry.jobKey]?.enabled) continue;
      try {
        await this.runJob(entry.jobKey, { trigger: entry.trigger });
      } catch {
      }
    }
  }
  markMissed(jobKey, now = this.now()) {
    const st = this.state.workitems;
    const job = st.jobs[jobKey];
    const dateStr = shanghaiParts(now).dateStr;
    job.lastRunDate = dateStr;
    job.lastStatus = "skipped";
    st.runs.unshift({
      id: `${jobKey}_${dateStr}_missed_${now.getTime()}`,
      job: jobKey,
      date: dateStr,
      trigger: "schedule",
      scheduledTime: job.time,
      startedAt: now.toISOString(),
      finishedAt: now.toISOString(),
      status: "skipped",
      note: "\u9519\u8FC7\u8BA1\u5212\u65F6\u95F4\uFF0C\u672A\u542F\u7528\u8865\u8DD1",
      error: "",
      counts: { total: 0, ok: 0, failed: 0, verifyFailed: 0 },
      failedProjects: [],
      items: []
    });
    if (st.runs.length > MAX_WORKITEM_RUNS) st.runs.length = MAX_WORKITEM_RUNS;
    this.save(this.state);
    try {
      this.onChange();
    } catch {
    }
  }
  nextRunAt(jobKey) {
    const job = this.state.workitems?.jobs?.[jobKey];
    if (!job?.enabled) return null;
    return nextScheduledAt(job.time, this.now()).toISOString();
  }
  async todayWorkitems({ fresh = false } = {}) {
    const st = this.state.workitems;
    const now = this.now();
    const dateStr = shanghaiParts(now).dateStr;
    const cacheKey = `${st.organizationId}|${st.userId}|${dateStr}`;
    if (!fresh && this.todayCache && this.todayCache.key === cacheKey && now.getTime() - this.todayCache.at < 6e4) {
      return this.todayCache.value;
    }
    const projects = await this.api.listProjects();
    const items = [];
    const errors = [];
    const perProject = await mapLimit(projects, 6, async (project) => {
      try {
        const rows = await this.api.searchAllWorkitems(project.id, { userId: st.userId });
        return { project, rows, error: "" };
      } catch (error) {
        return { project, rows: [], error: describeError(error) };
      }
    });
    for (const { project, rows, error } of perProject) {
      if (error) {
        errors.push({ projectId: project.id, projectName: project.name ?? "", error });
        continue;
      }
      for (const item of rows) {
        if (planStartDate(item) !== dateStr) continue;
        const status = jsonRecord(item.status);
        items.push({
          projectId: project.id,
          projectName: project.name ?? "",
          workitemId: String(item.id ?? ""),
          serialNumber: String(item.serialNumber ?? ""),
          subject: String(item.subject ?? ""),
          statusId: String(status.id ?? ""),
          statusName: firstText(status.displayName, status.name),
          statusKey: canonicalStatusKey(status),
          planStart: planStartRaw(item),
          expectedHours: expectedHours(item)
        });
      }
    }
    const todayRuns = (st.runs ?? []).filter((run) => run.date === dateStr);
    const findEntry = (job, workitemId) => {
      for (const run of todayRuns) {
        if (run.job !== job) continue;
        const hit = (Array.isArray(run.items) ? run.items : []).find((entry) => entry.workitemId === workitemId);
        if (hit) return hit;
      }
      return null;
    };
    const counts = { total: items.length, todo: 0, inProgress: 0, done: 0, other: 0, abnormal: 0 };
    for (const item of items) {
      item.flow = describeFlow(item.statusKey, item.statusName, findEntry("finish", item.workitemId), findEntry("start", item.workitemId));
      if (item.statusKey === "TODO") counts.todo++;
      else if (item.statusKey === "IN_PROGRESS") counts.inProgress++;
      else if (item.statusKey === "DONE") counts.done++;
      else counts.other++;
      if (item.flow.abnormal) counts.abnormal++;
    }
    const value = { ok: true, date: dateStr, counts, items, errors };
    this.todayCache = { key: cacheKey, at: now.getTime(), value };
    return value;
  }
}
export {
  MAX_WORKITEM_RUNS,
  WorkitemManager
};
