import test from 'node:test'
import assert from 'node:assert/strict'
import { WorkitemManager } from '../src/workitem-manager.ts'
import { defaultWorkitemsState } from '../src/workitems.ts'
import type { TimerLike } from '../src/types.ts'

const holidayResponse = (body: any): any => ({ ok: true, status: 200, text: async () => JSON.stringify(body) })
const noHoliday: any = async () => holidayResponse({ code: 0, type: { type: 0, name: '' }, holiday: { holiday: false, name: '' } })

function setup({ now = '2026-12-22T10:00:00.000Z' }: { now?: string } = {}) {
  const state: any = {
    version: 1, organizationId: 'app-org', apps: [], appsFetchedAt: 0, favorites: {}, runs: [],
    workitems: defaultWorkitemsState({ organizationId: 'wi-org', userId: 'u-1' }),
  }
  state.workitems.jobs.start.enabled = true
  state.workitems.jobs.finish.enabled = true
  const calls: any[] = []
  const workitem = (id: string, status: any, planStart = '2026-12-22 00:00:00', hours = '4') => ({
    id, serialNumber: `S-${id}`, subject: `任务${id}`, gmtCreate: '2026-12-20T00:00:00.000Z',
    status, workitemType: { id: 'type-1', name: '任务' }, space: { id: 'p1', name: '项目一' },
    customFieldValues: [
      { fieldName: '计划开始时间', values: [{ displayValue: planStart }] },
      { fieldName: '预计工时', values: [{ displayValue: hours }] },
    ],
  })
  const TODO = { id: '100005', name: '待处理', nameEn: 'TODO', displayName: '待处理' }
  const IN_PROGRESS = { id: 'st-inprog', name: '处理中', nameEn: 'IN_PROGRESS', displayName: '处理中' }
  const DONE = { id: '100014', name: '已完成', nameEn: 'DONE', displayName: '已完成' }
  const api: any = {
    calls, TODO, IN_PROGRESS, DONE, workitem,
    projects: [{ id: 'p1', name: '项目一' }],
    itemsByStatus: {}, workitemById: {}, effort: {},
    failUpdate: new Set(), failEffort: new Set(), staleGet: new Set(),
    async listProjects() { calls.push('listProjects'); return this.projects },
    async listWorkitemTypes(projectId: string) { calls.push(`types:${projectId}`); return [{ id: 'type-1', name: '任务' }] },
    async getWorkitemWorkflow(projectId: string, typeId: string) {
      calls.push(`workflow:${projectId}:${typeId}`)
      return { id: 'wf1', name: '默认', statuses: [TODO, IN_PROGRESS, DONE] }
    },
    async searchAllWorkitems(projectId: string, { statusIds = [] }: any = {}) {
      calls.push(`search:${projectId}:${statusIds.join(',')}`)
      return statusIds.length ? statusIds.flatMap((id: string) => this.itemsByStatus[id] || []) : Object.values(this.itemsByStatus).flat()
    },
    async getWorkitem(id: string) {
      calls.push(`get:${id}`)
      const item = this.workitemById[id]
      if (this.staleGet.has(id)) return { ...item, status: { ...this.TODO, id: '100005', nameEn: 'TODO', name: '待处理' } }
      return item
    },
    async updateStatus(id: string, statusId: string) {
      calls.push(`update:${id}:${statusId}`)
      if (this.failUpdate.has(id)) throw new Error('update denied')
      const item = this.workitemById[id]
      const target = [this.TODO, this.IN_PROGRESS, this.DONE].find(s => s.id === statusId) || { id: statusId, name: '处理中', nameEn: 'IN_PROGRESS' }
      item.status = { ...target }
      return {}
    },
    async listEffortRecords(id: string) { calls.push(`efforts:${id}`); return this.effort[id] || [] },
    async createEffortRecord(id: string, payload: any) {
      calls.push(`effort:${id}:${payload.actualTime}:${payload.gmtStart}:${payload.gmtEnd}:${payload.workType}`)
      if (this.failEffort.has(id)) throw new Error('effort denied')
      ;(this.effort[id] ||= []).push({ gmtCreate: '2026-12-22 18:00:00', actualTime: payload.actualTime })
      return {}
    },
  }
  const saved: any[] = []
  const manager = new WorkitemManager({ api, state, save: (s: any) => saved.push(s), now: () => new Date(now), fetchImpl: noHoliday })
  return { api, state, manager, calls, saved }
}

test('start job resolves workflow status id, moves only today plan-start TODO items, verifies and records', async () => {
  const { api, manager, calls, state } = setup()
  api.workitemById.w1 = api.workitem('w1', api.TODO)
  api.workitemById.w2 = api.workitem('w2', api.TODO, '2026-12-21 00:00:00')
  api.workitemById.w3 = api.workitem('w3', api.IN_PROGRESS)
  api.itemsByStatus['100005'] = [api.workitemById.w1, api.workitemById.w2]
  api.itemsByStatus['st-inprog'] = [api.workitemById.w3]
  const run = await manager.runJob('start', { trigger: 'manual' })
  assert.equal(run.status, 'ok')
  assert.equal(run.trigger, 'manual')
  assert.deepEqual(run.counts, { total: 1, ok: 1, failed: 0, verifyFailed: 0 })
  assert.equal(run.items.length, 1)
  assert.deepEqual({ id: run.items[0].workitemId, serialNumber: run.items[0].serialNumber, subject: run.items[0].subject, result: run.items[0].result }, { id: 'w1', serialNumber: 'S-w1', subject: '任务w1', result: 'ok' })
  assert.ok(calls.includes('search:p1:100005'))
  assert.ok(calls.includes('update:w1:st-inprog'))
  assert.ok(calls.includes('get:w1'))
  assert.ok(!calls.some(c => c.startsWith('update:w2') || c.startsWith('update:w3')))
  assert.equal(state.workitems.jobs.start.lastRunDate, '')
  assert.equal(state.workitems.jobs.start.lastStatus, 'idle')
  assert.equal(state.workitems.runs.length, 1)
})

test('scheduled run sets lastRunDate and skips holidays; manual run ignores holidays', async () => {
  const { api, manager, calls, state } = setup()
  const holidayFetch: any = async () => holidayResponse({ code: 0, holiday: { holiday: true, name: '测试节' } })
  manager.fetchImpl = holidayFetch
  const skipped = await manager.runJob('start', { trigger: 'schedule' })
  assert.equal(skipped.status, 'skipped')
  assert.match(skipped.note, /节假日/)
  assert.equal(state.workitems.jobs.start.lastRunDate, '2026-12-22')
  assert.equal(state.workitems.jobs.start.lastStatus, 'skipped')
  assert.ok(!calls.includes('listProjects'))
  const manual = await manager.runJob('start', { trigger: 'manual' })
  assert.equal(manual.status, 'ok')
  assert.ok(calls.includes('listProjects'))
})

test('finish job records effort with expected hours, skips duplicate effort, then marks DONE', async () => {
  const { api, manager, calls } = setup()
  api.workitemById.w4 = api.workitem('w4', api.IN_PROGRESS)
  api.workitemById.w5 = api.workitem('w5', api.IN_PROGRESS)
  api.effort.w5 = [{ gmtCreate: '2026-12-22 09:30:00', actualTime: '4' }]
  api.itemsByStatus['st-inprog'] = [api.workitemById.w4, api.workitemById.w5]
  const run = await manager.runJob('finish', { trigger: 'manual' })
  assert.equal(run.status, 'ok')
  const w4 = run.items.find(item => item.workitemId === 'w4')!
  const w5 = run.items.find(item => item.workitemId === 'w5')!
  assert.equal(w4.result, 'ok')
  assert.equal(w4.actualTime, 4)
  assert.equal(w5.result, 'ok')
  assert.equal(w5.effortSkipped, true)
  assert.ok(calls.includes('effort:w4:4:2026-12-22 09:00:00:2026-12-22 18:00:00:后端'))
  assert.ok(!calls.some(c => c.startsWith('effort:w5:')))
  assert.ok(calls.includes('update:w4:100014'))
  assert.ok(calls.includes('update:w5:100014'))
  const w4Order = calls.filter(c => c.includes('w4'))
  assert.deepEqual(w4Order, ['efforts:w4', 'effort:w4:4:2026-12-22 09:00:00:2026-12-22 18:00:00:后端', 'update:w4:100014', 'get:w4'])
})

test('finish job fails item with missing expected hours without writing effort or status', async () => {
  const { api, manager, calls } = setup()
  api.workitemById.w6 = api.workitem('w6', api.IN_PROGRESS, '2026-12-22 00:00:00', '')
  api.workitemById.w7 = api.workitem('w7', api.IN_PROGRESS)
  api.itemsByStatus['st-inprog'] = [api.workitemById.w6, api.workitemById.w7]
  const run = await manager.runJob('finish', { trigger: 'manual' })
  assert.equal(run.status, 'partial')
  const w6 = run.items.find(item => item.workitemId === 'w6')!
  assert.equal(w6.result, 'failed')
  assert.match(w6.error, /预计工时/)
  assert.ok(!calls.some(c => c.startsWith('efforts:w6') || c.startsWith('effort:w6') || c.startsWith('update:w6')))
  assert.equal(run.items.find(item => item.workitemId === 'w7')!.result, 'ok')
  assert.deepEqual(run.counts, { total: 2, ok: 1, failed: 1, verifyFailed: 0 })
})

test('per-item failures and verification mismatches are recorded without stopping remaining items', async () => {
  const { api, manager } = setup()
  api.workitemById.w8 = api.workitem('w8', api.TODO)
  api.workitemById.w9 = api.workitem('w9', api.TODO)
  api.workitemById.w10 = api.workitem('w10', api.TODO)
  api.failUpdate.add('w8')
  api.staleGet.add('w9')
  api.itemsByStatus['100005'] = [api.workitemById.w8, api.workitemById.w9, api.workitemById.w10]
  const run = await manager.runJob('start', { trigger: 'manual' })
  assert.equal(run.status, 'partial')
  assert.equal(run.items.find(i => i.workitemId === 'w8')!.result, 'failed')
  assert.match(run.items.find(i => i.workitemId === 'w8')!.error, /update denied/)
  assert.equal(run.items.find(i => i.workitemId === 'w9')!.result, 'verifyFailed')
  assert.equal(run.items.find(i => i.workitemId === 'w10')!.result, 'ok')
  assert.deepEqual(run.counts, { total: 3, ok: 1, failed: 1, verifyFailed: 1 })
})

test('concurrent run is rejected and recoverInterrupted marks running records interrupted', async () => {
  const { api, manager, state } = setup()
  let release: any
  api.searchAllWorkitems = () => new Promise(resolve => { release = () => resolve([]) })
  const first = manager.runJob('start', { trigger: 'manual' })
  await assert.rejects(() => manager.runJob('start', { trigger: 'manual' }), /已有任务流转正在执行/)
  await new Promise(resolve => setTimeout(resolve, 0))
  release()
  assert.equal((await first).status, 'ok')

  state.workitems.runs = [{ id: 'r-old', job: 'start', date: '2026-12-22', status: 'running', items: [], counts: {} }]
  state.workitems.jobs.start.lastStatus = 'running'
  assert.equal(manager.recoverInterrupted(), true)
  assert.equal(state.workitems.runs[0].status, 'interrupted')
  assert.match(state.workitems.runs[0].error, /中断/)
  assert.equal(state.workitems.jobs.start.lastStatus, 'interrupted')
})

test('tick runs enabled jobs on time once, and ignores disabled jobs', async () => {
  const { manager, calls, state } = setup({ now: '2026-12-22T01:00:30.000Z' }) // 北京时间 09:00:30
  state.workitems.jobs.finish.enabled = false
  await manager.tick()
  assert.equal(state.workitems.runs.length, 1)
  assert.equal(state.workitems.runs[0].job, 'start')
  assert.equal(state.workitems.runs[0].trigger, 'schedule')
  assert.equal(state.workitems.runs[0].status, 'ok')
  assert.equal(state.workitems.jobs.start.lastRunDate, '2026-12-22')
  const searchCount = calls.filter(c => c.startsWith('search:')).length
  await manager.tick()
  assert.equal(state.workitems.runs.length, 1)
  assert.equal(calls.filter(c => c.startsWith('search:')).length, searchCount)

  const late = setup({ now: '2026-12-22T10:00:30.000Z' }) // 18:00:30
  late.state.workitems.jobs.start.enabled = false
  await late.manager.tick()
  assert.equal(late.calls.some(c => c.startsWith('search:')), true)
  assert.equal(late.state.workitems.runs[0].job, 'finish')
})

test('tick catch-up runs missed jobs in scheduled order with catch-up trigger', async () => {
  const { manager, calls, state } = setup({ now: '2026-12-22T11:00:00.000Z' }) // 北京时间 19:00，两个都错过
  await manager.tick()
  assert.equal(state.workitems.runs.length, 2)
  assert.equal(state.workitems.runs[0].job, 'finish')
  assert.equal(state.workitems.runs[1].job, 'start')
  assert.equal(state.workitems.runs[0].trigger, 'catch-up')
  assert.equal(state.workitems.runs[1].trigger, 'catch-up')
  const startSearch = calls.findIndex(c => c === 'search:p1:100005')
  const finishSearch = calls.findIndex(c => c === 'search:p1:st-inprog')
  assert.ok(startSearch >= 0 && finishSearch > startSearch)
})

test('tick marks missed jobs skipped when catch-up is off', async () => {
  const { manager, calls, state } = setup({ now: '2026-12-22T01:05:00.000Z' }) // 09:05
  state.workitems.jobs.finish.enabled = false
  state.workitems.catchUp = { mode: 'off', windowHours: 2 }
  await manager.tick()
  assert.equal(state.workitems.runs.length, 1)
  assert.equal(state.workitems.runs[0].status, 'skipped')
  assert.match(state.workitems.runs[0].note, /错过/)
  assert.equal(state.workitems.jobs.start.lastRunDate, '2026-12-22')
  assert.equal(state.workitems.jobs.start.lastStatus, 'skipped')
  assert.equal(calls.length, 0)
  await manager.tick()
  assert.equal(state.workitems.runs.length, 1)
})

test('nextRunAt returns null for disabled jobs and next occurrence for enabled', async () => {
  const { manager, state } = setup({ now: '2026-12-22T00:00:00.000Z' }) // 08:00
  state.workitems.jobs.finish.enabled = false
  assert.equal(manager.nextRunAt('finish'), null)
  assert.equal(manager.nextRunAt('start'), '2026-12-22T01:00:00.000Z')
  manager.now = () => new Date('2026-12-22T01:00:00.000Z')
  assert.equal(manager.nextRunAt('start'), '2026-12-23T01:00:00.000Z')
})

test('start arms interval, kick recovers interrupted runs and stop clears timer', async () => {
  const { manager, state } = setup({ now: '2026-12-22T11:00:00.000Z' })
  const cleared: any[] = []
  state.workitems.jobs.start.enabled = false
  state.workitems.jobs.finish.enabled = false
  state.workitems.runs = [{ id: 'r1', job: 'start', date: '2026-12-22', status: 'running', items: [], counts: {} }]
  manager.setIntervalImpl = () => 42 as unknown as TimerLike
  manager.clearIntervalImpl = id => cleared.push(id)
  manager.start()
  assert.equal(manager.timer, 42)
  await manager.kick()
  assert.equal(state.workitems.runs[0].status, 'interrupted')
  manager.stop()
  assert.deepEqual(cleared, [42])
  assert.equal(manager.timer, null)
})

test('todayWorkitems lists all plan-start-today items across statuses and merges today flow results', async () => {
  const { api, manager, state } = setup({ now: '2026-12-22T10:00:00.000Z' })
  api.workitemById.w1 = api.workitem('w1', api.IN_PROGRESS)
  api.workitemById.w2 = api.workitem('w2', api.DONE)
  api.workitemById.w3 = api.workitem('w3', api.IN_PROGRESS)
  api.workitemById.w4 = api.workitem('w4', api.TODO)
  api.workitemById.w5 = api.workitem('w5', api.TODO, '2026-12-21 00:00:00')
  api.itemsByStatus = { all: [api.workitemById.w1, api.workitemById.w2, api.workitemById.w3, api.workitemById.w4, api.workitemById.w5] }
  state.workitems.runs = [
    { id: 'r2', job: 'finish', date: '2026-12-22', status: 'partial', items: [
      { workitemId: 'w2', result: 'ok', actualTime: 4 },
      { workitemId: 'w3', result: 'failed', error: 'boom' },
    ] },
    { id: 'r1', job: 'start', date: '2026-12-22', status: 'ok', items: [{ workitemId: 'w1', result: 'ok' }] },
    { id: 'r0', job: 'finish', date: '2026-12-21', status: 'ok', items: [{ workitemId: 'w4', result: 'ok', actualTime: 2 }] },
  ]
  const res = await manager.todayWorkitems()
  assert.equal(res.ok, true)
  assert.equal(res.date, '2026-12-22')
  assert.equal(res.items.length, 4)
  assert.deepEqual(res.counts, { total: 4, todo: 1, inProgress: 2, done: 1, other: 0, abnormal: 1 })
  const byId: any = Object.fromEntries(res.items.map(item => [item.workitemId, item]))
  assert.equal(byId.w1.flow.label, '已转处理中')
  assert.equal(byId.w2.flow.label, '已完成 · 登记 4h')
  assert.equal(byId.w2.flow.tone, 'green')
  assert.equal(byId.w3.flow.label, '完成失败：boom')
  assert.equal(byId.w3.flow.abnormal, true)
  assert.equal(byId.w4.flow.label, '待流转')
  assert.equal(byId.w1.planStart, '2026-12-22 00:00:00')
  assert.equal(byId.w1.expectedHours, 4)
  assert.ok(!byId.w5)
  assert.ok(res.items.every(item => item.projectName === '项目一'))
})
test('run fails clearly when workitem organization or user is missing', async () => {
  const { manager, state, calls } = setup()
  state.workitems.organizationId = ''
  const run = await manager.runJob('start', { trigger: 'schedule' })
  assert.equal(run.status, 'failed')
  assert.match(run.error, /未配置完整/)
  assert.equal(state.workitems.jobs.start.lastRunDate, '2026-12-22')
  assert.ok(!calls.includes('listProjects'))
})

test('todayWorkitems caches briefly, refetches when fresh and after a run', async () => {
  const { api, manager, calls } = setup({ now: '2026-12-22T10:00:00.000Z' })
  api.itemsByStatus = { all: [] }
  await manager.todayWorkitems()
  await manager.todayWorkitems()
  assert.equal(calls.filter(c => c.startsWith('search:')).length, 1)
  await manager.todayWorkitems({ fresh: true })
  assert.equal(calls.filter(c => c.startsWith('search:')).length, 2)
  api.workitemById.w1 = api.workitem('w1', api.TODO)
  api.itemsByStatus = { all: [api.workitemById.w1] }
  await manager.runJob('start', { trigger: 'manual' })
  await manager.todayWorkitems()
  assert.equal(calls.filter(c => c.startsWith('search:')).length, 4)
})

test('todayWorkitems queries projects concurrently', async () => {
  const { api, manager } = setup({ now: '2026-12-22T10:00:00.000Z' })
  api.projects = [{ id: 'p1', name: '项目一' }, { id: 'p2', name: '项目二' }, { id: 'p3', name: '项目三' }]
  let inFlight = 0
  let maxInFlight = 0
  api.searchAllWorkitems = async () => {
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    await new Promise(resolve => setTimeout(resolve, 10))
    inFlight--
    return []
  }
  const res = await manager.todayWorkitems()
  assert.equal(res.ok, true)
  assert.ok(maxInFlight >= 2)
})
