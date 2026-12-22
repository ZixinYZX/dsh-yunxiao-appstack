import { YunxiaoError, describeError } from './core.js'
import {
  JOB_DEFS, canonicalStatusKey, planStartDate, expectedHours, hasEffortToday, buildEffortPayload, getHolidayInfo,
  resolveStatusMapFromWorkflow, statusIdsForKey, targetStatusIdFor, shanghaiParts,
} from './workitems.js'

export const MAX_WORKITEM_RUNS = 30

export class WorkitemManager {
  constructor({ api, state, save, now = () => new Date(), onChange = () => {}, fetchImpl = globalThis.fetch, tickMs = 30000, setIntervalImpl = setInterval, clearIntervalImpl = clearInterval }) {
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
  }

  recoverInterrupted() {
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

  async resolveStatuses({ force = false } = {}) {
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
        const typeMap = {}
        for (const type of Array.isArray(types) ? types : []) {
          const typeId = String(type?.id ?? type?.identifier ?? '')
          if (!typeId) continue
          const workflow = await this.api.getWorkitemWorkflow(project.id, typeId)
          const statuses = Array.isArray(workflow?.statuses) ? workflow.statuses : []
          typeMap[typeId] = {
            typeId,
            typeName: String(type?.name ?? type?.displayName ?? ''),
            workflowName: String(workflow?.name ?? ''),
            statuses: statuses.map(status => ({
              id: String(status?.id ?? ''), name: status?.name ?? '', nameEn: status?.nameEn ?? '',
              displayName: status?.displayName ?? '', key: canonicalStatusKey(status),
            })),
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

  async runJob(jobKey, { trigger = 'manual' } = {}) {
    const def = JOB_DEFS[jobKey]
    if (!def) throw new YunxiaoError('未知的任务流转类型')
    if (this.current) throw new YunxiaoError('已有任务流转正在执行，请稍后再试')
    this.current = true
    const st = this.state.workitems
    const job = st.jobs[jobKey]
    const now = this.now()
    const dateStr = shanghaiParts(now).dateStr
    const scheduled = trigger === 'schedule' || trigger === 'catch-up'
    const record = {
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
      this.save(this.state)
      try { this.onChange() } catch { /* listeners never break runs */ }
    }
    return record
  }

  async executeJob(record, jobKey, def, dateStr) {
    const st = this.state.workitems
    const { projects, cache } = await this.resolveStatuses({ force: false })
    for (const project of projects) {
      const projectCache = cache.projects[project.id]
      const statusIds = statusIdsForKey(projectCache, def.from, st.statusOverrides)
      let items = []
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
        const entry = {
          projectId: project.id, projectName: project.name ?? '',
          workitemId: String(item.id ?? ''), serialNumber: item.serialNumber ?? '', subject: item.subject ?? '',
          result: 'failed', error: '',
        }
        try {
          if (jobKey === 'finish') {
            const hours = expectedHours(item)
            if (hours == null) throw new YunxiaoError('「预计工时」为空或无效，未登记工时和完成状态')
            const records = await this.api.listEffortRecords(item.id)
            if (hasEffortToday(records, dateStr, hours)) {
              entry.effortSkipped = true
            } else {
              await this.api.createEffortRecord(item.id, buildEffortPayload(item, this.now()))
              entry.actualTime = hours
            }
          }
          const target = targetStatusIdFor(projectCache, item.workitemType?.id, def.to, st.statusOverrides)
          await this.api.updateStatus(item.id, target)
          const fresh = await this.api.getWorkitem(item.id)
          const freshStatus = fresh?.status ?? {}
          if (freshStatus.id === target || canonicalStatusKey(freshStatus) === def.to) {
            entry.result = 'ok'
          } else {
            entry.result = 'verifyFailed'
            entry.error = `终态为「${freshStatus.name ?? freshStatus.displayName ?? '未知'}」`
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
}