import { allJobs, buildDeploymentSpec, buildReleasePlan, pipelineStatus, extractDeployEnv, isDeployJob, TERMINAL, DEPLOY_TERMINAL, findFailedBuildJobs, describeError, YunxiaoError, jsonRecord, defaultSetInterval, defaultClearInterval } from './core.js'
import type { JobWithStage, PipelineJob, YunxiaoApi } from './core.js'
import type { DeployOrder, ReleaseState, Run, RunJob, RunLog, TimerLike } from './types.js'

const MAX_RUNS = 50
const MAX_LOG = 120000
const norm = (value: unknown) => String(value ?? 'UNKNOWN').toUpperCase()
const stamp = (date: Date) => date.toISOString()
const clip = (value: unknown) => String(value ?? '').slice(0, MAX_LOG)

function toRunJob(job: JobWithStage): RunJob {
  return { id: String(job.id ?? job.jobId ?? ''), name: String(job.name ?? ''), status: norm(job.status), stageName: job.stageName ?? '' }
}

export interface RunManagerOptions {
  api: YunxiaoApi
  state: ReleaseState
  save: (state: ReleaseState) => void
  now?: () => Date
  onChange?: () => void
  intervalMs?: number
  setIntervalImpl?: (fn: () => void, ms: number) => TimerLike
  clearIntervalImpl?: (handle: TimerLike) => void
}

export interface StartWorkflowItemResult {
  appName: string
  ok: boolean
  runId?: string
  pipelineRunId?: string
  branch?: string
  workflowName?: string
  error?: string
}

export interface StartWorkflowsResult {
  ok: boolean
  started?: number
  total?: number
  results?: StartWorkflowItemResult[]
  error?: string
}

export class RunManager {
  api: YunxiaoApi
  state: ReleaseState
  save: (state: ReleaseState) => void
  now: () => Date
  onChange: () => void
  intervalMs: number
  setIntervalImpl: (fn: () => void, ms: number) => TimerLike
  clearIntervalImpl: (handle: TimerLike) => void
  timer: TimerLike | null
  ticking: Promise<void> | null

  constructor({ api, state, save, now = () => new Date(), onChange = () => {}, intervalMs = 8000, setIntervalImpl = defaultSetInterval, clearIntervalImpl = defaultClearInterval }: RunManagerOptions) {
    this.api = api
    this.state = state
    this.save = save
    this.now = now
    this.onChange = onChange
    this.intervalMs = intervalMs
    this.setIntervalImpl = setIntervalImpl
    this.clearIntervalImpl = clearIntervalImpl
    this.timer = null
    this.ticking = null
  }
  start() {
    if (this.timer) return
    this.timer = this.setIntervalImpl(() => { this.kick() }, this.intervalMs)
    this.timer?.unref?.()
    this.kick()
  }
  stop() {
    if (this.timer) this.clearIntervalImpl(this.timer)
    this.timer = null
  }
  changed() {
    try { this.save(this.state) } catch { /* the caller reports persistence errors on the next explicit action */ }
    try { this.onChange() } catch { /* listeners never break polling */ }
  }
  runById(id: string): Run | undefined { return this.state.runs.find(run => run.id === id) }
  isSettled(run: Run) {
    const pipelineDone = TERMINAL.has(norm(run.status))
    const orderDone = !run.deployOrder || DEPLOY_TERMINAL.has(norm(run.deployOrder.state))
    return pipelineDone && orderDone
  }
  kick() {
    if (this.ticking) return this.ticking
    this.ticking = this.tick().catch(() => {}).finally(() => { this.ticking = null })
    return this.ticking
  }
  async startWorkflows({ apps, envName = '', branch = '' }: { apps?: unknown; envName?: string; branch?: string } = {}): Promise<StartWorkflowsResult> {
    const names = [...new Set((Array.isArray(apps) ? apps : []).map(name => String(name).trim()).filter(Boolean))]
    if (!names.length) return { ok: false, error: '请至少选择一个应用' }
    const results: StartWorkflowItemResult[] = []
    let started = 0
    for (const appName of names) {
      try {
        const workflows = await this.api.listWorkflows(appName)
        const workflowRecord = jsonRecord(workflows)
        const list = Array.isArray(workflows) ? workflows : (workflowRecord.data ?? workflowRecord.items ?? [])
        const plan = buildReleasePlan(list, envName, branch)
        const res = jsonRecord(await this.api.executeStage(appName, plan.workflowSn, plan.stageSn, plan.params))
        const resData = jsonRecord(res.data)
        const resPipelineRun = jsonRecord(res.pipelineRun)
        const pipelineRunId = res.pipelineRunId ?? resPipelineRun.id ?? resData.pipelineRunId
        if (!pipelineRunId) throw new YunxiaoError('云效未返回 pipelineRunId，无法确认流水线已启动，请到云效核对，切勿重复触发')
        const pipelineIdValue = res.pipelineId ?? resData.pipelineId
        const now = this.now()
        const run: Run = {
          id: `${appName}_${String(pipelineRunId)}`, appName, envName, branch: plan.branch,
          workflowSn: plan.workflowSn, workflowName: plan.workflowName, stageSn: plan.stageSn,
          pipelineId: pipelineIdValue != null ? String(pipelineIdValue) : null, pipelineRunId: String(pipelineRunId),
          status: 'RUNNING', createdAt: stamp(now), updatedAt: stamp(now), jobs: [], logs: [],
          deployAttempt: null, deployOrder: null, canceledPipeline: false, lastError: '',
        }
        this.state.runs.unshift(run)
        this.state.runs = this.state.runs.slice(0, MAX_RUNS)
        const favorite = this.state.favorites[appName] ?? { count: 0, lastAt: '' }
        this.state.favorites[appName] = { count: favorite.count + 1, lastAt: stamp(now) }
        started++
        results.push({ appName, ok: true, runId: run.id, pipelineRunId: run.pipelineRunId, branch: plan.branch, workflowName: plan.workflowName })
      } catch (error) {
        results.push({ appName, ok: false, error: describeError(error) })
      }
      this.changed()
    }
    this.kick()
    return { ok: started > 0, started, total: names.length, results }
  }
  async tick(): Promise<void> {
    const active = this.state.runs.filter(run => !this.isSettled(run))
    for (const run of active) {
      try { await this.pollRun(run) } catch (error) {
        run.lastError = describeError(error)
        run.updatedAt = stamp(this.now())
      }
    }
    if (active.length) this.changed()
  }
  async pollRun(run: Run): Promise<void> {
    let status = norm(run.status)
    let raw: unknown = null
    if (!TERMINAL.has(status) || !run.deployOrder) {
      raw = await this.api.getPipelineRun(run)
      status = pipelineStatus(raw)
      if (status !== run.status) { run.status = status; run.updatedAt = stamp(this.now()) }
      run.jobs = allJobs(raw).map(toRunJob)
      run.lastError = ''
    }
    if (!TERMINAL.has(status) && raw) {
      const jobs = allJobs(raw)
      const trigger = jobs.find(job => {
        const name = String(job.name ?? '')
        return name.includes('AppStack') || name.includes('部署')
      })
      const waiting = jobs.find(job => {
        const name = String(job.name ?? '')
        return (name.includes('AppStack') || name.includes('部署')) && job.status === 'RUNNING' && String(job.result ?? '').includes('请点击上方链接创建部署单')
      })
      if (waiting && !run.deployAttempt) {
        await this.createDeployOrder(run, waiting)
      } else if (!run.deployAttempt && (!trigger || !run.deployOrder)) {
        // A real deploy job that passed its trigger without a match is surfaced as skipped; transient non-deploy states are not.
        if (trigger && /(SUCCESS|FAIL|FAILED|CANCELED)/i.test(String(trigger.status)) && run.status === 'RUNNING') {
          run.deployAttempt = { state: 'skipped', reason: '未检测到「请点击上方链接创建部署单」提示', at: stamp(this.now()) }
        }
      }
    }
    if (run.deployOrder && !DEPLOY_TERMINAL.has(norm(run.deployOrder.state))) {
      const order = jsonRecord(await this.api.getChangeOrder(run.appName, run.deployOrder.sn))
      const state = norm(order.state ?? order.status ?? 'UNKNOWN')
      if (state !== run.deployOrder.state) { run.deployOrder.state = state; run.deployOrder.updatedAt = stamp(this.now()) }
      if (DEPLOY_TERMINAL.has(state) && !run.cancelAttempted && !TERMINAL.has(run.status)) {
        run.cancelAttempted = true
        try {
          const result = jsonRecord(await this.api.cancelExecution(run))
          run.canceledPipeline = result.success === true
          if (!run.canceledPipeline) {
            run.cancelError = '云效未确认取消流水线，请到云效检查或手动取消'
            run.lastError = run.cancelError
          }
        } catch (error) {
          run.cancelError = describeError(error)
          run.canceledPipeline = false
          run.lastError = `自动取消流水线失败：${run.cancelError}`
        }
      }
    }
    if (status === 'FAIL' || status === 'FAILED') await this.collectFailureLogs(run, raw)
  }
  async createDeployOrder(run: Run, job: PipelineJob, { manual = false }: { manual?: boolean } = {}): Promise<void> {
    if (!manual && run.deployAttempt) return
    if (manual && (run.deployOrder?.sn || ['created', 'creating'].includes(run.deployAttempt?.state ?? ''))) return
    const failPrefix = manual ? '补建部署单失败' : '自动创建部署单失败'
    // Persist intent before the external POST: a crash or ambiguous timeout is surfaced, never blindly retried.
    run.deployAttempt = { state: 'creating', at: stamp(this.now()) }
    run.deployOrder = null
    this.changed()
    try {
      const envName = extractDeployEnv(job)
      if (!envName) throw new YunxiaoError('无法从部署任务参数中提取环境名称，已跳过创建部署单')
      const orchestration = await this.api.getLatestOrchestration(run.appName, envName)
      const spec = buildDeploymentSpec({ appName: run.appName, orchestration, job, now: this.now() })
      run.deployOrder = { sn: '', name: spec.changeOrderName, envName: spec.envName, state: 'CREATING', createdAt: stamp(this.now()), updatedAt: stamp(this.now()) }
      const res = jsonRecord(await this.api.createChangeOrder(run.appName, spec.payload))
      const sn = res.sn ?? res.changeOrderSn ?? jsonRecord(res.data).sn
      if (!sn) throw new YunxiaoError('部署单接口未返回编号 sn，请到云效核对是否已创建，插件不会重复创建')
      run.deployOrder.sn = String(sn)
      run.deployOrder.state = 'INIT'
      run.deployAttempt = { state: 'created', sn: String(sn), at: stamp(this.now()) }
      if (/^(自动创建|补建)部署单失败：/.test(String(run.lastError ?? ''))) run.lastError = ''
    } catch (error) {
      const message = describeError(error)
      run.deployAttempt = { state: run.deployAttempt?.state === 'created' ? 'created' : 'failed', error: message, at: stamp(this.now()) }
      if (!run.deployOrder?.sn) run.deployOrder = null
      run.lastError = `${failPrefix}：${message}`
    }
  }
  async retryDeployOrder(runId: string): Promise<{ ok: boolean; deployOrder: DeployOrder | null }> {
    const run = this.runById(runId)
    if (!run) throw new YunxiaoError('未找到该运行记录')
    if (run.deployOrder?.sn || ['created', 'creating'].includes(run.deployAttempt?.state ?? '')) {
      throw new YunxiaoError(run.deployAttempt?.state === 'creating' ? '部署单正在创建中，请稍候' : '该运行已创建部署单，不会重复创建')
    }
    let raw: unknown
    try { raw = await this.api.getPipelineRun(run) } catch (error) { throw new YunxiaoError(`读取流水线运行失败：${describeError(error)}`) }
    const status = pipelineStatus(raw)
    if (status !== run.status) { run.status = status; run.updatedAt = stamp(this.now()) }
    run.jobs = allJobs(raw).map(toRunJob)
    const job = allJobs(raw).find(item => isDeployJob(item) && extractDeployEnv(item))
    if (!job) {
      this.changed()
      throw new YunxiaoError('当前运行里没有带环境参数（ENV_NAME）的 AppStack 部署任务，无法补建部署单')
    }
    await this.createDeployOrder(run, job, { manual: true })
    this.changed()
    if (run.deployAttempt?.state !== 'created') throw new YunxiaoError(`补建部署单失败：${run.deployAttempt?.error || '未知错误'}`)
    this.kick()
    return { ok: true, deployOrder: run.deployOrder }
  }
  async collectFailureLogs(run: Run, raw: unknown): Promise<void> {
    if (!raw || run.failureLogsCollected) return
    run.failureLogsCollected = true
    for (const job of findFailedBuildJobs(raw)) {
      if (!job.id) continue
      try { await this.fetchLog(run, String(job.id), String(job.name ?? '')) } catch (error) { run.lastError = `拉取构建日志失败：${describeError(error)}` }
    }
  }
  async fetchLog(run: Run, jobId: string, name = ''): Promise<RunLog> {
    if (!jobId) throw new YunxiaoError('缺少 jobId')
    const res = jsonRecord(await this.api.getJobLog(run, jobId))
    const content = clip(res.content ?? jsonRecord(res.data).content ?? res.log ?? '')
    const entry: RunLog = { jobId: String(jobId), name: name || String(jobId), at: stamp(this.now()), content }
    const index = run.logs.findIndex(item => item.jobId === entry.jobId)
    if (index >= 0) run.logs[index] = entry; else run.logs.push(entry)
    this.changed()
    return entry
  }
  async cancelRun(runId: string): Promise<{ ok: boolean; alreadyFinished?: boolean }> {
    const run = this.runById(runId)
    if (!run) throw new YunxiaoError('未找到该运行记录')
    if (TERMINAL.has(run.status)) return { ok: true, alreadyFinished: true }
    if (!run.workflowSn || !run.stageSn) throw new YunxiaoError('该运行记录缺少 workflowSn/stageSn，无法取消，请到云效处理')
    const result = jsonRecord(await this.api.cancelExecution(run))
    if (result.success !== true) throw new YunxiaoError('云效未确认取消流水线，请稍后刷新状态，勿重复提交')
    run.canceledByUser = true
    run.updatedAt = stamp(this.now())
    this.changed()
    this.kick()
    return { ok: true }
  }
  removeRun(runId: string): boolean {
    const run = this.runById(runId)
    if (!run) return false
    if (!this.isSettled(run)) throw new YunxiaoError('运行中的记录不能删除，请先取消流水线')
    this.state.runs = this.state.runs.filter(item => item.id !== runId)
    this.changed()
    return true
  }
}