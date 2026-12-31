import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApi, describeError, isRecord, YunxiaoError } from './core.js'
import type { JsonRecord } from './core.js'
import { RunManager } from './manager.js'
import {
  createProjexApi, defaultWorkitemsState, normalizeWorkitemsState, parseHhmm, formatHhmm,
  JOB_DEFS, CATCH_UP_MODES,
} from './workitems.js'
import { WorkitemManager } from './workitem-manager.js'
import type {
  AiToolInfo, AiToolsSnapshot, AiToolsState, AppInfo, AppState, AppWithFavorite, FavoriteEntry, ReleaseState, Run, RunLog, StatusCache, WorkitemJobSettings, WorkitemState,
} from './types.js'

const PACKAGE = 'dsh-yunxiao-appstack'
// The credential service addresses secrets by environment-variable name.
const TOKEN_REF = 'YUNXIAO_ACCESS_TOKEN'
const WORKITEM_TOKEN_REF = 'YUNXIAO_WORKITEM_ACCESS_TOKEN'
const SERVICE = 'yunxiaoAppstack'
const OUTPUT = { schema: { type: 'object', additionalProperties: true }, render: (_args: unknown, value: unknown) => [{ type: 'text', text: JSON.stringify(value) }] }

// Tool metadata: registration order, labels and groups shared by snapshots and the workbench UI.
export const AI_TOOL_SPECS: ReadonlyArray<Omit<AiToolInfo, 'enabled'>> = [
  { name: 'yunxiao_list_apps', label: '列出应用', group: '应用发布', risk: false, hint: '读取 AppStack 应用及常用次数，可按需回源刷新。' },
  { name: 'yunxiao_get_runs', label: '读取运行记录', group: '应用发布', risk: false, hint: '查看发布运行、阶段任务、部署单与已保存日志。' },
  { name: 'yunxiao_deploy', label: '触发发布', group: '应用发布', risk: true, hint: '触发一个或多个应用的发布流水线，需用户确认。' },
  { name: 'yunxiao_create_deploy_order', label: '补建部署单', group: '应用发布', risk: true, hint: '对未自动建单的运行补建部署单并触发部署，需用户确认。' },
  { name: 'yunxiao_get_job_logs', label: '读取任务日志', group: '应用发布', risk: false, hint: '读取一次发布中某个任务的日志。' },
  { name: 'yunxiao_cancel_pipeline', label: '取消流水线', group: '应用发布', risk: true, hint: '取消未结束的发布流水线，需用户确认。' },
  { name: 'yunxiao_list_envs', label: '列出环境', group: '应用发布', risk: false, hint: '列出所选应用共有的云效环境。' },
  { name: 'yunxiao_workitems_status', label: '任务流转状态', group: '任务流转', risk: false, hint: '读取工作项自动流转配置、定时任务开关与最近运行结果。' },
  { name: 'yunxiao_workitems_today', label: '今日工作项', group: '任务流转', risk: false, hint: '列出今天的工作项及今日流转结果。' },
  { name: 'yunxiao_workitems_run', label: '执行工作项流转', group: '任务流转', risk: true, hint: '立即执行一次工作项流转并登记工时，需用户确认。' },
]
export const AI_TOOL_NAMES: ReadonlyArray<string> = AI_TOOL_SPECS.map(spec => spec.name)
const TOOL_NAME_SET = new Set<string>(AI_TOOL_NAMES)

export function defaultAiToolsState(): AiToolsState {
  return { enabled: true, disabled: [] }
}

export function normalizeAiToolsState(raw: unknown): AiToolsState {
  if (!isRecord(raw)) return defaultAiToolsState()
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true
  const rawDisabled = raw.disabled
  const disabled = Array.isArray(rawDisabled) ? AI_TOOL_NAMES.filter(name => rawDisabled.includes(name)) : []
  return { enabled, disabled }
}

export function aiToolEnabled(cfg: AiToolsState, name: string): boolean {
  return cfg.enabled && !cfg.disabled.includes(name)
}

export const name = PACKAGE
// Wait for both services before reading them: DSH may load plugins before credentials-local is up.
export const inject = ['tools', 'credentials']

type Args = Record<string, unknown>

export interface CredentialsService {
  resolve(ref: string): Promise<{ value?: string } | undefined>
  describe(ref: string): Promise<{ configured: boolean; masked?: string; writable: boolean }>
  set(ref: string, value: string): Promise<void>
  unset(ref: string): Promise<void>
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: { schema: Record<string, unknown>; render: (args: unknown, value: unknown) => Array<{ type: string; text: string }> }
  timeoutMs: number
  execute: (args: Args, exec?: unknown) => Promise<unknown>
}

export interface PluginContext {
  tools: { register(tool: ToolDefinition): (() => void) | void }
  get(name: string): unknown
  provide(name: string, value: unknown): void
  on(event: string, listener: (...args: unknown[]) => void): void
  /** 0.4.0 起 Cordis 的回收钩子走 effect；旧宿主仍可用 on('dispose')。 */
  effect?(execute: () => () => void, label?: string): unknown
}

interface ErrorResult {
  ok: false
  error: string
}

interface StatusResult {
  ok: true
  hasToken: boolean
  masked: string
  writable: boolean
  credentialStore: boolean
  configured: boolean
  organizationId: string
  refreshedAt: number | null
  activeRuns: number
}

interface ListAppsOk {
  ok: true
  apps: AppWithFavorite[]
  refreshedAt: number
  cached: boolean
}

type ListAppsResult = ListAppsOk | ErrorResult

type PublicRun = ReturnType<typeof publicRun>

interface SnapshotResult {
  ok: true
  organizationId: string
  refreshedAt: number | null
  apps: AppWithFavorite[]
  favorites: Record<string, FavoriteEntry>
  runs: PublicRun[]
}

interface EnvironmentEntry {
  name: string
  descriptiveName: string
  state: string
  apps: string[]
}

interface ListEnvironmentsOk {
  ok: true
  apps: string[]
  environments: EnvironmentEntry[]
}

function storageDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'storages', PACKAGE)
}
function stateFile() { return path.join(storageDir(), 'state.json') }
function defaultState(): AppState {
  return { version: 1, organizationId: '', apps: [], appsFetchedAt: 0, favorites: {}, runs: [], workitems: defaultWorkitemsState(), aiTools: defaultAiToolsState() }
}
function loadState(): AppState {
  try {
    if (!fs.existsSync(stateFile())) return defaultState()
    const parsed: unknown = JSON.parse(fs.readFileSync(stateFile(), 'utf8'))
    if (!isRecord(parsed)) return defaultState()
    const base = defaultState()
    const apps: AppInfo[] = Array.isArray(parsed.apps)
      ? parsed.apps.filter((app): app is AppInfo => isRecord(app) && typeof app.name === 'string')
      : []
    const runs: Run[] = Array.isArray(parsed.runs)
      ? parsed.runs.filter((run): run is Run => isRecord(run) && typeof run.id === 'string')
      : []
    const favorites: Record<string, FavoriteEntry> = isRecord(parsed.favorites) ? parsed.favorites as Record<string, FavoriteEntry> : {}
    return {
      ...base,
      ...parsed,
      organizationId: typeof parsed.organizationId === 'string' ? parsed.organizationId.trim() : '',
      apps,
      favorites,
      runs,
      workitems: normalizeWorkitemsState(parsed.workitems),
      aiTools: normalizeAiToolsState(parsed.aiTools),
    }
  } catch {
    return defaultState()
  }
}
function saveState(state: AppState): void {
  fs.mkdirSync(storageDir(), { recursive: true })
  const target = stateFile()
  const tmp = `${target}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8')
  fs.renameSync(tmp, target)
}

const normalizeApp = (raw: unknown): AppInfo | null => {
  const record = isRecord(raw) ? raw : {}
  const app: AppInfo = {
    name: String(record.name ?? record.appName ?? ''),
    id: String(record.id ?? record.appId ?? ''),
    description: String(record.description ?? ''),
  }
  return app.name ? app : null
}

const errorResult = (error: unknown): ErrorResult => ({ ok: false, error: describeError(error) })
const publicRun = (run: Run) => ({
  id: run.id, appName: run.appName, envName: run.envName, branch: run.branch,
  pipelineRunId: run.pipelineRunId, pipelineId: run.pipelineId ?? null,
  workflowName: run.workflowName ?? '', workflowSn: run.workflowSn ?? '', stageSn: run.stageSn ?? '',
  status: run.status, createdAt: run.createdAt, updatedAt: run.updatedAt,
  jobs: run.jobs ?? [], logs: (run.logs ?? []).map(log => ({ ...log, content: String(log.content ?? '').slice(0, 30000) })),
  deployAttempt: run.deployAttempt ?? null, deployOrder: run.deployOrder ?? null,
  canceledPipeline: Boolean(run.canceledPipeline), canceledByUser: Boolean(run.canceledByUser),
  cancelError: run.cancelError ?? '', lastError: run.lastError ?? '',
})
const withFavorite = (state: AppState, app: AppInfo): AppWithFavorite => ({ ...app, favoriteCount: Number(state.favorites[app.name]?.count ?? 0) })

export function apply(ctx: PluginContext): void {
  const state = loadState()
  const credentials = ctx.get('credentials') as CredentialsService | undefined
  const persist = (next: ReleaseState) => saveState(next as AppState)
  const readToken = async (): Promise<string> => {
    if (credentials) return (await credentials.resolve(TOKEN_REF))?.value ?? ''
    return process.env.YUNXIAO_ACCESS_TOKEN ?? ''
  }
  const api = createApi({ organizationId: () => state.organizationId, token: readToken })
  const manager = new RunManager({ api, state, save: persist })
  const readWorkitemToken = async (): Promise<string> => {
    if (credentials) return (await credentials.resolve(WORKITEM_TOKEN_REF))?.value ?? ''
    return process.env.YUNXIAO_WORKITEM_ACCESS_TOKEN ?? ''
  }
  const workitemApi = createProjexApi({ organizationId: () => state.workitems.organizationId, token: readWorkitemToken })
  const workitemManager = new WorkitemManager({ api: workitemApi, state, save: (next) => persist(next as AppState) })
  let appsLoading: Promise<ListAppsResult> | null = null

  async function tokenStatus() {
    let hasToken = false
    let masked = ''
    let writable = false
    try {
      if (credentials) {
        const info = await credentials.describe(TOKEN_REF)
        hasToken = info.configured
        masked = info.masked ?? ''
        writable = info.writable
      } else {
        hasToken = Boolean(process.env.YUNXIAO_ACCESS_TOKEN)
        masked = hasToken ? '环境变量' : ''
      }
    } catch { /* report as not configured; the explicit action will explain errors */ }
    return { hasToken, masked, writable, credentialStore: Boolean(credentials) }
  }
  async function status(): Promise<StatusResult> {
    const token = await tokenStatus()
    return {
      ok: true, ...token, configured: token.hasToken && Boolean(state.organizationId),
      organizationId: state.organizationId,
      refreshedAt: state.appsFetchedAt || null,
      activeRuns: state.runs.filter(run => !manager.isSettled(run)).length,
    }
  }
  async function saveSettings(args: Args = {}): Promise<StatusResult | ErrorResult> {
    try {
      const org = typeof args.organizationId === 'string' ? args.organizationId.trim() : ''
      const token = typeof args.token === 'string' ? args.token.trim() : ''
      if (token && !credentials) {
        throw new Error('DSH 凭据服务不可用，无法安全保存访问令牌')
      }
      if (org) state.organizationId = org
      persist(state)
      if (token) {
        await credentials!.set(TOKEN_REF, token)
      }
      if (args.clearToken === true) {
        if (credentials) await credentials.unset(TOKEN_REF)
        else delete process.env.YUNXIAO_ACCESS_TOKEN
      }
      return await status()
    } catch (error) { return errorResult(error) }
  }
  async function listApps(args: Args = {}): Promise<ListAppsResult> {
    try {
      const force = args.refresh === true || args.force === true
      if (!force && state.apps.length) {
        return { ok: true, apps: state.apps.map(app => withFavorite(state, app)), refreshedAt: state.appsFetchedAt, cached: true }
      }
      if (appsLoading) return await appsLoading
      appsLoading = (async (): Promise<ListAppsResult> => {
        const rows = await api.listApps({ tags: Array.isArray(args.tags) ? args.tags.map(String) : [] })
        const seen = new Map<string, AppInfo>()
        for (const row of rows) {
          const app = normalizeApp(row)
          if (app) seen.set(app.name, app)
        }
        state.apps = [...seen.values()]
        state.appsFetchedAt = Date.now()
        persist(state)
        return { ok: true, apps: state.apps.map(app => withFavorite(state, app)), refreshedAt: state.appsFetchedAt, cached: false }
      })()
      try { return await appsLoading } finally { appsLoading = null }
    } catch (error) { return errorResult(error) }
  }
  function buildSnapshot(args: Args = {}): SnapshotResult {
    const limit = Math.min(200, Math.max(1, Number(args.limit) || 50))
    let runs = state.runs
    if (args.activeOnly === true) runs = runs.filter(run => !manager.isSettled(run))
    return {
      ok: true, organizationId: state.organizationId, refreshedAt: state.appsFetchedAt || null,
      apps: state.apps.map(app => withFavorite(state, app)),
      favorites: state.favorites, runs: runs.slice(0, limit).map(publicRun),
    }
  }
  function getSnapshot(args: Args = {}): SnapshotResult | ErrorResult {
    try { return buildSnapshot(args) } catch (error) { return errorResult(error) }
  }
  async function listEnvironments(args: Args = {}): Promise<ListEnvironmentsOk | ErrorResult> {
    try {
      const names = [...new Set((Array.isArray(args.apps) ? args.apps : []).map(name => String(name).trim()).filter(Boolean))]
      if (!names.length) return { ok: true, apps: [], environments: [] }
      const perApp = await Promise.all(names.map(async appName => [appName, await api.listEnvironments(appName)] as const))
      const merged = new Map<string, EnvironmentEntry>()
      for (const [appName, rows] of perApp) {
        for (const row of rows) {
          const record = isRecord(row) ? row : {}
          const name = String(record.name ?? '').trim()
          if (!name) continue
          const entry = merged.get(name) ?? { name, descriptiveName: String(record.descriptiveName ?? ''), state: String(record.state ?? ''), apps: [] }
          if (!entry.descriptiveName) entry.descriptiveName = String(record.descriptiveName ?? '')
          if (!entry.apps.includes(appName)) entry.apps.push(appName)
          merged.set(name, entry)
        }
      }
      const all = [...merged.values()]
      return { ok: true, apps: names, environments: all.filter(env => env.apps.length === names.length) }
    } catch (error) { return errorResult(error) }
  }
  async function execute(args: Args = {}) {
    try {
      const envName = typeof args.envName === 'string' ? args.envName.trim() : ''
      if (!envName) throw new Error('请先选择目标环境')
      if (args.branch !== undefined && args.branch !== null && typeof args.branch !== 'string') throw new Error('分支参数必须是字符串')
      const branch = typeof args.branch === 'string' ? args.branch : ''
      const result = await manager.startWorkflows({ apps: args.apps, envName, branch })
      return { ...result, snapshot: buildSnapshot({ limit: 20 }).runs }
    } catch (error) { return errorResult(error) }
  }
  async function syncNow() {
    await manager.kick()
    return getSnapshot({ limit: 50 })
  }
  async function getJobLog(args: Args = {}): Promise<{ ok: true; log: RunLog } | ErrorResult> {
    try {
      const run = manager.runById(String(args.runId ?? ''))
      if (!run) throw new Error('未找到该运行记录')
      const entry = await manager.fetchLog(run, String(args.jobId ?? ''), String(args.name ?? ''))
      return { ok: true, log: entry }
    } catch (error) { return errorResult(error) }
  }
  async function cancelRun(args: Args = {}) {
    try {
      const result = await manager.cancelRun(String(args.runId ?? ''))
      return { ...result, snapshot: buildSnapshot({ limit: 50 }).runs }
    } catch (error) { return errorResult(error) }
  }
  async function retryDeployOrder(args: Args = {}) {
    try {
      const result = await manager.retryDeployOrder(String(args.runId ?? ''))
      return { ...result, snapshot: buildSnapshot({ limit: 50 }).runs }
    } catch (error) { return errorResult(error) }
  }
  function removeRun(args: Args = {}): { ok: true } | ErrorResult {
    try { manager.removeRun(String(args.runId ?? '')); return { ok: true } } catch (error) { return errorResult(error) }
  }
  async function workitemTokenStatus() {
    let hasToken = false
    let masked = ''
    let writable = false
    try {
      if (credentials) {
        const info = await credentials.describe(WORKITEM_TOKEN_REF)
        hasToken = info.configured
        masked = info.masked ?? ''
        writable = info.writable
      } else {
        hasToken = Boolean(process.env.YUNXIAO_WORKITEM_ACCESS_TOKEN)
        masked = hasToken ? '环境变量' : ''
      }
    } catch { /* report as not configured; the explicit action will explain errors */ }
    return { hasToken, masked, writable, credentialStore: Boolean(credentials) }
  }
  function statusResolutionSummary(cache: StatusCache) {
    const projects = cache?.projects && typeof cache.projects === 'object' ? cache.projects : {}
    const failed: Array<{ projectId: string; name: string; error: string }> = []
    let dynamic = 0
    for (const [projectId, entry] of Object.entries(projects)) {
      const types = entry?.types && typeof entry.types === 'object' ? Object.values(entry.types) : []
      const hasResolved = types.some(type => type?.resolved && Object.keys(type.resolved).length > 0)
      if (entry?.error || !hasResolved) failed.push({ projectId, name: entry?.name ?? '', error: entry?.error || '工作流中未匹配到状态' })
      else dynamic++
    }
    return { fetchedAt: cache?.fetchedAt || null, dynamicProjects: dynamic, fallbackProjects: failed.length, failedProjects: failed }
  }
  async function workitemSnapshot() {
    const st: WorkitemState = state.workitems
    const token = await workitemTokenStatus()
    const jobPublic = (key: string) => {
      const job: WorkitemJobSettings = st.jobs[key]
      return { enabled: job.enabled, time: job.time, lastRunDate: job.lastRunDate, lastStatus: job.lastStatus, nextRunAt: workitemManager.nextRunAt(key) }
    }
    return {
      ok: true,
      configured: Boolean(st.organizationId && st.userId && token.hasToken),
      token,
      organizationId: st.organizationId,
      userId: st.userId,
      jobs: { start: jobPublic('start'), finish: jobPublic('finish') },
      catchUp: { ...st.catchUp },
      statusOverrides: { ...st.statusOverrides },
      statusResolution: statusResolutionSummary(st.statusCache),
      runs: (st.runs ?? []).slice(0, 30),
    }
  }
  async function saveWorkitemSettings(args: Args = {}) {
    try {
      const st = state.workitems
      const org = typeof args.organizationId === 'string' ? args.organizationId.trim() : ''
      const user = typeof args.userId === 'string' ? args.userId.trim() : ''
      const token = typeof args.token === 'string' ? args.token.trim() : ''
      const clearToken = args.clearToken === true
      if (token && !credentials) throw new Error('DSH 凭据服务不可用，无法安全保存访问令牌')

      const jobPatches: Record<string, { time?: string; enabled?: boolean }> = {}
      if (isRecord(args.jobs)) {
        const jobsInput = args.jobs
        for (const key of Object.keys(JOB_DEFS)) {
          const patch = jobsInput[key]
          if (!isRecord(patch)) continue
          const next: { time?: string; enabled?: boolean } = {}
          if (typeof patch.time === 'string') next.time = formatHhmm(parseHhmm(patch.time))
          if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled
          jobPatches[key] = next
        }
      }
      let catchUpPatch: { mode?: string; windowHours?: number } | null = null
      if (isRecord(args.catchUp)) {
        const catchUpInput = args.catchUp
        catchUpPatch = {}
        if (catchUpInput.mode !== undefined) {
          if (typeof catchUpInput.mode !== 'string' || !CATCH_UP_MODES.includes(catchUpInput.mode)) throw new YunxiaoError('补跑策略无效')
          catchUpPatch.mode = catchUpInput.mode
        }
        if (catchUpInput.windowHours !== undefined) {
          const hours = Number(catchUpInput.windowHours)
          if (!Number.isFinite(hours) || hours < 0.5 || hours > 24) throw new YunxiaoError('补跑窗口应为 0.5–24 小时')
          catchUpPatch.windowHours = hours
        }
      }
      const overridePatch: Record<string, string> = {}
      if (isRecord(args.statusOverrides)) {
        const overridesInput = args.statusOverrides
        for (const key of ['TODO', 'IN_PROGRESS', 'DONE']) {
          const value = overridesInput[key]
          if (typeof value === 'string') overridePatch[key] = value.trim()
        }
      }

      // Validation complete; apply changes.
      if (org) st.organizationId = org
      if (user) st.userId = user
      for (const [key, patch] of Object.entries(jobPatches)) {
        const job = st.jobs[key]
        if (patch.time) job.time = patch.time
        if (typeof patch.enabled === 'boolean') job.enabled = patch.enabled
      }
      if (catchUpPatch) Object.assign(st.catchUp, catchUpPatch)
      if (Object.keys(overridePatch).length) Object.assign(st.statusOverrides, overridePatch)
      if (token) await credentials!.set(WORKITEM_TOKEN_REF, token)
      if (clearToken) {
        if (credentials) await credentials.unset(WORKITEM_TOKEN_REF)
        else delete process.env.YUNXIAO_WORKITEM_ACCESS_TOKEN
      }
      persist(state)
      return await workitemSnapshot()
    } catch (error) { return errorResult(error) }
  }
  async function runWorkitemJob(args: Args = {}) {
    try {
      const job = String(args.job ?? '')
      if (!JOB_DEFS[job]) throw new YunxiaoError('job 必须是 start 或 finish')
      const st = state.workitems
      const token = await readWorkitemToken()
      if (!st.organizationId || !st.userId || !token) throw new YunxiaoError('工作项自动化尚未配置完整（组织 ID、用户 ID 或访问令牌）')
      const run = await workitemManager.runJob(job, { trigger: 'manual' })
      return { ok: true, run, snapshot: await workitemSnapshot() }
    } catch (error) { return errorResult(error) }
  }
  async function previewTodayWorkitems(args: Args = {}) {
    try { return await workitemManager.todayWorkitems({ fresh: args.fresh === true }) } catch (error) { return errorResult(error) }
  }
  async function resolveWorkitemStatuses() {
    try {
      await workitemManager.resolveStatuses({ force: true })
      return await workitemSnapshot()
    } catch (error) { return errorResult(error) }
  }

  const toolEnabled = (name: string): boolean => aiToolEnabled(state.aiTools, name)
  function aiToolsSnapshot(): AiToolsSnapshot {
    const cfg = state.aiTools
    return {
      ok: true,
      enabled: cfg.enabled,
      tools: AI_TOOL_SPECS.map(spec => ({ ...spec, enabled: aiToolEnabled(cfg, spec.name) })),
    }
  }
  async function saveAiToolSettings(args: Args = {}): Promise<AiToolsSnapshot | ErrorResult> {
    try {
      const next = normalizeAiToolsState(state.aiTools)
      if (args.enabled !== undefined) {
        if (typeof args.enabled !== 'boolean') throw new YunxiaoError('enabled 必须是布尔值')
        next.enabled = args.enabled
      }
      if (args.tools !== undefined) {
        if (!isRecord(args.tools)) throw new YunxiaoError('tools 必须是对象')
        const disabled = new Set(next.disabled)
        for (const [name, value] of Object.entries(args.tools)) {
          if (!TOOL_NAME_SET.has(name)) continue
          if (typeof value !== 'boolean') throw new YunxiaoError(`工具 ${name} 的开关必须是布尔值`)
          if (value) disabled.delete(name)
          else disabled.add(name)
        }
        next.disabled = AI_TOOL_NAMES.filter(name => disabled.has(name))
      }
      state.aiTools = next
      persist(state)
      syncAiTools()
      return aiToolsSnapshot()
    } catch (error) { return errorResult(error) }
  }

  const service = { status, saveSettings, listApps, listEnvironments, getSnapshot, syncNow, execute, getJobLog, cancelRun, removeRun, retryDeployOrder, workitemSnapshot, saveWorkitemSettings, previewTodayWorkitems, runWorkitemJob, resolveWorkitemStatuses, aiToolsSnapshot, saveAiToolSettings }
  const wrapTool = (fn: (args: Args, exec?: unknown) => Promise<unknown>) => async (args: Args, exec?: unknown): Promise<unknown> => {
    try { return await fn(args ?? {}, exec) } catch (error) { return errorResult(error) }
  }
  const tools: ToolDefinition[] = [
    {
      name: 'yunxiao_list_apps',
      description: '列出云效 AppStack 应用及常用次数。refresh=true 强制回源；只读，不会触发部署。',
      parameters: { type: 'object', additionalProperties: true, properties: { refresh: { type: 'boolean' }, tags: { type: 'array', items: { type: 'string' } } } },
      output: OUTPUT,
      timeoutMs: 70000,
      execute: wrapTool(async args => {
        const res = await listApps({ refresh: args.refresh === true, tags: args.tags })
        if (!res.ok) return res
        return { ok: true, refreshedAt: res.refreshedAt, cached: Boolean(res.cached), apps: res.apps }
      }),
    },
    {
      name: 'yunxiao_get_runs',
      description: '读取云效发布运行、阶段任务、自动部署单与已保存的失败日志。只读。',
      parameters: { type: 'object', additionalProperties: true, properties: { activeOnly: { type: 'boolean' }, limit: { type: 'integer', minimum: 1, maximum: 50 } } },
      output: OUTPUT,
      timeoutMs: 15000,
      execute: wrapTool(async args => {
        const snap = buildSnapshot({ activeOnly: args.activeOnly === true, limit: args.limit ?? 20 })
        return { ok: true, runs: snap.runs.map(run => ({ ...run, logs: run.logs.map(log => ({ ...log, content: log.content.slice(0, 6000) })) })) }
      }),
    },
    {
      name: 'yunxiao_deploy',
      description: '触发云效 AppStack 发布流水线，并按原项目规则自动创建部署单。写操作：仅在用户明确确认了应用、环境、分支之后调用，并且必须传 confirmed=true；环境名用 yunxiao_list_envs 从应用实际环境读取，不要自行猜测或扩大应用列表。',
      parameters: {
        type: 'object', additionalProperties: true,
        properties: { apps: { type: 'array', items: { type: 'string' }, description: '已确认的应用名列表' }, envName: { type: 'string', description: '目标环境名（yunxiao_list_envs 返回的 environments[].name）' }, branch: { type: 'string', description: '显式分支；不传则按环境默认分支（test/dev→同名分支，uat/prod→master），其余环境使用流程配置的默认分支' }, confirmed: { type: 'boolean', description: '用户是否已确认本次发布' } },
        required: ['apps', 'envName', 'confirmed'],
      },
      output: OUTPUT,
      timeoutMs: 120000,
      execute: wrapTool(async args => {
        if (args.confirmed !== true) return { ok: false, error: '发布需要用户确认；请先向用户核对应用、环境、分支，再传 confirmed=true' }
        if (!Array.isArray(args.apps) || !args.apps.length) return { ok: false, error: 'apps 必须是非空应用名数组' }
        return await execute({ apps: args.apps, envName: args.envName, branch: args.branch })
      }),
    },
    {
      name: 'yunxiao_create_deploy_order',
      description: '对一次未自动创建部署单的云效发布运行（deployAttempt 为 failed/skipped），按该运行里 AppStack 部署任务的环境与参数手动补建部署单。写操作：会真实创建部署单并触发部署，仅在用户明确确认后调用，并且必须传 confirmed=true。',
      parameters: {
        type: 'object', additionalProperties: true,
        properties: { runId: { type: 'string', description: '运行记录 ID（yunxiao_get_runs 返回的 runs[].id）' }, confirmed: { type: 'boolean', description: '用户是否已确认补建部署单' } },
        required: ['runId', 'confirmed'],
      },
      output: OUTPUT,
      timeoutMs: 120000,
      execute: wrapTool(async args => {
        if (args.confirmed !== true) return { ok: false, error: '补建部署单需要用户确认，请传 confirmed=true' }
        return await retryDeployOrder({ runId: args.runId })
      }),
    },
    {
      name: 'yunxiao_get_job_logs',
      description: '读取一次发布中某个任务的日志；传 jobId 时即时拉取，不传则返回该运行已保存的任务与日志。只读。',
      parameters: { type: 'object', additionalProperties: true, properties: { runId: { type: 'string' }, jobId: { type: 'string' }, name: { type: 'string' } }, required: ['runId'] },
      output: OUTPUT,
      timeoutMs: 70000,
      execute: wrapTool(async args => {
        if (args.jobId) {
          const res = await getJobLog(args)
          if (!res.ok) return res
          return { ok: true, log: { ...res.log, content: res.log.content.slice(0, 20000) } }
        }
        const run = state.runs.find(item => item.id === args.runId)
        if (!run) return { ok: false, error: '未找到该运行记录' }
        return { ok: true, pipelineRunId: run.pipelineRunId, status: run.status, jobs: run.jobs ?? [], logs: run.logs ?? [] }
      }),
    },
    {
      name: 'yunxiao_cancel_pipeline',
      description: '取消正在运行的云效发布流水线。破坏性写操作：仅在用户明确要求取消该运行记录后调用，并且必须传 confirmed=true。',
      parameters: { type: 'object', additionalProperties: true, properties: { runId: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['runId', 'confirmed'] },
      output: OUTPUT,
      timeoutMs: 70000,
      execute: wrapTool(async args => {
        if (args.confirmed !== true) return { ok: false, error: '取消流水线需要用户确认，请传 confirmed=true' }
        return await cancelRun({ runId: args.runId })
      }),
    },
    {
      name: 'yunxiao_list_envs',
      description: '只读列出所选应用共有的云效环境（环境名、展示名与状态）。发布前先用它确定 envName；不会触发部署。',
      parameters: { type: 'object', additionalProperties: true, properties: { apps: { type: 'array', items: { type: 'string' }, description: '应用名列表' } }, required: ['apps'] },
      output: OUTPUT,
      timeoutMs: 70000,
      execute: wrapTool(async args => await listEnvironments({ apps: args.apps })),
    },
    {
      name: 'yunxiao_workitems_status',
      description: '读取云效工作项自动流转配置状态：两个定时任务的开关、时间与下次执行时间，以及最近运行结果。只读，不返回令牌。',
      parameters: { type: 'object', additionalProperties: true, properties: {} },
      output: OUTPUT,
      timeoutMs: 15000,
      execute: wrapTool(async () => {
        const snap = await workitemSnapshot()
        return { ...snap, runs: (snap.runs ?? []).slice(0, 10) }
      }),
    },
    {
      name: 'yunxiao_workitems_today',
      description: '只读列出今天的工作项（负责人为配置的 userId、计划开始时间为今天，跨全部项目），含当前状态与今日流转结果。',
      parameters: { type: 'object', additionalProperties: true, properties: {} },
      output: OUTPUT,
      timeoutMs: 180000,
      execute: wrapTool(async () => await previewTodayWorkitems()),
    },
    {
      name: 'yunxiao_workitems_run',
      description: '立即执行一次云效工作项流转（start=待处理→处理中；finish=处理中→已完成并登记工时）。写操作：会真实修改工作项状态并登记工时，仅在用户明确确认后调用，并且必须传 confirmed=true。',
      parameters: { type: 'object', additionalProperties: true, properties: { job: { type: 'string', enum: ['start', 'finish'], description: '任务类型：start 或 finish' }, confirmed: { type: 'boolean', description: '用户是否已确认本次执行' } }, required: ['job', 'confirmed'] },
      output: OUTPUT,
      timeoutMs: 180000,
      execute: wrapTool(async args => {
        if (args.confirmed !== true) return { ok: false, error: '执行工作项流转需要用户确认；请先向用户核对任务类型与影响，再传 confirmed=true' }
        return await runWorkitemJob(args)
      }),
    },
  ]
  // Runtime guard: keeps disabled tools inert even when the host cannot unregister them.
  for (const tool of tools) {
    const run = tool.execute
    tool.execute = async (args, exec) => {
      if (!toolEnabled(tool.name)) return { ok: false, error: `AI 工具 ${tool.name} 已停用，请在云效工作台的「AI 工具」中开启` }
      try { return await run(args ?? {}, exec) } catch (error) { return errorResult(error) }
    }
  }
  const registered = new Map<string, (() => void) | null>()
  function syncAiTools(): void {
    for (const tool of tools) {
      const want = toolEnabled(tool.name)
      if (want && !registered.has(tool.name)) {
        const dispose = ctx.tools.register(tool)
        registered.set(tool.name, typeof dispose === 'function' ? dispose : null)
      } else if (!want && registered.has(tool.name)) {
        const dispose = registered.get(tool.name)
        // Hosts that return no disposer keep the registration; the runtime guard blocks execution instead.
        if (!dispose) continue
        registered.delete(tool.name)
        try { dispose() } catch { /* host already released the registration */ }
      }
    }
  }
  syncAiTools()

  Object.defineProperty(service, 'typertRemote', {
    configurable: false, enumerable: false, writable: false,
    value: { service, serviceKey: SERVICE, namespace: SERVICE },
  })
  ctx.provide(SERVICE, service)
  manager.start()
  workitemManager.start()
  const stop = () => { manager.stop(); workitemManager.stop() }
  // Cordis 4.3（DSH 0.4.0）不再派发 dispose 事件，定时器回收改挂 effect；旧宿主退回 dispose。
  if (typeof ctx.effect === 'function') ctx.effect(() => () => { stop() }, `${PACKAGE}: timers`)
  else ctx.on('dispose', stop)
}

export { stateFile }