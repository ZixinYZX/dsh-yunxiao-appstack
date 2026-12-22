// Yunxiao AppStack API and pure deployment helpers. No DSH dependencies here.
export const API_BASE = 'https://openapi-rdc.aliyuncs.com'
// 默认分支按环境名映射；未命中的环境留空时回退到流程 sources 配置的默认分支。
export const ENV_BRANCH_MAP = {
  测试: 'test', 开发: 'dev', UAT: 'master', 生产: 'master',
  test: 'test', dev: 'dev', uat: 'master', prod: 'master',
}
export const ENVIRONMENTS = Object.keys(ENV_BRANCH_MAP)
export const TERMINAL = new Set(['SUCCESS', 'FAIL', 'FAILED', 'CANCELED', 'CANCELLED'])
export const DEPLOY_TERMINAL = new Set(['SUCCESS', 'FAILED', 'FAIL', 'CANCELED', 'CANCELLED'])
const COMMON = ['namespace', 'function', 'cpuLimit', 'memoryLimit', 'cpuRequest', 'memoryRequest', 'replicas', 'nacosNamespace']

export class YunxiaoError extends Error {
  constructor(message, status = 0) {
    super(message)
    this.name = 'YunxiaoError'
    this.status = status
  }
}

const enc = value => encodeURIComponent(String(value))
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const str = value => (typeof value === 'string' ? value.trim() : '')

function parseJson(value, fallback = null) {
  if (isObject(value) || Array.isArray(value)) return value
  if (typeof value !== 'string' || !value.trim()) return fallback
  try { return JSON.parse(value) } catch { return fallback }
}

export function getCodeSources(stage) {
  const cfg = stage?.pipeline?.pipeline ?? stage?.pipeline ?? {}
  const vo = cfg.pipelineConfigVo ?? cfg
  const sources = parseJson(vo?.sources, [])
  if (!Array.isArray(sources)) return []
  return sources.flatMap(source => {
    const sign = source?.sign || source?.name
    if (!sign) return []
    return [{ sign, repo: source?.data?.repo ?? null, defaultBranch: source?.data?.branch ?? null }]
  })
}

export function workflowEnvNames(workflow) {
  const names = new Set()
  for (const stage of Array.isArray(workflow?.releaseStages) ? workflow.releaseStages : []) {
    const yaml = stage?.pipeline?.pipelineYaml
    if (typeof yaml !== 'string' || !yaml) continue
    for (const match of yaml.matchAll(/ENV_NAME['"]?\s*[:=]\s*['"]?([^\s'",}\]]+)/g)) {
      if (match[1]) names.add(match[1])
    }
  }
  return [...names]
}

export function pickWorkflow(workflows, envName) {
  if (!Array.isArray(workflows)) return null
  const target = str(envName).toLowerCase()
  if (!target) return null
  const byName = workflows.find(item => String(item?.name ?? '').toLowerCase().includes(target))
  if (byName) return byName
  return workflows.find(item => workflowEnvNames(item).some(name => {
    const value = name.toLowerCase()
    return value === target || value.split(/[-_]/).includes(target)
  })) ?? null
}

export function buildReleasePlan(workflows, envName, explicitBranch = '') {
  const envKey = str(envName)
  const workflow = pickWorkflow(workflows, envKey)
  if (!workflow) throw new YunxiaoError(`未找到环境「${envKey}」对应的发布流程，已停止，未触发任何发布`)
  const stage = workflow.releaseStages?.[0]
  if (!workflow.sn || !stage?.sn) throw new YunxiaoError('发布流程缺少 workflowSn 或 stageSn，无法触发')
  const sources = getCodeSources(stage)
  const mapped = ENV_BRANCH_MAP[envKey] || ENV_BRANCH_MAP[envKey.toLowerCase()] || ''
  const branch = str(explicitBranch) || mapped || sources.map(source => source.defaultBranch).find(Boolean) || ''
  if (!branch) throw new YunxiaoError(`环境「${envKey}」没有默认分支，请手动填写分支`)
  const params = {}
  for (const source of sources) params[source.sign] = branch
  return { workflowSn: workflow.sn, stageSn: stage.sn, workflowName: workflow.name ?? workflow.sn, branch, sources, params }
}

export function isDeployJob(job) {
  const name = String(job?.name ?? '')
  return name.includes('AppStack') || name.includes('部署')
}

export function isDeployTrigger(job) {
  return isDeployJob(job) && job?.status === 'RUNNING' && String(job?.result ?? '').includes('请点击上方链接创建部署单')
}

export function allJobs(run) {
  const pipelineRun = run?.pipelineRun ?? run ?? {}
  return (pipelineRun.stages ?? []).flatMap(stage => {
    const info = stage?.stageInfo ?? stage ?? {}
    return (info.jobs ?? []).map(job => ({ ...job, stageName: info.name ?? '', stageStatus: info.status ?? '' }))
  })
}

export function pipelineStatus(run) {
  const raw = run?.pipelineRun ?? run ?? {}
  return String(raw.status ?? run?.status ?? 'UNKNOWN').toUpperCase()
}

export function extractDeployEnv(job) {
  const jobParams = parseJson(job?.params, null)
  const step = Array.isArray(jobParams?.steps) ? jobParams.steps[0] : null
  return str(step?.ENV_NAME)
}

export function buildDeploymentSpec({ appName, orchestration, job, now = new Date() }) {
  const jobParams = parseJson(job?.params, null)
  const step = Array.isArray(jobParams?.steps) ? jobParams.steps[0] : null
  const envName = str(step?.ENV_NAME)
  if (!isObject(jobParams) || !isObject(step) || !envName) throw new YunxiaoError('无法从部署任务参数中提取环境名称，已跳过创建部署单')
  const sha = orchestration?.revision?.sha
  if (!sha) throw new YunxiaoError('无法获取最新编排版本的 revision.sha，已跳过创建部署单')
  const params = {}
  for (const key of COMMON) if (jobParams[key]) params[key] = jobParams[key]
  if (jobParams.javaOps) params.JAVA_OPTS = jobParams.javaOps
  params.envName = envName
  params.appName = appName
  for (const item of orchestration.placeholderList ?? []) {
    if (item?.name && item?.value && !(item.name in params)) params[item.name] = item.value
  }
  for (const item of Array.isArray(step.IMAGE_LIST) ? step.IMAGE_LIST : []) {
    const image = parseJson(item?.value, null)
    const label = item?.label || 'backend'
    if (image?.dockerUrl) params[`image.${label}`] = image.dockerUrl
  }
  if (typeof step.CUSTOM_PARAMS === 'string' && step.CUSTOM_PARAMS) {
    const custom = parseJson(decodeURIComponent(step.CUSTOM_PARAMS), null)
    if (isObject(custom)) Object.assign(params, custom)
  }
  const pad = n => String(n).padStart(2, '0')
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

export function findFailedBuildJobs(run) {
  const pipelineRun = run?.pipelineRun ?? run ?? {}
  const failed = []
  for (const stage of pipelineRun.stages ?? []) {
    const info = stage?.stageInfo ?? stage ?? {}
    const stageName = String(info.name ?? '')
    if (info.status !== 'FAIL' && info.status !== 'FAILED') continue
    if (!/(构建|build|编译|compile)/i.test(stageName)) continue
    for (const job of info.jobs ?? []) {
      if (job?.status === 'FAIL' || job?.status === 'FAILED') failed.push({ ...job, stageName })
    }
  }
  return failed
}

export function describeError(error) {
  if (error?.name === 'AbortError') return '请求超时，请检查网络或稍后重试'
  return error instanceof Error ? error.message : String(error)
}

export function createApi({ organizationId = () => '', token, fetchImpl = globalThis.fetch, timeoutMs = 60000, baseUrl = API_BASE } = {}) {
  if (typeof fetchImpl !== 'function') throw new YunxiaoError('当前运行环境不支持 fetch')
  const org = () => {
    // Supports a live getter so settings changes apply to the next request without remounting the API.
    const value = str(typeof organizationId === 'function' ? organizationId() : organizationId)
    if (!value) throw new YunxiaoError('尚未配置组织 ID')
    return value
  }
  async function request(method, path, { query, body, auth = true } = {}) {
    const url = new URL(baseUrl + path)
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
    }
    const headers = { Accept: 'application/json' }
    if (auth) {
      const secret = str(typeof token === 'function' ? await token() : token)
      if (!secret) throw new YunxiaoError('尚未配置云效访问令牌，请先在云效 AppStack 工作台完成设置')
      headers['x-yunxiao-token'] = secret
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    let response
    try {
      response = await fetchImpl(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal })
    } catch (error) {
      if (error?.name === 'AbortError') throw new YunxiaoError('云效接口请求超时')
      throw new YunxiaoError(`云效接口连接失败：${describeError(error)}`)
    } finally {
      clearTimeout(timer)
    }
    const raw = await response.text()
    let data = null
    if (raw) { try { data = JSON.parse(raw) } catch { data = null } }
    if (!response.ok) {
      let message = data?.errorMessage || data?.message || data?.errorMsg || (isObject(data?.error) ? data.error.message : '') || raw.slice(0, 300) || response.statusText
      if (auth) message = message.replaceAll(str(typeof token === 'function' ? await token() : token), '***')
      if (response.status === 401) throw new YunxiaoError(`云效认证失败（401），请检查访问令牌：${message}`, 401)
      if (response.status === 403) throw new YunxiaoError(`云效权限不足（403）：${message}`, 403)
      if (response.status === 404) throw new YunxiaoError(`云效资源未找到（404）：${message}`, 404)
      throw new YunxiaoError(`云效接口错误（${response.status}）：${message}`, response.status)
    }
    if (isObject(data) && (data.success === false || (data.code && !['200', '0', 'OK', 'SUCCESS'].includes(String(data.code)) && !data.pipelineRun && !data.data && !Array.isArray(data)))) {
      throw new YunxiaoError(`云效接口返回失败：${data.errorMessage || data.message || data.errorMsg || data.code}`)
    }
    return data ?? {}
  }
  const root = () => `/oapi/v1/appstack/organizations/${enc(org())}`
  const app = name => `${root()}/apps/${enc(name)}`
  return {
    async listApps({ tags = [] } = {}) {
      const apps = []
      let nextToken
      for (let page = 0; page < 1000; page++) {
        const query = { pagination: 'keyset', orderBy: 'id', sort: 'asc', perPage: 100, nextToken }
        if (tags.length) query.tags = tags.join(',')
        const data = await request('GET', `${root()}/apps:search`, { query })
        const rows = data.data ?? data.items ?? data.apps ?? []
        if (Array.isArray(rows)) apps.push(...rows)
        nextToken = data.nextToken
        if (!nextToken) break
      }
      return apps
    },
    async listEnvironments(appName) {
      const envs = []
      let nextToken
      for (let page = 0; page < 100; page++) {
        const data = await request('GET', `${app(appName)}/envs`, { query: { pagination: 'keyset', perPage: 100, orderBy: 'id', sort: 'asc', nextToken } })
        const rows = data.data ?? data.items ?? data.envs ?? []
        if (Array.isArray(rows)) envs.push(...rows)
        nextToken = data.nextToken
        if (!nextToken) break
      }
      return envs
    },
    listWorkflows: appName => request('GET', `${app(appName)}/releaseWorkflows`),
    executeStage: (appName, workflowSn, stageSn, params) => request('POST', `${app(appName)}/releaseWorkflows/${enc(workflowSn)}/releaseStages/${enc(stageSn)}:execute`, { body: { params } }),
    getPipelineRun: run => request('GET', `${app(run.appName)}/releaseWorkflows/${enc(run.workflowSn)}/releaseStages/${enc(run.stageSn)}/executions/${enc(run.pipelineRunId)}:getPipelineRun`),
    getJobLog: (run, jobId) => request('GET', `${app(run.appName)}/releaseWorkflows/${enc(run.workflowSn)}/releaseStages/${enc(run.stageSn)}/executions/${enc(run.pipelineRunId)}:pipelineJobLog`, { query: { jobId } }),
    getLatestOrchestration: (appName, envName) => request('GET', `${app(appName)}/envs/${enc(envName)}/orchestration:latestAvailable`),
    createChangeOrder: (appName, payload) => request('POST', `${app(appName)}/changeOrders`, { body: payload }),
    getChangeOrder: (appName, sn) => request('GET', `${app(appName)}/changeOrders/${enc(sn)}`),
    cancelExecution: run => request('POST', `${app(run.appName)}/releaseWorkflows/${enc(run.workflowSn)}/releaseStages/${enc(run.stageSn)}/executions/${enc(run.pipelineRunId)}:cancel`),
  }
}
