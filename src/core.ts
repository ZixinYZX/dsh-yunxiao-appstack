// Yunxiao AppStack API and pure deployment helpers. No DSH dependencies here.
import type { RunRef, TimerLike } from './types.js'

export const defaultSetInterval = (fn: () => void, ms: number): TimerLike => setInterval(fn, ms)
export const defaultClearInterval = (handle: TimerLike): void => {
  clearInterval(handle as unknown as Parameters<typeof clearInterval>[0])
}

export const API_BASE = 'https://openapi-rdc.aliyuncs.com'
// 默认分支按环境名映射；未命中的环境留空时回退到流程 sources 配置的默认分支。
export const ENV_BRANCH_MAP: Record<string, string> = {
  测试: 'test', 开发: 'dev', UAT: 'master', 生产: 'master',
  test: 'test', dev: 'dev', uat: 'master', prod: 'master',
}
export const ENVIRONMENTS = Object.keys(ENV_BRANCH_MAP)
export const TERMINAL = new Set(['SUCCESS', 'FAIL', 'FAILED', 'CANCELED', 'CANCELLED'])
export const DEPLOY_TERMINAL = new Set(['SUCCESS', 'FAILED', 'FAIL', 'CANCELED', 'CANCELLED'])
const COMMON = ['namespace', 'function', 'cpuLimit', 'memoryLimit', 'cpuRequest', 'memoryRequest', 'replicas', 'nacosNamespace']

export class YunxiaoError extends Error {
  status: number
  constructor(message: string, status = 0) {
    super(message)
    this.name = 'YunxiaoError'
    this.status = status
  }
}

export type JsonRecord = Record<string, unknown>

export const isRecord = (value: unknown): value is JsonRecord => value !== null && typeof value === 'object' && !Array.isArray(value)

export function jsonRecord(value: unknown): JsonRecord {
  return isRecord(value) ? value : {}
}

export function jsonList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function isAbortError(error: unknown): boolean {
  return isRecord(error) && error.name === 'AbortError'
}

export interface WorkflowSource {
  sign: string
  repo: string | null
  defaultBranch: string | null
}

export interface ReleasePlan {
  workflowSn: string
  stageSn: string
  workflowName: string
  branch: string
  sources: WorkflowSource[]
  params: Record<string, string>
}

export type PipelineJob = JsonRecord

export type JobWithStage = JsonRecord & { stageName: string; stageStatus?: string }

export interface DeploymentSpecInput {
  appName: string
  orchestration: unknown
  job: unknown
  now?: Date
}

export interface DeploymentSpec {
  envName: string
  orchestrationRevisionSha: string
  changeOrderName: string
  params: Record<string, unknown>
  payload: {
    changeOrderName: string
    type: string
    deploymentChangedCheck: boolean
    envs: Record<string, { values: Record<string, unknown> }>
    orchestrationRevisionSha: string
    description: string
  }
}

export interface ApiRequestOptions {
  query?: Record<string, unknown>
  body?: unknown
  auth?: boolean
}

export interface CreateApiOptions {
  organizationId?: string | (() => string)
  token?: string | (() => string | Promise<string>)
  fetchImpl?: typeof fetch
  timeoutMs?: number
  baseUrl?: string
}

export interface YunxiaoApi {
  listApps(options?: { tags?: string[] }): Promise<unknown[]>
  listEnvironments(appName: string): Promise<unknown[]>
  listWorkflows(appName: string): Promise<unknown>
  executeStage(appName: string, workflowSn: string, stageSn: string, params: Record<string, string>): Promise<unknown>
  getPipelineRun(run: RunRef): Promise<unknown>
  getJobLog(run: RunRef, jobId: string): Promise<unknown>
  getLatestOrchestration(appName: string, envName: string): Promise<unknown>
  createChangeOrder(appName: string, payload: unknown): Promise<unknown>
  getChangeOrder(appName: string, sn: string): Promise<unknown>
  cancelExecution(run: RunRef): Promise<unknown>
}

const enc = (value: unknown) => encodeURIComponent(String(value))
const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

export function firstText(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value) return value
  }
  return ''
}

function parseJson(value: unknown, fallback: unknown = null): unknown {
  if (isRecord(value) || Array.isArray(value)) return value
  if (typeof value !== 'string' || !value.trim()) return fallback
  try { return JSON.parse(value) } catch { return fallback }
}

export function getCodeSources(stage: unknown): WorkflowSource[] {
  const stageRecord = jsonRecord(stage)
  const pipeline = isRecord(stageRecord.pipeline) ? stageRecord.pipeline : {}
  const cfg = isRecord(pipeline.pipeline) ? pipeline.pipeline : pipeline
  const vo = isRecord(cfg.pipelineConfigVo) ? cfg.pipelineConfigVo : cfg
  const sources = parseJson(vo.sources, [])
  if (!Array.isArray(sources)) return []
  return sources.flatMap((source): WorkflowSource[] => {
    const sourceRecord = jsonRecord(source)
    const data = jsonRecord(sourceRecord.data)
    const sign = firstText(sourceRecord.sign, sourceRecord.name)
    if (!sign) return []
    return [{ sign, repo: typeof data.repo === 'string' ? data.repo : null, defaultBranch: typeof data.branch === 'string' ? data.branch : null }]
  })
}

export function workflowEnvNames(workflow: unknown): string[] {
  const names = new Set<string>()
  for (const stage of jsonList(jsonRecord(workflow).releaseStages)) {
    const yaml = jsonRecord(jsonRecord(stage).pipeline).pipelineYaml
    if (typeof yaml !== 'string' || !yaml) continue
    for (const match of yaml.matchAll(/ENV_NAME['"]?\s*[:=]\s*['"]?([^\s'",}\]]+)/g)) {
      if (match[1]) names.add(match[1])
    }
  }
  return [...names]
}

export function pickWorkflow(workflows: unknown, envName: string): JsonRecord | null {
  if (!Array.isArray(workflows)) return null
  const target = str(envName).toLowerCase()
  if (!target) return null
  const items = workflows.filter(isRecord)
  const byName = items.find(item => String(item.name ?? '').toLowerCase().includes(target))
  if (byName) return byName
  return items.find(item => workflowEnvNames(item).some(name => {
    const value = name.toLowerCase()
    return value === target || value.split(/[-_]/).includes(target)
  })) ?? null
}

export function buildReleasePlan(workflows: unknown, envName: string, explicitBranch = ''): ReleasePlan {
  const envKey = str(envName)
  const workflow = pickWorkflow(workflows, envKey)
  if (!workflow) throw new YunxiaoError(`未找到环境「${envKey}」对应的发布流程，已停止，未触发任何发布`)
  const stage = jsonRecord(jsonList(workflow.releaseStages)[0])
  const workflowSn = typeof workflow.sn === 'string' ? workflow.sn : ''
  const stageSn = typeof stage.sn === 'string' ? stage.sn : ''
  if (!workflowSn || !stageSn) throw new YunxiaoError('发布流程缺少 workflowSn 或 stageSn，无法触发')
  const sources = getCodeSources(stage)
  const mapped = ENV_BRANCH_MAP[envKey] || ENV_BRANCH_MAP[envKey.toLowerCase()] || ''
  const branch = str(explicitBranch) || mapped || sources.map(source => source.defaultBranch).find(Boolean) || ''
  if (!branch) throw new YunxiaoError(`环境「${envKey}」没有默认分支，请手动填写分支`)
  const params: Record<string, string> = {}
  for (const source of sources) params[source.sign] = branch
  const workflowName = typeof workflow.name === 'string' && workflow.name ? workflow.name : workflowSn
  return { workflowSn, stageSn, workflowName, branch, sources, params }
}

export function isDeployJob(job: unknown): boolean {
  const name = String(jsonRecord(job).name ?? '')
  return name.includes('AppStack') || name.includes('部署')
}

export function isDeployTrigger(job: unknown): boolean {
  const record = jsonRecord(job)
  return isDeployJob(job) && record.status === 'RUNNING' && String(record.result ?? '').includes('请点击上方链接创建部署单')
}

export function allJobs(run: unknown): JobWithStage[] {
  const root = jsonRecord(run)
  const pipelineRun = isRecord(root.pipelineRun) ? root.pipelineRun : root
  return jsonList(pipelineRun.stages).flatMap(stage => {
    const stageRecord = jsonRecord(stage)
    const info = isRecord(stageRecord.stageInfo) ? stageRecord.stageInfo : stageRecord
    return jsonList(info.jobs).map((job): JobWithStage => {
      const jobRecord = jsonRecord(job)
      return { ...jobRecord, stageName: typeof info.name === 'string' ? info.name : '', stageStatus: typeof info.status === 'string' ? info.status : '' }
    })
  })
}

export function pipelineStatus(run: unknown): string {
  const root = jsonRecord(run)
  const raw = isRecord(root.pipelineRun) ? root.pipelineRun : root
  return String(raw.status ?? root.status ?? 'UNKNOWN').toUpperCase()
}

export function extractDeployEnv(job: unknown): string {
  const jobParams = parseJson(jsonRecord(job).params, null)
  const step = isRecord(jobParams) ? jsonList(jobParams.steps)[0] : null
  return str(jsonRecord(step).ENV_NAME)
}

export function buildDeploymentSpec({ appName, orchestration, job, now = new Date() }: DeploymentSpecInput): DeploymentSpec {
  const jobParamsRaw = parseJson(jsonRecord(job).params, null)
  const jobParams = isRecord(jobParamsRaw) ? jobParamsRaw : null
  const step = jobParams ? jsonRecord(jsonList(jobParams.steps)[0]) : null
  const envName = step ? str(step.ENV_NAME) : ''
  if (!jobParams || !step || !envName) throw new YunxiaoError('无法从部署任务参数中提取环境名称，已跳过创建部署单')
  const orchestrationRecord = jsonRecord(orchestration)
  const revision = jsonRecord(orchestrationRecord.revision)
  const sha = typeof revision.sha === 'string' ? revision.sha : ''
  if (!sha) throw new YunxiaoError('无法获取最新编排版本的 revision.sha，已跳过创建部署单')
  const params: Record<string, unknown> = {}
  for (const key of COMMON) if (jobParams[key]) params[key] = jobParams[key]
  if (jobParams.javaOps) params.JAVA_OPTS = jobParams.javaOps
  params.envName = envName
  params.appName = appName
  for (const item of jsonList(orchestrationRecord.placeholderList)) {
    const entry = jsonRecord(item)
    const name = typeof entry.name === 'string' ? entry.name : ''
    if (name && entry.value && !(name in params)) params[name] = entry.value
  }
  for (const item of jsonList(step.IMAGE_LIST)) {
    const entry = jsonRecord(item)
    const image = parseJson(entry.value, null)
    const label = typeof entry.label === 'string' && entry.label ? entry.label : 'backend'
    if (isRecord(image) && image.dockerUrl) params[`image.${label}`] = image.dockerUrl
  }
  if (typeof step.CUSTOM_PARAMS === 'string' && step.CUSTOM_PARAMS) {
    const custom = parseJson(decodeURIComponent(step.CUSTOM_PARAMS), null)
    if (isRecord(custom)) Object.assign(params, custom)
  }
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return {
    envName,
    orchestrationRevisionSha: sha,
    changeOrderName: `${stamp}-自动部署-flow`,
    // ponytail: a duplicate click on the same second can share a name; the automation key + API read-back remain authoritative.
    params,
    payload: {
      changeOrderName: `${stamp}-自动部署-flow`,
      type: 'Deploy',
      deploymentChangedCheck: true,
      envs: { [envName]: { values: params } },
      orchestrationRevisionSha: sha,
      description: '自动创建的部署单',
    },
  }
}

export function findFailedBuildJobs(run: unknown): JobWithStage[] {
  const root = jsonRecord(run)
  const pipelineRun = isRecord(root.pipelineRun) ? root.pipelineRun : root
  const failed: JobWithStage[] = []
  for (const stage of jsonList(pipelineRun.stages)) {
    const stageRecord = jsonRecord(stage)
    const info = isRecord(stageRecord.stageInfo) ? stageRecord.stageInfo : stageRecord
    const stageName = String(info.name ?? '')
    if (info.status !== 'FAIL' && info.status !== 'FAILED') continue
    if (!/(构建|build|编译|compile)/i.test(stageName)) continue
    for (const job of jsonList(info.jobs)) {
      const jobRecord = jsonRecord(job)
      if (jobRecord.status === 'FAIL' || jobRecord.status === 'FAILED') failed.push({ ...jobRecord, stageName })
    }
  }
  return failed
}

export function describeError(error: unknown): string {
  if (isAbortError(error)) return '请求超时，请检查网络或稍后重试'
  return error instanceof Error ? error.message : String(error)
}

export function createApi({ organizationId = () => '', token, fetchImpl = globalThis.fetch, timeoutMs = 60000, baseUrl = API_BASE }: CreateApiOptions = {}): YunxiaoApi {
  if (typeof fetchImpl !== 'function') throw new YunxiaoError('当前运行环境不支持 fetch')
  const org = (): string => {
    // Supports a live getter so settings changes apply to the next request without remounting the API.
    const value = str(typeof organizationId === 'function' ? organizationId() : organizationId)
    if (!value) throw new YunxiaoError('尚未配置组织 ID')
    return value
  }
  const resolveToken = async () => str(typeof token === 'function' ? await token() : token)
  async function request(method: string, path: string, { query, body, auth = true }: ApiRequestOptions = {}): Promise<unknown> {
    const url = new URL(baseUrl + path)
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
    }
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (auth) {
      const secret = await resolveToken()
      if (!secret) throw new YunxiaoError('尚未配置云效访问令牌，请先在云效 AppStack 工作台完成设置')
      headers['x-yunxiao-token'] = secret
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    let response: Response
    try {
      response = await fetchImpl(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal })
    } catch (error) {
      if (isAbortError(error)) throw new YunxiaoError('云效接口请求超时')
      throw new YunxiaoError(`云效接口连接失败：${describeError(error)}`)
    } finally {
      clearTimeout(timer)
    }
    const raw = await response.text()
    let data: unknown = null
    if (raw) { try { data = JSON.parse(raw) } catch { data = null } }
    const payload = jsonRecord(data)
    if (!response.ok) {
      const payloadError = jsonRecord(payload.error)
      let message = firstText(payload.errorMessage, payload.message, payload.errorMsg, payloadError.message) || raw.slice(0, 300) || response.statusText
      if (auth) message = message.replaceAll(await resolveToken(), '***')
      if (response.status === 401) throw new YunxiaoError(`云效认证失败（401），请检查访问令牌：${message}`, 401)
      if (response.status === 403) throw new YunxiaoError(`云效权限不足（403）：${message}`, 403)
      if (response.status === 404) throw new YunxiaoError(`云效资源未找到（404）：${message}`, 404)
      throw new YunxiaoError(`云效接口错误（${response.status}）：${message}`, response.status)
    }
    if (isRecord(data) && (data.success === false || (data.code && !['200', '0', 'OK', 'SUCCESS'].includes(String(data.code)) && !data.pipelineRun && !data.data && !Array.isArray(data)))) {
      const message = firstText(payload.errorMessage, payload.message, payload.errorMsg) || String(data.code ?? '')
      throw new YunxiaoError(`云效接口返回失败：${message}`)
    }
    return data ?? {}
  }
  const root = () => `/oapi/v1/appstack/organizations/${enc(org())}`
  const app = (name: string) => `${root()}/apps/${enc(name)}`
  return {
    async listApps({ tags = [] }: { tags?: string[] } = {}) {
      const apps: unknown[] = []
      let nextToken: string | undefined
      for (let page = 0; page < 1000; page++) {
        const query: Record<string, unknown> = { pagination: 'keyset', orderBy: 'id', sort: 'asc', perPage: 100, nextToken }
        if (tags.length) query.tags = tags.join(',')
        const payload = jsonRecord(await request('GET', `${root()}/apps:search`, { query }))
        const rows = payload.data ?? payload.items ?? payload.apps ?? []
        if (Array.isArray(rows)) apps.push(...rows)
        nextToken = payload.nextToken ? String(payload.nextToken) : undefined
        if (!nextToken) break
      }
      return apps
    },
    async listEnvironments(appName: string) {
      const envs: unknown[] = []
      let nextToken: string | undefined
      for (let page = 0; page < 100; page++) {
        const payload = jsonRecord(await request('GET', `${app(appName)}/envs`, { query: { pagination: 'keyset', perPage: 100, orderBy: 'id', sort: 'asc', nextToken } }))
        const rows = payload.data ?? payload.items ?? payload.envs ?? []
        if (Array.isArray(rows)) envs.push(...rows)
        nextToken = payload.nextToken ? String(payload.nextToken) : undefined
        if (!nextToken) break
      }
      return envs
    },
    listWorkflows: (appName: string) => request('GET', `${app(appName)}/releaseWorkflows`),
    executeStage: (appName: string, workflowSn: string, stageSn: string, params: Record<string, string>) => request('POST', `${app(appName)}/releaseWorkflows/${enc(workflowSn)}/releaseStages/${enc(stageSn)}:execute`, { body: { params } }),
    getPipelineRun: (run: RunRef) => request('GET', `${app(run.appName)}/releaseWorkflows/${enc(run.workflowSn)}/releaseStages/${enc(run.stageSn)}/executions/${enc(run.pipelineRunId)}:getPipelineRun`),
    getJobLog: (run: RunRef, jobId: string) => request('GET', `${app(run.appName)}/releaseWorkflows/${enc(run.workflowSn)}/releaseStages/${enc(run.stageSn)}/executions/${enc(run.pipelineRunId)}:pipelineJobLog`, { query: { jobId } }),
    getLatestOrchestration: (appName: string, envName: string) => request('GET', `${app(appName)}/envs/${enc(envName)}/orchestration:latestAvailable`),
    createChangeOrder: (appName: string, payload: unknown) => request('POST', `${app(appName)}/changeOrders`, { body: payload }),
    getChangeOrder: (appName: string, sn: string) => request('GET', `${app(appName)}/changeOrders/${enc(sn)}`),
    cancelExecution: (run: RunRef) => request('POST', `${app(run.appName)}/releaseWorkflows/${enc(run.workflowSn)}/releaseStages/${enc(run.stageSn)}/executions/${enc(run.pipelineRunId)}:cancel`),
  }
}