import { API_BASE, YunxiaoError, describeError } from './core.js'

export const DEFAULT_STATUS_IDS = { TODO: '100005', IN_PROGRESS: '100010', DONE: '100014' }
export const WORK_TYPE = '后端'
export const HOLIDAY_API_URLS = [
  'https://www.timor.cn/api/holiday/info/{}',
  'https://timor.tech/api/holiday/info/{}',
]

const enc = value => encodeURIComponent(String(value))
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const str = value => (typeof value === 'string' ? value.trim() : '')
const pad2 = value => String(value).padStart(2, '0')

export function shanghaiParts(now = new Date()) {
  const shifted = new Date(now.getTime() + 8 * 3600 * 1000)
  const year = shifted.getUTCFullYear()
  const month = shifted.getUTCMonth() + 1
  const day = shifted.getUTCDate()
  const hours = shifted.getUTCHours()
  const minutes = shifted.getUTCMinutes()
  const seconds = shifted.getUTCSeconds()
  return {
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    timeStr: `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`,
    minutes: hours * 60 + minutes,
  }
}

const STATUS_ALIASES = {
  TODO: ['TODO', '待处理'],
  IN_PROGRESS: ['IN_PROGRESS', '处理中', '进行中'],
  DONE: ['DONE', '已完成'],
}

export function canonicalStatusKey(status) {
  if (!status || typeof status !== 'object') return null
  const candidates = [status.nameEn, status.name, status.displayName]
    .filter(value => typeof value === 'string')
    .map(value => value.trim().toUpperCase())
  for (const [key, aliases] of Object.entries(STATUS_ALIASES)) {
    if (aliases.some(alias => candidates.includes(alias.toUpperCase()))) return key
  }
  return null
}

export function resolveStatusMapFromWorkflow(workflow) {
  const out = {}
  for (const status of Array.isArray(workflow?.statuses) ? workflow.statuses : []) {
    const key = canonicalStatusKey(status)
    if (key && out[key] === undefined && status?.id != null) out[key] = String(status.id)
  }
  return out
}

function customFieldValue(item, fieldName) {
  const field = (Array.isArray(item?.customFieldValues) ? item.customFieldValues : []).find(entry => entry?.fieldName === fieldName)
  const value = field?.values?.[0]?.displayValue
  return value == null ? '' : String(value)
}

export function planStartDate(item) {
  const raw = customFieldValue(item, '计划开始时间').trim()
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : ''
}

export function planStartRaw(item) {
  return customFieldValue(item, '计划开始时间').trim()
}

export function expectedHours(item) {
  const raw = customFieldValue(item, '预计工时').trim()
  if (!raw) return null
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : null
}

export function hasEffortToday(records, dateStr, hours) {
  for (const record of Array.isArray(records) ? records : []) {
    if (String(record?.gmtCreate ?? '').startsWith(dateStr) && Number(record?.actualTime) === hours) return true
  }
  return false
}

export function buildEffortPayload(item, now = new Date()) {
  const hours = expectedHours(item)
  if (hours == null) throw new YunxiaoError('「预计工时」为空或无效，未登记工时')
  const { dateStr, timeStr } = shanghaiParts(now)
  return { actualTime: hours, gmtStart: `${dateStr} 09:00:00`, gmtEnd: `${dateStr} ${timeStr}`, workType: WORK_TYPE }
}

export async function getHolidayInfo(dateStr, { fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
  for (const template of HOLIDAY_API_URLS) {
    const url = template.replace('{}', encodeURIComponent(String(dateStr)))
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    try {
      const response = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: controller.signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const result = JSON.parse(await response.text())
      if (result?.code !== 0) throw new Error('接口返回异常')
      const type = result.type ?? {}
      const holiday = result.holiday ?? {}
      return { isHoliday: Boolean(holiday.holiday) || type.type === 2, name: String(holiday.name || type.name || ''), checked: true }
    } catch { /* try next url */ } finally { clearTimeout(timer) }
  }
  return { isHoliday: false, name: '', checked: false }
}

function asList(data, keys) {
  if (Array.isArray(data)) return data
  if (isObject(data)) for (const key of keys) if (Array.isArray(data[key])) return data[key]
  return null
}

export function createProjexApi({ organizationId = () => '', token, fetchImpl = globalThis.fetch, timeoutMs = 60000, baseUrl = API_BASE } = {}) {
  if (typeof fetchImpl !== 'function') throw new YunxiaoError('当前运行环境不支持 fetch')
  const org = () => {
    const value = str(typeof organizationId === 'function' ? organizationId() : organizationId)
    if (!value) throw new YunxiaoError('尚未配置工作项组织 ID')
    return value
  }
  async function request(method, path, { query, body } = {}) {
    const url = new URL(baseUrl + path)
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
    }
    const secret = str(typeof token === 'function' ? await token() : token)
    if (!secret) throw new YunxiaoError('尚未配置工作项访问令牌，请先在任务流转设置中配置')
    const headers = { Accept: 'application/json', 'x-yunxiao-token': secret }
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
      message = String(message).replaceAll(secret, '***')
      if (response.status === 401) throw new YunxiaoError(`云效认证失败（401），请检查工作项访问令牌：${message}`, 401)
      if (response.status === 403) throw new YunxiaoError(`云效权限不足（403）：${message}`, 403)
      if (response.status === 404) throw new YunxiaoError(`云效资源未找到（404）：${message}`, 404)
      throw new YunxiaoError(`云效接口错误（${response.status}）：${message}`, response.status)
    }
    if (isObject(data) && (data.success === false || (data.code && !['200', '0', 'OK', 'SUCCESS'].includes(String(data.code)) && !data.data && !Array.isArray(data)))) {
      throw new YunxiaoError(`云效接口返回失败：${data.errorMessage || data.message || data.errorMsg || data.code}`)
    }
    return data ?? {}
  }
  const root = () => `/oapi/v1/projex/organizations/${enc(org())}`
  const MAX_PAGES = 50
  const PER_PAGE = 200
  return {
    async listProjects() {
      const projects = []
      for (let page = 1; page <= MAX_PAGES; page++) {
        const batch = await request('POST', `${root()}/projects:search`, { body: { orderBy: 'gmtCreate', page, perPage: PER_PAGE, sort: 'desc' } })
        if (!Array.isArray(batch)) throw new YunxiaoError('获取项目列表返回异常')
        for (const item of batch) if (item?.id) projects.push({ id: String(item.id), name: String(item.name ?? '') })
        if (batch.length < PER_PAGE) break
      }
      return projects
    },
    async searchAllWorkitems(spaceId, { userId, statusIds = [] } = {}) {
      const conditions = {
        conditionGroups: [[
          { fieldIdentifier: 'assignedTo', operator: 'CONTAINS', value: [String(userId)], toValue: null, className: 'user', format: 'list' },
        ]],
      }
      if (Array.isArray(statusIds) && statusIds.length) {
        conditions.conditionGroups[0].push({ fieldIdentifier: 'status', operator: 'CONTAINS', value: statusIds.map(String), toValue: null, className: 'status', format: 'list' })
      }
      const rows = []
      for (let page = 1; page <= MAX_PAGES; page++) {
        const batch = await request('POST', `${root()}/workitems:search`, {
          body: { category: 'Workitem', orderBy: 'gmtCreate', page, perPage: PER_PAGE, sort: 'desc', spaceId, conditions: JSON.stringify(conditions) },
        })
        if (!Array.isArray(batch)) throw new YunxiaoError('搜索工作项返回异常')
        rows.push(...batch)
        if (batch.length < PER_PAGE) break
      }
      return rows
    },
    getWorkitem: id => request('GET', `${root()}/workitems/${enc(id)}`),
    updateStatus: (id, statusId) => request('PUT', `${root()}/workitems/${enc(id)}`, { body: { status: statusId } }),
    async listEffortRecords(id) {
      const data = await request('GET', `${root()}/workitems/${enc(id)}/effortRecords`)
      return Array.isArray(data) ? data : []
    },
    createEffortRecord: (id, payload) => request('POST', `${root()}/workitems/${enc(id)}/effortRecords`, { body: payload }),
    async listWorkitemTypes(projectId) {
      const data = await request('GET', `${root()}/projects/${enc(projectId)}/workitemTypes`, { query: { category: 'Task' } })
      const list = asList(data, ['data', 'items', 'workitemTypes'])
      if (!list) throw new YunxiaoError('获取工作项类型返回异常')
      return list
    },
    async getWorkitemWorkflow(projectId, typeId) {
      const data = await request('GET', `${root()}/projects/${enc(projectId)}/workitemTypes/${enc(typeId)}/workflows`)
      return isObject(data?.workflow) ? data.workflow : (data ?? {})
    },
  }
}