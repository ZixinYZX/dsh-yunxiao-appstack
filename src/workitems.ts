import { API_BASE, YunxiaoError, describeError, firstText, isAbortError, isRecord, jsonList, jsonRecord } from './core.js'
import type { JsonRecord } from './core.js'
import type { CanonicalStatusKey, CatchUpSettings, StatusCache, StatusCacheProject, WorkitemJobSettings, WorkitemRun, WorkitemState } from './types.js'

export const DEFAULT_STATUS_IDS: Record<string, string> = { TODO: '100005', IN_PROGRESS: '100010', DONE: '100014' }
export const WORK_TYPE = '后端'
export const HOLIDAY_API_URLS = [
  'https://www.timor.cn/api/holiday/info/{}',
  'https://timor.tech/api/holiday/info/{}',
]

const enc = (value: unknown) => encodeURIComponent(String(value))
const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const pad2 = (value: number) => String(value).padStart(2, '0')

export function shanghaiParts(now = new Date()): { dateStr: string; timeStr: string; minutes: number } {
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

const STATUS_ALIASES: Record<CanonicalStatusKey, string[]> = {
  TODO: ['TODO', '待处理'],
  IN_PROGRESS: ['IN_PROGRESS', '处理中', '进行中'],
  DONE: ['DONE', '已完成'],
}

export function canonicalStatusKey(status: unknown): CanonicalStatusKey | null {
  if (!isRecord(status)) return null
  const candidates = [status.nameEn, status.name, status.displayName]
    .filter((value): value is string => typeof value === 'string')
    .map(value => value.trim().toUpperCase())
  for (const [key, aliases] of Object.entries(STATUS_ALIASES) as Array<[CanonicalStatusKey, string[]]>) {
    if (aliases.some(alias => candidates.includes(alias.toUpperCase()))) return key
  }
  return null
}

export function resolveStatusMapFromWorkflow(workflow: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  for (const status of jsonList(jsonRecord(workflow).statuses)) {
    const key = canonicalStatusKey(status)
    const id = isRecord(status) ? status.id : undefined
    if (key && out[key] === undefined && id != null) out[key] = String(id)
  }
  return out
}

function customFieldValue(item: unknown, fieldName: string): string {
  const fields = jsonList(jsonRecord(item).customFieldValues)
  const field = fields.find(entry => isRecord(entry) && entry.fieldName === fieldName)
  const values = isRecord(field) ? jsonList(field.values) : []
  const value = jsonRecord(values[0]).displayValue
  return value == null ? '' : String(value)
}

export function planStartDate(item: unknown): string {
  const raw = customFieldValue(item, '计划开始时间').trim()
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : ''
}

export function planStartRaw(item: unknown): string {
  return customFieldValue(item, '计划开始时间').trim()
}

export function expectedHours(item: unknown): number | null {
  const raw = customFieldValue(item, '预计工时').trim()
  if (!raw) return null
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : null
}

export function hasEffortToday(records: unknown, dateStr: string, hours: number | null): boolean {
  for (const raw of Array.isArray(records) ? records : []) {
    const record = jsonRecord(raw)
    if (String(record.gmtCreate ?? '').startsWith(dateStr) && Number(record.actualTime) === hours) return true
  }
  return false
}

export interface EffortPayload {
  actualTime: number
  gmtStart: string
  gmtEnd: string
  workType: string
}

export function buildEffortPayload(item: unknown, now = new Date()): EffortPayload {
  const hours = expectedHours(item)
  if (hours == null) throw new YunxiaoError('「预计工时」为空或无效，未登记工时')
  const { dateStr, timeStr } = shanghaiParts(now)
  return { actualTime: hours, gmtStart: `${dateStr} 09:00:00`, gmtEnd: `${dateStr} ${timeStr}`, workType: WORK_TYPE }
}

export interface HolidayInfo {
  isHoliday: boolean
  name: string
  checked: boolean
}

export async function getHolidayInfo(dateStr: string, { fetchImpl = globalThis.fetch, timeoutMs = 10000 }: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<HolidayInfo> {
  for (const template of HOLIDAY_API_URLS) {
    const url = template.replace('{}', encodeURIComponent(String(dateStr)))
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    try {
      const response = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: controller.signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const result: unknown = JSON.parse(await response.text())
      const record = jsonRecord(result)
      if (record.code !== 0) throw new Error('接口返回异常')
      const type = jsonRecord(record.type)
      const holiday = jsonRecord(record.holiday)
      return { isHoliday: Boolean(holiday.holiday) || type.type === 2, name: String(holiday.name || type.name || ''), checked: true }
    } catch { /* try next url */ } finally { clearTimeout(timer) }
  }
  return { isHoliday: false, name: '', checked: false }
}

function asList(data: unknown, keys: string[]): unknown[] | null {
  if (Array.isArray(data)) return data
  if (isRecord(data)) for (const key of keys) if (Array.isArray(data[key])) return data[key]
  return null
}

export interface JobDef {
  label: string
  from: CanonicalStatusKey
  to: CanonicalStatusKey
  defaultTime: string
}

export const JOB_DEFS: Record<string, JobDef> = {
  start: { label: '待处理 → 处理中', from: 'TODO', to: 'IN_PROGRESS', defaultTime: '09:00' },
  finish: { label: '处理中 → 已完成 + 登记工时', from: 'IN_PROGRESS', to: 'DONE', defaultTime: '18:00' },
}
export const JOB_KEYS = ['start', 'finish']
export const CATCH_UP_MODES = ['off', 'sameDay', 'window']
export const GRACE_MINUTES = 2

export function parseHhmm(value: unknown): number {
  const raw = String(value ?? '').trim()
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) throw new YunxiaoError('时间格式应为 HH:mm')
  const [hours, minutes] = raw.split(':').map(Number)
  return hours * 60 + minutes
}

export function formatHhmm(minutes: number): string {
  const value = ((Math.trunc(Number(minutes)) % 1440) + 1440) % 1440
  return `${pad2(Math.floor(value / 60))}:${pad2(value % 60)}`
}

export function nextRunAt(time: string, now = new Date()): Date {
  const { dateStr } = shanghaiParts(now)
  const target = Date.parse(`${dateStr}T${formatHhmm(parseHhmm(time))}:00+08:00`)
  return new Date(target > now.getTime() ? target : target + 24 * 3600 * 1000)
}

export function hasSchedulePassedToday(time: string, now = new Date()): boolean {
  return shanghaiParts(now).minutes >= parseHhmm(time)
}

export interface ShouldRunScheduledInput {
  time: string
  lastRunDate?: string
  now?: Date
  catchUp?: Partial<CatchUpSettings>
}

export type ScheduledDecision = 'on-time' | 'catch-up' | 'missed' | null

export function shouldRunScheduled({ time, lastRunDate = '', now = new Date(), catchUp = { mode: 'sameDay', windowHours: 2 } }: ShouldRunScheduledInput): ScheduledDecision {
  const parts = shanghaiParts(now)
  if (lastRunDate === parts.dateStr) return null
  const target = parseHhmm(time)
  if (parts.minutes < target) return null
  const delta = parts.minutes - target
  if (delta <= GRACE_MINUTES) return 'on-time'
  if (catchUp?.mode === 'sameDay') return 'catch-up'
  if (catchUp?.mode === 'window' && delta <= Number(catchUp.windowHours) * 60) return 'catch-up'
  return 'missed'
}

export function defaultWorkitemsState(overrides: unknown = {}): WorkitemState {
  const base: WorkitemState = {
    organizationId: '',
    userId: '',
    jobs: {
      start: { enabled: false, time: JOB_DEFS.start.defaultTime, lastRunDate: '', lastStatus: 'idle' },
      finish: { enabled: false, time: JOB_DEFS.finish.defaultTime, lastRunDate: '', lastStatus: 'idle' },
    },
    catchUp: { mode: 'sameDay', windowHours: 2 },
    statusOverrides: { TODO: '', IN_PROGRESS: '', DONE: '' },
    statusCache: { organizationId: '', fetchedAt: 0, projects: {} },
    runs: [],
  }
  const input: JsonRecord = isRecord(overrides) ? overrides : {}
  const jobsInput = isRecord(input.jobs) ? input.jobs : {}
  return {
    ...base,
    ...input,
    jobs: {
      start: { ...base.jobs.start, ...jsonRecord(jobsInput.start) },
      finish: { ...base.jobs.finish, ...jsonRecord(jobsInput.finish) },
    },
    catchUp: { ...base.catchUp, ...jsonRecord(input.catchUp) },
    statusOverrides: { ...base.statusOverrides, ...jsonRecord(input.statusOverrides) } as Record<string, string>,
    statusCache: isRecord(input.statusCache) ? input.statusCache as unknown as StatusCache : base.statusCache,
    runs: Array.isArray(input.runs) ? input.runs as WorkitemRun[] : base.runs,
  }
}

export function normalizeWorkitemsState(raw: unknown): WorkitemState {
  const input: JsonRecord = isRecord(raw) ? raw : {}
  const base = defaultWorkitemsState()
  const jobs: Record<string, WorkitemJobSettings> = {}
  const jobsInput = isRecord(input.jobs) ? input.jobs : {}
  for (const key of JOB_KEYS) {
    const item = isRecord(jobsInput[key]) ? jobsInput[key] : {}
    let time = base.jobs[key].time
    if (typeof item.time === 'string') {
      try { time = formatHhmm(parseHhmm(item.time)) } catch { time = base.jobs[key].time }
    }
    const lastStatus = typeof item.lastStatus === 'string' && item.lastStatus ? item.lastStatus : 'idle'
    jobs[key] = {
      enabled: item.enabled === true,
      time,
      // lastStatus idle 表示从未执行过；此时残留的 lastRunDate（旧版本开启开关时写入）不应阻止今天的补跑。
      lastRunDate: lastStatus === 'idle' ? '' : (typeof item.lastRunDate === 'string' ? item.lastRunDate.trim() : ''),
      lastStatus,
    }
  }
  const catchUpInput = isRecord(input.catchUp) ? input.catchUp : {}
  const mode = typeof catchUpInput.mode === 'string' && CATCH_UP_MODES.includes(catchUpInput.mode) ? catchUpInput.mode : base.catchUp.mode
  const hours = Number(catchUpInput.windowHours)
  const windowHours = Number.isFinite(hours) && hours >= 0.5 && hours <= 24 ? hours : base.catchUp.windowHours
  const overridesInput = isRecord(input.statusOverrides) ? input.statusOverrides : {}
  const statusOverrides: Record<string, string> = {}
  for (const key of Object.keys(base.statusOverrides)) {
    const value = overridesInput[key]
    statusOverrides[key] = typeof value === 'string' ? value.trim() : ''
  }
  const cacheInput = isRecord(input.statusCache) ? input.statusCache : {}
  const statusCache: StatusCache = {
    organizationId: typeof cacheInput.organizationId === 'string' ? cacheInput.organizationId : '',
    fetchedAt: Number.isFinite(Number(cacheInput.fetchedAt)) ? Number(cacheInput.fetchedAt) : 0,
    projects: isRecord(cacheInput.projects) ? cacheInput.projects as Record<string, StatusCacheProject> : {},
  }
  const runs = jsonList(input.runs).filter((item): item is WorkitemRun => isRecord(item) && typeof item.id === 'string')
  return {
    organizationId: typeof input.organizationId === 'string' ? input.organizationId.trim() : '',
    userId: typeof input.userId === 'string' ? input.userId.trim() : '',
    jobs,
    catchUp: { mode, windowHours },
    statusOverrides,
    statusCache,
    runs,
  }
}

export function statusIdsForKey(projectCache: unknown, key: string, statusOverrides: Record<string, string> = {}): string[] {
  const overrideValue = statusOverrides?.[key]
  const override = typeof overrideValue === 'string' ? overrideValue.trim() : ''
  if (override) return [override]
  const types = isRecord(projectCache) && isRecord(projectCache.types) ? projectCache.types : {}
  const ids: string[] = []
  for (const type of Object.values(types)) {
    const id = isRecord(type) && isRecord(type.resolved) ? type.resolved[key] : undefined
    if (id && !ids.includes(String(id))) ids.push(String(id))
  }
  if (ids.length) return ids
  return DEFAULT_STATUS_IDS[key] ? [DEFAULT_STATUS_IDS[key]] : []
}

export function targetStatusIdFor(projectCache: unknown, typeId: unknown, key: string, statusOverrides: Record<string, string> = {}): string {
  const overrideValue = statusOverrides?.[key]
  const override = typeof overrideValue === 'string' ? overrideValue.trim() : ''
  if (override) return override
  const types = isRecord(projectCache) && isRecord(projectCache.types) ? projectCache.types : {}
  const type = typeof typeId === 'string' && isRecord(types[typeId]) ? types[typeId] : {}
  const resolved = isRecord(type.resolved) ? type.resolved[key] : undefined
  return resolved ? String(resolved) : (DEFAULT_STATUS_IDS[key] ?? '')
}

export interface CreateProjexApiOptions {
  organizationId?: string | (() => string)
  token?: string | (() => string | Promise<string>)
  fetchImpl?: typeof fetch
  timeoutMs?: number
  baseUrl?: string
}

export interface ProjexApi {
  listProjects(): Promise<Array<{ id: string; name: string }>>
  searchAllWorkitems(spaceId: string, options?: { userId?: string; statusIds?: string[] }): Promise<JsonRecord[]>
  getWorkitem(id: string): Promise<JsonRecord>
  updateStatus(id: string, statusId: string): Promise<unknown>
  listEffortRecords(id: string): Promise<unknown[]>
  createEffortRecord(id: string, payload: EffortPayload): Promise<unknown>
  listWorkitemTypes(projectId: string): Promise<unknown[]>
  getWorkitemWorkflow(projectId: string, typeId: string): Promise<JsonRecord>
}

interface SearchCondition {
  fieldIdentifier: string
  operator: string
  value: string[]
  toValue: null
  className: string
  format: string
}

export function createProjexApi({ organizationId = () => '', token, fetchImpl = globalThis.fetch, timeoutMs = 60000, baseUrl = API_BASE }: CreateProjexApiOptions = {}): ProjexApi {
  if (typeof fetchImpl !== 'function') throw new YunxiaoError('当前运行环境不支持 fetch')
  const org = (): string => {
    const value = str(typeof organizationId === 'function' ? organizationId() : organizationId)
    if (!value) throw new YunxiaoError('尚未配置工作项组织 ID')
    return value
  }
  async function request(method: string, path: string, { query, body }: { query?: Record<string, unknown>; body?: unknown } = {}): Promise<unknown> {
    const url = new URL(baseUrl + path)
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
    }
    const secret = str(typeof token === 'function' ? await token() : token)
    if (!secret) throw new YunxiaoError('尚未配置工作项访问令牌，请先在任务流转设置中配置')
    const headers: Record<string, string> = { Accept: 'application/json', 'x-yunxiao-token': secret }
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
      message = message.replaceAll(secret, '***')
      if (response.status === 401) throw new YunxiaoError(`云效认证失败（401），请检查工作项访问令牌：${message}`, 401)
      if (response.status === 403) throw new YunxiaoError(`云效权限不足（403）：${message}`, 403)
      if (response.status === 404) throw new YunxiaoError(`云效资源未找到（404）：${message}`, 404)
      throw new YunxiaoError(`云效接口错误（${response.status}）：${message}`, response.status)
    }
    if (isRecord(data) && (data.success === false || (data.code && !['200', '0', 'OK', 'SUCCESS'].includes(String(data.code)) && !data.data && !Array.isArray(data)))) {
      const message = firstText(payload.errorMessage, payload.message, payload.errorMsg) || String(data.code ?? '')
      throw new YunxiaoError(`云效接口返回失败：${message}`)
    }
    return data ?? {}
  }
  const root = () => `/oapi/v1/projex/organizations/${enc(org())}`
  const MAX_PAGES = 50
  const PER_PAGE = 200
  return {
    async listProjects() {
      const projects: Array<{ id: string; name: string }> = []
      for (let page = 1; page <= MAX_PAGES; page++) {
        const batch = await request('POST', `${root()}/projects:search`, { body: { orderBy: 'gmtCreate', page, perPage: PER_PAGE, sort: 'desc' } })
        if (!Array.isArray(batch)) throw new YunxiaoError('获取项目列表返回异常')
        for (const item of batch) {
          if (!isRecord(item) || !item.id) continue
          projects.push({ id: String(item.id), name: String(item.name ?? '') })
        }
        if (batch.length < PER_PAGE) break
      }
      return projects
    },
    async searchAllWorkitems(spaceId: string, { userId, statusIds = [] }: { userId?: string; statusIds?: string[] } = {}) {
      const conditions: { conditionGroups: SearchCondition[][] } = {
        conditionGroups: [[
          { fieldIdentifier: 'assignedTo', operator: 'CONTAINS', value: [String(userId)], toValue: null, className: 'user', format: 'list' },
        ]],
      }
      if (Array.isArray(statusIds) && statusIds.length) {
        conditions.conditionGroups[0].push({ fieldIdentifier: 'status', operator: 'CONTAINS', value: statusIds.map(String), toValue: null, className: 'status', format: 'list' })
      }
      const rows: JsonRecord[] = []
      for (let page = 1; page <= MAX_PAGES; page++) {
        const batch = await request('POST', `${root()}/workitems:search`, {
          body: { category: 'Workitem', orderBy: 'gmtCreate', page, perPage: PER_PAGE, sort: 'desc', spaceId, conditions: JSON.stringify(conditions) },
        })
        if (!Array.isArray(batch)) throw new YunxiaoError('搜索工作项返回异常')
        for (const row of batch) rows.push(jsonRecord(row))
        if (batch.length < PER_PAGE) break
      }
      return rows
    },
    getWorkitem: async (id: string) => jsonRecord(await request('GET', `${root()}/workitems/${enc(id)}`)),
    updateStatus: (id: string, statusId: string) => request('PUT', `${root()}/workitems/${enc(id)}`, { body: { status: statusId } }),
    async listEffortRecords(id: string) {
      const data = await request('GET', `${root()}/workitems/${enc(id)}/effortRecords`)
      return Array.isArray(data) ? data : []
    },
    createEffortRecord: (id: string, payload: EffortPayload) => request('POST', `${root()}/workitems/${enc(id)}/effortRecords`, { body: payload }),
    async listWorkitemTypes(projectId: string) {
      const data = await request('GET', `${root()}/projects/${enc(projectId)}/workitemTypes`, { query: { category: 'Task' } })
      const list = asList(data, ['data', 'items', 'workitemTypes'])
      if (!list) throw new YunxiaoError('获取工作项类型返回异常')
      return list
    },
    async getWorkitemWorkflow(projectId: string, typeId: string) {
      const data = await request('GET', `${root()}/projects/${enc(projectId)}/workitemTypes/${enc(typeId)}/workflows`)
      if (isRecord(data) && isRecord(data.workflow)) return data.workflow
      return isRecord(data) ? data : {}
    },
  }
}