import { YunxiaoError, describeError, firstText, jsonList, jsonRecord, defaultSetInterval, defaultClearInterval } from './core.js'
import type { JsonRecord } from './core.js'
import type { ProjexApi } from './workitems.js'
import {
  JOB_DEFS, JOB_KEYS, canonicalStatusKey, planStartDate, planStartRaw, expectedHours, hasEffortToday, buildEffortPayload, getHolidayInfo,
  resolveStatusMapFromWorkflow, statusIdsForKey, targetStatusIdFor, shanghaiParts,
  parseHhmm, nextRunAt as nextScheduledAt, shouldRunScheduled,
} from './workitems.js'
import type { JobDef } from './workitems.js'
import type {
  ResolvedStatusType, StatusCache, TimerLike, TodayCounts, TodayResult, TodayWorkitem, WorkitemFlow, WorkitemRun, WorkitemRunItem, WorkitemState,
} from './types.js'

export const MAX_WORKITEM_RUNS = 30

async function mapLimit<T, R>(list: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(list.length)
  let next = 0
  async function worker() {
    while (next < list.length) {
      const index = next++
      results[index] = await fn(list[index], index)
    }
  }
  const workers = Array.from({ length: Math.min(Math.max(1, limit), list.length) }, () => worker())
  await Promise.all(workers)
  return results
}

function describeFlow(statusKey: string | null, statusName: string, finishEntry: WorkitemRunItem | null | undefined, startEntry: WorkitemRunItem | null | undefined): WorkitemFlow {
  if (finishEntry) {
    if (finishEntry.result === 'ok') {
      return finishEntry.effortSkipped
        ? { label: '已完成 · 今日已有工时记录', tone: 'green', abnormal: false }
        : { label: `已完成 · 登记 ${finishEntry.actualTime}h`, tone: 'green', abnormal: false }
    }
    if (finishEntry.result === 'verifyFailed') return { label: '完成状态校验不通过', tone: 'red', abnormal: true }
    return { label: `完成失败：${finishEntry.error || '未知错误'}`, tone: 'red', abnormal: true }
  }
  if (startEntry) {
    if (startEntry.result === 'ok') return { label: '已转处理中', tone: 'blue', abnormal: false }
    if (startEntry.result === 'verifyFailed') return { label: '开启状态校验不通过', tone: 'red', abnormal: true }
    return { label: `开启失败：${startEntry.error || '未知错误'}`, tone: 'red', abnormal: true }
  }
  if (statusKey === 'TODO') return { label: '待流转', tone: 'amber', abnormal: false }
  if (statusKey === 'IN_PROGRESS') return { label: '处理中', tone: 'blue', abnormal: false }
  if (statusKey === 'DONE') return { label: '已完成', tone: 'green', abnormal: false }
  return { label: statusName || '其他状态', tone: '', abnormal: false }
}

export interface WorkitemStateOwner {
  workitems: WorkitemState
}

export interface WorkitemManagerOptions {
  api: ProjexApi
  state: WorkitemStateOwner
  save: (state: WorkitemStateOwner) => void
  now?: () => Date
  onChange?: () => void
  fetchImpl?: typeof fetch
  tickMs?: number
  setIntervalImpl?: (fn: () => void, ms: number) => TimerLike
  clearIntervalImpl?: (handle: TimerLike) => void
}

export class WorkitemManager {
  api: ProjexApi
  state: WorkitemStateOwner
  save: (state: WorkitemStateOwner) => void
  now: () => Date
  onChange: () => void
  fetchImpl: typeof fetch
  tickMs: number
  setIntervalImpl: (fn: () => void, ms: number) => TimerLike
  clearIntervalImpl: (handle: TimerLike) => void
  current: boolean
  timer: TimerLike | null
  kicking: Promise<void> | null
  todayCache: { key: string; at: number; value: TodayResult } | null

  constructor({ api, state, save, now = () => new Date(), onChange = () => {}, fetchImpl = globalThis.fetch, tickMs = 30000, setIntervalImpl = defaultSetInterval, clearIntervalImpl = defaultClearInterval }: WorkitemManagerOptions) {
    this.api = api
    this.state = state
    this.save = save
    this.now = now
    this.onChange = onChange
    this.fetchImpl = fetchImpl
    this.tickMs = tickMs
    this.setIntervalImpl = setIntervalImpl
    this.clearIntervalImpl = clearIntervalImpl
    this.current = false
    this.timer = null
    this.kicking = null
    this.todayCache = null
  }

  recoverInterrupted(): boolean {
    const st = this.state.workitems
    if (!st) return false
    let changed = false
    const finishedAt = this.now().toISOString()
    for (const run of st.runs ?? []) {
      if (run.status === 'running') {
        run.status = 'interrupted'
        run.finishedAt = finishedAt
        run.error = '进程重启，上次执行中断'
        changed = true
      }
    }
    for (const key of Object.keys(JOB_DEFS)) {
      if (st.jobs?.[key]?.lastStatus === 'running') {
        st.jobs[key].lastStatus = 'interrupted'
        changed = true
      }
    }
    if (changed) this.save(this.state)
    return changed
  }

  async resolveStatuses({ force = false }: { force?: boolean } = {}): Promise<{ projects: Array<{ id: string; name: string }>; cache: StatusCache }> {
    const st = this.state.workitems
    const nowMs = this.now().getTime()
    let cache = st.statusCache
    if (!cache || typeof cache !== 'object') cache = st.statusCache = { organizationId: '', fetchedAt: 0, projects: {} }
    if (cache.organizationId !== st.organizationId) {
      cache = st.statusCache = { organizationId: st.organizationId, fetchedAt: 0, projects: {} }
    }
    if (!cache.projects || typeof cache.projects !== 'object') cache.projects = {}
    const projects = await this.api.listProjects()
    let changed = false
    for (const project of projects) {
      const entry = cache.projects[project.id]
      const fresh = entry && entry.fetchedAt && nowMs - entry.fetchedAt < 24 * 3600 * 1000
      if (!force && fresh) continue
      try {
        const types = await this.api.listWorkitemTypes(project.id)
        const typeMap: Record<string, ResolvedStatusType> = {}
        for (const type of types) {
          const typeRecord = jsonRecord(type)
          const typeId = String(typeRecord.id ?? typeRecord.identifier ?? '')
          if (!typeId) continue
          const workflow = await this.api.getWorkitemWorkflow(project.id, typeId)
          const statuses = jsonList(workflow.statuses)
          typeMap[typeId] = {
            typeId,
            typeName: String(typeRecord.name ?? typeRecord.displayName ?? ''),
            workflowName: String(workflow.name ?? ''),
            statuses: statuses.map((status) => {
              const statusRecord = jsonRecord(status)
              return {
                id: String(statusRecord.id ?? ''),
                name: typeof statusRecord.name === 'string' ? statusRecord.name : '',
                nameEn: typeof statusRecord.nameEn === 'string' ? statusRecord.nameEn : '',
                displayName: typeof statusRecord.displayName === 'string' ? statusRecord.displayName : '',
                key: canonicalStatusKey(status),
              }
            }),
            resolved: resolveStatusMapFromWorkflow(workflow),
          }
        }
        cache.projects[project.id] = { name: project.name ?? '', fetchedAt: nowMs, types: typeMap, error: '' }
      } catch (error) {
        cache.projects[project.id] = { name: project.name ?? '', fetchedAt: nowMs, types: {}, error: describeError(error) }
      }
      changed = true
    }
    cache.fetchedAt = nowMs
    if (changed) this.save(this.state)
    return { projects, cache }
  }

  async runJob(jobKey: string, { trigger = 'manual' }: { trigger?: string } = {}): Promise<WorkitemRun> {
    const def = JOB_DEFS[jobKey]
    if (!def) throw new YunxiaoError('未知的任务流转类型')
    if (this.current) throw new YunxiaoError('已有任务流转正在执行，请稍后再试')
    this.current = true
    const st = this.state.workitems
    const job = st.jobs[jobKey]
    const now = this.now()
    const dateStr = shanghaiParts(now).dateStr
    const scheduled = trigger === 'schedule' || trigger === 'catch-up'
    const record: WorkitemRun = {
      id: `${jobKey}_${dateStr}_${now.getTime()}`,
      job: jobKey, date: dateStr, trigger, scheduledTime: job.time,
      startedAt: now.toISOString(), finishedAt: '', status: 'running', note: '', error: '',
      counts: { total: 0, ok: 0, failed: 0, verifyFailed: 0 },
      failedProjects: [], items: [],
    }
    st.runs.unshift(record)
    if (st.runs.length > MAX_WORKITEM_RUNS) st.runs.length = MAX_WORKITEM_RUNS
    if (scheduled) {
      job.lastRunDate = dateStr
      job.lastStatus = 'running'
    }
    this.save(this.state)
    try {
      if (!st.organizationId || !st.userId) throw new YunxiaoError('工作项自动化尚未配置完整（组织 ID 或用户 ID）')
      if (scheduled) {
        const holiday = await getHolidayInfo(dateStr, { fetchImpl: this.fetchImpl })
        if (holiday.isHoliday) {
          record.status = 'skipped'
          record.note = `今天是节假日（${holiday.name || '未知节日'}），不处理任务`
          return record
        }
      }
      await this.executeJob(record, jobKey, def, dateStr)
    } catch (error) {
      record.status = 'failed'
      record.error = describeError(error)
    } finally {
      record.finishedAt = this.now().toISOString()
      if (record.status === 'running') {
        record.status = record.counts.failed === 0 && record.counts.verifyFailed === 0
          ? 'ok'
          : (record.counts.ok > 0 ? 'partial' : 'failed')
      }
      if (scheduled) job.lastStatus = record.status
      this.current = false
      this.todayCache = null
      this.save(this.state)
      try { this.onChange() } catch { /* listeners never break runs */ }
    }
    return record
  }

  async executeJob(record: WorkitemRun, jobKey: string, def: JobDef, dateStr: string): Promise<void> {
    const st = this.state.workitems
    const { projects, cache } = await this.resolveStatuses({ force: false })
    for (const project of projects) {
      const projectCache = cache.projects[project.id]
      const statusIds = statusIdsForKey(projectCache, def.from, st.statusOverrides)
      let items: JsonRecord[] = []
      try {
        items = await this.api.searchAllWorkitems(project.id, { userId: st.userId, statusIds })
      } catch (error) {
        record.failedProjects.push({ projectId: project.id, projectName: project.name ?? '', error: describeError(error) })
        continue
      }
      const due = items
        .filter(item => planStartDate(item) === dateStr && canonicalStatusKey(item.status) === def.from)
        .sort((a, b) => String(a.gmtCreate ?? '').localeCompare(String(b.gmtCreate ?? '')))
      for (const item of due) {
        record.counts.total++
        const workitemId = String(item.id ?? '')
        const entry: WorkitemRunItem = {
          projectId: project.id, projectName: project.name ?? '',
          workitemId, serialNumber: String(item.serialNumber ?? ''), subject: String(item.subject ?? ''),
          result: 'failed', error: '',
        }
        try {
          if (jobKey === 'finish') {
            const hours = expectedHours(item)
            if (hours == null) throw new YunxiaoError('「预计工时」为空或无效，未登记工时和完成状态')
            const records = await this.api.listEffortRecords(workitemId)
            if (hasEffortToday(records, dateStr, hours)) {
              entry.effortSkipped = true
            } else {
              await this.api.createEffortRecord(workitemId, buildEffortPayload(item, this.now()))
              entry.actualTime = hours
            }
          }
          const typeId = jsonRecord(item.workitemType).id
          const target = targetStatusIdFor(projectCache, typeId, def.to, st.statusOverrides)
          await this.api.updateStatus(workitemId, target)
          const fresh = await this.api.getWorkitem(workitemId)
          const freshStatus = jsonRecord(fresh.status)
          if (freshStatus.id === target || canonicalStatusKey(freshStatus) === def.to) {
            entry.result = 'ok'
          } else {
            entry.result = 'verifyFailed'
            entry.error = `终态为「${String(freshStatus.name ?? freshStatus.displayName ?? '未知')}」`
          }
        } catch (error) {
          entry.result = 'failed'
          entry.error = describeError(error)
        }
        if (entry.result === 'ok') record.counts.ok++
        else if (entry.result === 'verifyFailed') record.counts.verifyFailed++
        else record.counts.failed++
        record.items.push(entry)
      }
    }
  }

  start() {
    this.recoverInterrupted()
    if (this.timer) return
    this.timer = this.setIntervalImpl(() => { this.kick() }, this.tickMs)
    this.timer?.unref?.()
    this.kick()
  }

  stop() {
    if (this.timer) this.clearIntervalImpl(this.timer)
    this.timer = null
  }

  kick() {
    if (this.kicking) return this.kicking
    this.kicking = this.tick().catch(() => {}).finally(() => { this.kicking = null })
    return this.kicking
  }

  async tick(): Promise<void> {
    const st = this.state.workitems
    if (!st) return
    const now = this.now()
    const due: Array<{ jobKey: string; trigger: string; minutes: number }> = []
    for (const jobKey of JOB_KEYS) {
      const job = st.jobs?.[jobKey]
      if (!job?.enabled) continue
      const decision = shouldRunScheduled({ time: job.time, lastRunDate: job.lastRunDate, now, catchUp: st.catchUp })
      if (decision === 'missed') this.markMissed(jobKey, now)
      else if (decision) due.push({ jobKey, trigger: decision === 'catch-up' ? 'catch-up' : 'schedule', minutes: parseHhmm(job.time) })
    }
    due.sort((a, b) => a.minutes - b.minutes)
    for (const entry of due) {
      if (!st.jobs?.[entry.jobKey]?.enabled) continue
      try { await this.runJob(entry.jobKey, { trigger: entry.trigger }) } catch { /* busy/other errors: next tick retries */ }
    }
  }

  markMissed(jobKey: string, now = this.now()): void {
    const st = this.state.workitems
    const job = st.jobs[jobKey]
    const dateStr = shanghaiParts(now).dateStr
    job.lastRunDate = dateStr
    job.lastStatus = 'skipped'
    st.runs.unshift({
      id: `${jobKey}_${dateStr}_missed_${now.getTime()}`,
      job: jobKey, date: dateStr, trigger: 'schedule', scheduledTime: job.time,
      startedAt: now.toISOString(), finishedAt: now.toISOString(), status: 'skipped',
      note: '错过计划时间，未启用补跑', error: '',
      counts: { total: 0, ok: 0, failed: 0, verifyFailed: 0 }, failedProjects: [], items: [],
    })
    if (st.runs.length > MAX_WORKITEM_RUNS) st.runs.length = MAX_WORKITEM_RUNS
    this.save(this.state)
    try { this.onChange() } catch { /* listeners never break scheduling */ }
  }

  nextRunAt(jobKey: string): string | null {
    const job = this.state.workitems?.jobs?.[jobKey]
    if (!job?.enabled) return null
    return nextScheduledAt(job.time, this.now()).toISOString()
  }

  async todayWorkitems({ fresh = false }: { fresh?: boolean } = {}): Promise<TodayResult> {
    const st = this.state.workitems
    const now = this.now()
    const dateStr = shanghaiParts(now).dateStr
    const cacheKey = `${st.organizationId}|${st.userId}|${dateStr}`
    if (!fresh && this.todayCache && this.todayCache.key === cacheKey && now.getTime() - this.todayCache.at < 60000) {
      return this.todayCache.value
    }
    const projects = await this.api.listProjects()
    const items: TodayWorkitem[] = []
    const errors: TodayResult['errors'] = []
    const perProject = await mapLimit(projects, 6, async project => {
      try {
        const rows = await this.api.searchAllWorkitems(project.id, { userId: st.userId })
        return { project, rows, error: '' }
      } catch (error) {
        return { project, rows: [] as JsonRecord[], error: describeError(error) }
      }
    })
    for (const { project, rows, error } of perProject) {
      if (error) {
        errors.push({ projectId: project.id, projectName: project.name ?? '', error })
        continue
      }
      for (const item of rows) {
        if (planStartDate(item) !== dateStr) continue
        const status = jsonRecord(item.status)
        items.push({
          projectId: project.id,
          projectName: project.name ?? '',
          workitemId: String(item.id ?? ''),
          serialNumber: String(item.serialNumber ?? ''),
          subject: String(item.subject ?? ''),
          statusId: String(status.id ?? ''),
          statusName: firstText(status.displayName, status.name),
          statusKey: canonicalStatusKey(status),
          planStart: planStartRaw(item),
          expectedHours: expectedHours(item),
        })
      }
    }
    const todayRuns = (st.runs ?? []).filter(run => run.date === dateStr)
    const findEntry = (job: string, workitemId: string): WorkitemRunItem | null => {
      for (const run of todayRuns) {
        if (run.job !== job) continue
        const hit = (Array.isArray(run.items) ? run.items : []).find(entry => entry.workitemId === workitemId)
        if (hit) return hit
      }
      return null
    }
    const counts: TodayCounts = { total: items.length, todo: 0, inProgress: 0, done: 0, other: 0, abnormal: 0 }
    for (const item of items) {
      item.flow = describeFlow(item.statusKey, item.statusName, findEntry('finish', item.workitemId), findEntry('start', item.workitemId))
      if (item.statusKey === 'TODO') counts.todo++
      else if (item.statusKey === 'IN_PROGRESS') counts.inProgress++
      else if (item.statusKey === 'DONE') counts.done++
      else counts.other++
      if (item.flow.abnormal) counts.abnormal++
    }
    const value: TodayResult = { ok: true, date: dateStr, counts, items, errors }
    this.todayCache = { key: cacheKey, at: now.getTime(), value }
    return value
  }
}