import { allJobs, buildDeploymentSpec, buildReleasePlan, pipelineStatus, extractDeployEnv, isDeployJob, TERMINAL, DEPLOY_TERMINAL, findFailedBuildJobs, describeError, YunxiaoError, jsonRecord, defaultSetInterval, defaultClearInterval } from "./core.js";
const MAX_RUNS = 50;
const MAX_LOG = 12e4;
const norm = (value) => String(value ?? "UNKNOWN").toUpperCase();
const stamp = (date) => date.toISOString();
const clip = (value) => String(value ?? "").slice(0, MAX_LOG);
function toRunJob(job) {
  return { id: String(job.id ?? job.jobId ?? ""), name: String(job.name ?? ""), status: norm(job.status), stageName: job.stageName ?? "" };
}
class RunManager {
  api;
  state;
  save;
  now;
  onChange;
  intervalMs;
  setIntervalImpl;
  clearIntervalImpl;
  timer;
  ticking;
  constructor({ api, state, save, now = () => /* @__PURE__ */ new Date(), onChange = () => {
  }, intervalMs = 8e3, setIntervalImpl = defaultSetInterval, clearIntervalImpl = defaultClearInterval }) {
    this.api = api;
    this.state = state;
    this.save = save;
    this.now = now;
    this.onChange = onChange;
    this.intervalMs = intervalMs;
    this.setIntervalImpl = setIntervalImpl;
    this.clearIntervalImpl = clearIntervalImpl;
    this.timer = null;
    this.ticking = null;
  }
  start() {
    if (this.timer) return;
    this.timer = this.setIntervalImpl(() => {
      this.kick();
    }, this.intervalMs);
    this.timer?.unref?.();
    this.kick();
  }
  stop() {
    if (this.timer) this.clearIntervalImpl(this.timer);
    this.timer = null;
  }
  changed() {
    try {
      this.save(this.state);
    } catch {
    }
    try {
      this.onChange();
    } catch {
    }
  }
  runById(id) {
    return this.state.runs.find((run) => run.id === id);
  }
  isSettled(run) {
    const pipelineDone = TERMINAL.has(norm(run.status));
    const orderDone = !run.deployOrder || DEPLOY_TERMINAL.has(norm(run.deployOrder.state));
    return pipelineDone && orderDone;
  }
  kick() {
    if (this.ticking) return this.ticking;
    this.ticking = this.tick().catch(() => {
    }).finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }
  async startWorkflows({ apps, envName = "", branch = "" } = {}) {
    const names = [...new Set((Array.isArray(apps) ? apps : []).map((name) => String(name).trim()).filter(Boolean))];
    if (!names.length) return { ok: false, error: "\u8BF7\u81F3\u5C11\u9009\u62E9\u4E00\u4E2A\u5E94\u7528" };
    const results = [];
    let started = 0;
    for (const appName of names) {
      try {
        const workflows = await this.api.listWorkflows(appName);
        const workflowRecord = jsonRecord(workflows);
        const list = Array.isArray(workflows) ? workflows : workflowRecord.data ?? workflowRecord.items ?? [];
        const plan = buildReleasePlan(list, envName, branch);
        const res = jsonRecord(await this.api.executeStage(appName, plan.workflowSn, plan.stageSn, plan.params));
        const resData = jsonRecord(res.data);
        const resPipelineRun = jsonRecord(res.pipelineRun);
        const pipelineRunId = res.pipelineRunId ?? resPipelineRun.id ?? resData.pipelineRunId;
        if (!pipelineRunId) throw new YunxiaoError("\u4E91\u6548\u672A\u8FD4\u56DE pipelineRunId\uFF0C\u65E0\u6CD5\u786E\u8BA4\u6D41\u6C34\u7EBF\u5DF2\u542F\u52A8\uFF0C\u8BF7\u5230\u4E91\u6548\u6838\u5BF9\uFF0C\u5207\u52FF\u91CD\u590D\u89E6\u53D1");
        const pipelineIdValue = res.pipelineId ?? resData.pipelineId;
        const now = this.now();
        const run = {
          id: `${appName}_${String(pipelineRunId)}`,
          appName,
          envName,
          branch: plan.branch,
          workflowSn: plan.workflowSn,
          workflowName: plan.workflowName,
          stageSn: plan.stageSn,
          pipelineId: pipelineIdValue != null ? String(pipelineIdValue) : null,
          pipelineRunId: String(pipelineRunId),
          status: "RUNNING",
          createdAt: stamp(now),
          updatedAt: stamp(now),
          jobs: [],
          logs: [],
          deployAttempt: null,
          deployOrder: null,
          canceledPipeline: false,
          lastError: ""
        };
        this.state.runs.unshift(run);
        this.state.runs = this.state.runs.slice(0, MAX_RUNS);
        const favorite = this.state.favorites[appName] ?? { count: 0, lastAt: "" };
        this.state.favorites[appName] = { count: favorite.count + 1, lastAt: stamp(now) };
        started++;
        results.push({ appName, ok: true, runId: run.id, pipelineRunId: run.pipelineRunId, branch: plan.branch, workflowName: plan.workflowName });
      } catch (error) {
        results.push({ appName, ok: false, error: describeError(error) });
      }
      this.changed();
    }
    this.kick();
    return { ok: started > 0, started, total: names.length, results };
  }
  async tick() {
    const active = this.state.runs.filter((run) => !this.isSettled(run));
    for (const run of active) {
      try {
        await this.pollRun(run);
      } catch (error) {
        run.lastError = describeError(error);
        run.updatedAt = stamp(this.now());
      }
    }
    if (active.length) this.changed();
  }
  async pollRun(run) {
    let status = norm(run.status);
    let raw = null;
    if (!TERMINAL.has(status) || !run.deployOrder) {
      raw = await this.api.getPipelineRun(run);
      status = pipelineStatus(raw);
      if (status !== run.status) {
        run.status = status;
        run.updatedAt = stamp(this.now());
      }
      run.jobs = allJobs(raw).map(toRunJob);
      run.lastError = "";
    }
    if (!TERMINAL.has(status) && raw) {
      const jobs = allJobs(raw);
      const trigger = jobs.find((job) => {
        const name = String(job.name ?? "");
        return name.includes("AppStack") || name.includes("\u90E8\u7F72");
      });
      const waiting = jobs.find((job) => {
        const name = String(job.name ?? "");
        return (name.includes("AppStack") || name.includes("\u90E8\u7F72")) && job.status === "RUNNING" && String(job.result ?? "").includes("\u8BF7\u70B9\u51FB\u4E0A\u65B9\u94FE\u63A5\u521B\u5EFA\u90E8\u7F72\u5355");
      });
      if (waiting && !run.deployAttempt) {
        await this.createDeployOrder(run, waiting);
      } else if (!run.deployAttempt && (!trigger || !run.deployOrder)) {
        if (trigger && /(SUCCESS|FAIL|FAILED|CANCELED)/i.test(String(trigger.status)) && run.status === "RUNNING") {
          run.deployAttempt = { state: "skipped", reason: "\u672A\u68C0\u6D4B\u5230\u300C\u8BF7\u70B9\u51FB\u4E0A\u65B9\u94FE\u63A5\u521B\u5EFA\u90E8\u7F72\u5355\u300D\u63D0\u793A", at: stamp(this.now()) };
        }
      }
    }
    if (run.deployOrder && !DEPLOY_TERMINAL.has(norm(run.deployOrder.state))) {
      const order = jsonRecord(await this.api.getChangeOrder(run.appName, run.deployOrder.sn));
      const state = norm(order.state ?? order.status ?? "UNKNOWN");
      if (state !== run.deployOrder.state) {
        run.deployOrder.state = state;
        run.deployOrder.updatedAt = stamp(this.now());
      }
      if (DEPLOY_TERMINAL.has(state) && !run.cancelAttempted && !TERMINAL.has(run.status)) {
        run.cancelAttempted = true;
        try {
          const result = jsonRecord(await this.api.cancelExecution(run));
          run.canceledPipeline = result.success === true;
          if (!run.canceledPipeline) {
            run.cancelError = "\u4E91\u6548\u672A\u786E\u8BA4\u53D6\u6D88\u6D41\u6C34\u7EBF\uFF0C\u8BF7\u5230\u4E91\u6548\u68C0\u67E5\u6216\u624B\u52A8\u53D6\u6D88";
            run.lastError = run.cancelError;
          }
        } catch (error) {
          run.cancelError = describeError(error);
          run.canceledPipeline = false;
          run.lastError = `\u81EA\u52A8\u53D6\u6D88\u6D41\u6C34\u7EBF\u5931\u8D25\uFF1A${run.cancelError}`;
        }
      }
    }
    if (status === "FAIL" || status === "FAILED") await this.collectFailureLogs(run, raw);
  }
  async createDeployOrder(run, job, { manual = false } = {}) {
    if (!manual && run.deployAttempt) return;
    if (manual && (run.deployOrder?.sn || ["created", "creating"].includes(run.deployAttempt?.state ?? ""))) return;
    const failPrefix = manual ? "\u8865\u5EFA\u90E8\u7F72\u5355\u5931\u8D25" : "\u81EA\u52A8\u521B\u5EFA\u90E8\u7F72\u5355\u5931\u8D25";
    run.deployAttempt = { state: "creating", at: stamp(this.now()) };
    run.deployOrder = null;
    this.changed();
    try {
      const envName = extractDeployEnv(job);
      if (!envName) throw new YunxiaoError("\u65E0\u6CD5\u4ECE\u90E8\u7F72\u4EFB\u52A1\u53C2\u6570\u4E2D\u63D0\u53D6\u73AF\u5883\u540D\u79F0\uFF0C\u5DF2\u8DF3\u8FC7\u521B\u5EFA\u90E8\u7F72\u5355");
      const orchestration = await this.api.getLatestOrchestration(run.appName, envName);
      const spec = buildDeploymentSpec({ appName: run.appName, orchestration, job, now: this.now() });
      run.deployOrder = { sn: "", name: spec.changeOrderName, envName: spec.envName, state: "CREATING", createdAt: stamp(this.now()), updatedAt: stamp(this.now()) };
      const res = jsonRecord(await this.api.createChangeOrder(run.appName, spec.payload));
      const sn = res.sn ?? res.changeOrderSn ?? jsonRecord(res.data).sn;
      if (!sn) throw new YunxiaoError("\u90E8\u7F72\u5355\u63A5\u53E3\u672A\u8FD4\u56DE\u7F16\u53F7 sn\uFF0C\u8BF7\u5230\u4E91\u6548\u6838\u5BF9\u662F\u5426\u5DF2\u521B\u5EFA\uFF0C\u63D2\u4EF6\u4E0D\u4F1A\u91CD\u590D\u521B\u5EFA");
      run.deployOrder.sn = String(sn);
      run.deployOrder.state = "INIT";
      run.deployAttempt = { state: "created", sn: String(sn), at: stamp(this.now()) };
      if (/^(自动创建|补建)部署单失败：/.test(String(run.lastError ?? ""))) run.lastError = "";
    } catch (error) {
      const message = describeError(error);
      run.deployAttempt = { state: run.deployAttempt?.state === "created" ? "created" : "failed", error: message, at: stamp(this.now()) };
      if (!run.deployOrder?.sn) run.deployOrder = null;
      run.lastError = `${failPrefix}\uFF1A${message}`;
    }
  }
  async retryDeployOrder(runId) {
    const run = this.runById(runId);
    if (!run) throw new YunxiaoError("\u672A\u627E\u5230\u8BE5\u8FD0\u884C\u8BB0\u5F55");
    if (run.deployOrder?.sn || ["created", "creating"].includes(run.deployAttempt?.state ?? "")) {
      throw new YunxiaoError(run.deployAttempt?.state === "creating" ? "\u90E8\u7F72\u5355\u6B63\u5728\u521B\u5EFA\u4E2D\uFF0C\u8BF7\u7A0D\u5019" : "\u8BE5\u8FD0\u884C\u5DF2\u521B\u5EFA\u90E8\u7F72\u5355\uFF0C\u4E0D\u4F1A\u91CD\u590D\u521B\u5EFA");
    }
    let raw;
    try {
      raw = await this.api.getPipelineRun(run);
    } catch (error) {
      throw new YunxiaoError(`\u8BFB\u53D6\u6D41\u6C34\u7EBF\u8FD0\u884C\u5931\u8D25\uFF1A${describeError(error)}`);
    }
    const status = pipelineStatus(raw);
    if (status !== run.status) {
      run.status = status;
      run.updatedAt = stamp(this.now());
    }
    run.jobs = allJobs(raw).map(toRunJob);
    const job = allJobs(raw).find((item) => isDeployJob(item) && extractDeployEnv(item));
    if (!job) {
      this.changed();
      throw new YunxiaoError("\u5F53\u524D\u8FD0\u884C\u91CC\u6CA1\u6709\u5E26\u73AF\u5883\u53C2\u6570\uFF08ENV_NAME\uFF09\u7684 AppStack \u90E8\u7F72\u4EFB\u52A1\uFF0C\u65E0\u6CD5\u8865\u5EFA\u90E8\u7F72\u5355");
    }
    await this.createDeployOrder(run, job, { manual: true });
    this.changed();
    if (run.deployAttempt?.state !== "created") throw new YunxiaoError(`\u8865\u5EFA\u90E8\u7F72\u5355\u5931\u8D25\uFF1A${run.deployAttempt?.error || "\u672A\u77E5\u9519\u8BEF"}`);
    this.kick();
    return { ok: true, deployOrder: run.deployOrder };
  }
  async collectFailureLogs(run, raw) {
    if (!raw || run.failureLogsCollected) return;
    run.failureLogsCollected = true;
    for (const job of findFailedBuildJobs(raw)) {
      if (!job.id) continue;
      try {
        await this.fetchLog(run, String(job.id), String(job.name ?? ""));
      } catch (error) {
        run.lastError = `\u62C9\u53D6\u6784\u5EFA\u65E5\u5FD7\u5931\u8D25\uFF1A${describeError(error)}`;
      }
    }
  }
  async fetchLog(run, jobId, name = "") {
    if (!jobId) throw new YunxiaoError("\u7F3A\u5C11 jobId");
    const res = jsonRecord(await this.api.getJobLog(run, jobId));
    const content = clip(res.content ?? jsonRecord(res.data).content ?? res.log ?? "");
    const entry = { jobId: String(jobId), name: name || String(jobId), at: stamp(this.now()), content };
    const index = run.logs.findIndex((item) => item.jobId === entry.jobId);
    if (index >= 0) run.logs[index] = entry;
    else run.logs.push(entry);
    this.changed();
    return entry;
  }
  async cancelRun(runId) {
    const run = this.runById(runId);
    if (!run) throw new YunxiaoError("\u672A\u627E\u5230\u8BE5\u8FD0\u884C\u8BB0\u5F55");
    if (TERMINAL.has(run.status)) return { ok: true, alreadyFinished: true };
    if (!run.workflowSn || !run.stageSn) throw new YunxiaoError("\u8BE5\u8FD0\u884C\u8BB0\u5F55\u7F3A\u5C11 workflowSn/stageSn\uFF0C\u65E0\u6CD5\u53D6\u6D88\uFF0C\u8BF7\u5230\u4E91\u6548\u5904\u7406");
    const result = jsonRecord(await this.api.cancelExecution(run));
    if (result.success !== true) throw new YunxiaoError("\u4E91\u6548\u672A\u786E\u8BA4\u53D6\u6D88\u6D41\u6C34\u7EBF\uFF0C\u8BF7\u7A0D\u540E\u5237\u65B0\u72B6\u6001\uFF0C\u52FF\u91CD\u590D\u63D0\u4EA4");
    run.canceledByUser = true;
    run.updatedAt = stamp(this.now());
    this.changed();
    this.kick();
    return { ok: true };
  }
  removeRun(runId) {
    const run = this.runById(runId);
    if (!run) return false;
    if (!this.isSettled(run)) throw new YunxiaoError("\u8FD0\u884C\u4E2D\u7684\u8BB0\u5F55\u4E0D\u80FD\u5220\u9664\uFF0C\u8BF7\u5148\u53D6\u6D88\u6D41\u6C34\u7EBF");
    this.state.runs = this.state.runs.filter((item) => item.id !== runId);
    this.changed();
    return true;
  }
}
export {
  RunManager
};
