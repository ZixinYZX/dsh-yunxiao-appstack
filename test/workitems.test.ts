import test from 'node:test'
import assert from 'node:assert/strict'
import { createProjexApi } from '../src/workitems.ts'
import {
  canonicalStatusKey, resolveStatusMapFromWorkflow, planStartDate, expectedHours,
  hasEffortToday, buildEffortPayload, getHolidayInfo, shanghaiParts,
} from '../src/workitems.ts'

const response = (status: number, body: any): any => ({
  ok: status >= 200 && status < 300, status, statusText: String(status),
  text: async () => typeof body === 'string' ? body : JSON.stringify(body),
})

test('projex api paginates projects until a short page', async () => {
  const calls: any[] = []
  const fetchImpl = async (url: any, init: any) => {
    const body = JSON.parse(init.body)
    calls.push({ url: String(url), init, body })
    return response(200, body.page === 1
      ? Array.from({ length: 200 }, (_, i) => ({ id: `p${i}`, name: `项目${i}` }))
      : [{ id: 'p200', name: '最后一个' }])
  }
  const api = createProjexApi({ organizationId: 'org with space', token: 'tok-secret', fetchImpl, baseUrl: 'https://example.test' })
  const projects = await api.listProjects()
  assert.equal(projects.length, 201)
  assert.deepEqual(projects[200], { id: 'p200', name: '最后一个' })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, 'https://example.test/oapi/v1/projex/organizations/org%20with%20space/projects:search')
  assert.deepEqual(calls[0].body, { orderBy: 'gmtCreate', page: 1, perPage: 200, sort: 'desc' })
  assert.equal(calls[0].init.headers['x-yunxiao-token'], 'tok-secret')
})

test('workitem search paginates and builds assignedTo plus optional status conditions', async () => {
  const calls: any[] = []
  const fetchImpl = async (url: any, init: any) => {
    const body = JSON.parse(init.body)
    calls.push({ path: `${url.pathname}${url.search}`, body })
    return response(200, body.page === 1 ? Array.from({ length: 200 }, (_, i) => ({ id: `w${i}` })) : [{ id: 'w200' }])
  }
  const api = createProjexApi({ organizationId: 'org', token: 'tok', fetchImpl, baseUrl: 'https://example.test' })
  const rows = await api.searchAllWorkitems('p1', { userId: 'u1', statusIds: ['100005', '100010'] })
  assert.equal(rows.length, 201)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].path, '/oapi/v1/projex/organizations/org/workitems:search')
  assert.equal(calls[0].body.spaceId, 'p1')
  assert.equal(calls[0].body.category, 'Workitem')
  assert.equal(calls[0].body.page, 1)
  assert.equal(calls[0].body.perPage, 200)
  const conditions = JSON.parse(calls[0].body.conditions)
  const list = conditions.conditionGroups[0]
  assert.equal(list.length, 2)
  assert.deepEqual(list[0], { fieldIdentifier: 'assignedTo', operator: 'CONTAINS', value: ['u1'], toValue: null, className: 'user', format: 'list' })
  assert.deepEqual(list[1], { fieldIdentifier: 'status', operator: 'CONTAINS', value: ['100005', '100010'], toValue: null, className: 'status', format: 'list' })
  await api.searchAllWorkitems('p1', { userId: 'u1' })
  const allOnly = JSON.parse(calls[2].body.conditions).conditionGroups[0]
  assert.equal(allOnly.length, 1)
})

test('workitem write, effort, type and workflow endpoints use projex paths and bodies', async () => {
  const calls: any[] = []
  const fetchImpl = async (url: any, init: any) => {
    calls.push(`${init.method} ${url.pathname}${url.search} ${init.body ?? ''}`)
    if (url.pathname.endsWith('/workflows')) return response(200, { id: 'wf1', statuses: [] })
    if (url.pathname.endsWith('/workitemTypes')) return response(200, [{ id: 't1' }])
    if (url.pathname.endsWith('/effortRecords') && init.method === 'GET') return response(200, [{ actualTime: 4 }])
    return response(200, { ok: true })
  }
  const api = createProjexApi({ organizationId: 'org', token: 'tok', fetchImpl, baseUrl: 'https://example.test' })
  await api.updateStatus('wi/1', '100010')
  await api.createEffortRecord('wi/1', { actualTime: 4, gmtStart: '2026-12-22 09:00:00', gmtEnd: '2026-12-22 18:00:00', workType: '后端' })
  assert.deepEqual(await api.listEffortRecords('wi/1'), [{ actualTime: 4 }])
  assert.deepEqual(await api.listWorkitemTypes('proj 1'), [{ id: 't1' }])
  assert.deepEqual(await api.getWorkitemWorkflow('proj 1', 'type/1'), { id: 'wf1', statuses: [] })
  assert.deepEqual(calls, [
    'PUT /oapi/v1/projex/organizations/org/workitems/wi%2F1 {"status":"100010"}',
    'POST /oapi/v1/projex/organizations/org/workitems/wi%2F1/effortRecords {"actualTime":4,"gmtStart":"2026-12-22 09:00:00","gmtEnd":"2026-12-22 18:00:00","workType":"后端"}',
    'GET /oapi/v1/projex/organizations/org/workitems/wi%2F1/effortRecords ',
    'GET /oapi/v1/projex/organizations/org/projects/proj%201/workitemTypes?category=Task ',
    'GET /oapi/v1/projex/organizations/org/projects/proj%201/workitemTypes/type%2F1/workflows ',
  ])
})

test('projex api rejects missing config and redacts token on errors', async () => {
  await assert.rejects(() => createProjexApi({ token: 'x', fetchImpl: async () => response(200, []) }).listProjects(), /尚未配置工作项组织 ID/)
  await assert.rejects(() => createProjexApi({ organizationId: 'org', token: '', fetchImpl: async () => response(200, []) }).listProjects(), /尚未配置工作项访问令牌/)
  const api = createProjexApi({ organizationId: 'org', token: 'secret-token-123', fetchImpl: async () => response(401, { message: 'bad secret-token-123' }) })
  await assert.rejects(() => api.listProjects(), (error: any) => error.status === 401 && !error.message.includes('secret-token-123') && error.message.includes('***') && /认证失败/.test(error.message))
})

test('shanghaiParts converts UTC instants to Asia/Shanghai date, time and minutes', () => {
  assert.deepEqual(shanghaiParts(new Date('2026-12-22T01:00:00.000Z')), { dateStr: '2026-12-22', timeStr: '09:00:00', minutes: 540 })
  assert.equal(shanghaiParts(new Date('2026-12-21T16:00:00.000Z')).dateStr, '2026-12-22')
  assert.equal(shanghaiParts(new Date('2026-12-21T15:59:00.000Z')).dateStr, '2026-12-21')
})

test('canonicalStatusKey matches nameEn and Chinese names', () => {
  assert.equal(canonicalStatusKey({ nameEn: 'TODO', name: '待处理', displayName: '待处理', id: '100005' }), 'TODO')
  assert.equal(canonicalStatusKey({ name: '处理中', nameEn: 'in_progress', displayName: '处理中', id: 'x' }), 'IN_PROGRESS')
  assert.equal(canonicalStatusKey({ name: '已完成' }), 'DONE')
  assert.equal(canonicalStatusKey({ name: '发布中', nameEn: 'PUBLISHING' }), null)
  assert.equal(canonicalStatusKey(null), null)
})

test('resolveStatusMapFromWorkflow maps workflow statuses to canonical ids', () => {
  const wf = { id: 'wf1', name: '默认', statuses: [
    { id: '100005', name: '待处理', nameEn: 'TODO', displayName: '待处理' },
    { id: 'st-inprog', name: '处理中', nameEn: 'IN_PROGRESS', displayName: '处理中' },
    { id: '100014', name: '已完成', nameEn: 'DONE', displayName: '已完成' },
    { id: 'x', name: '待联调', nameEn: 'PENDING', displayName: '待联调' },
  ] }
  assert.deepEqual(resolveStatusMapFromWorkflow(wf), { TODO: '100005', IN_PROGRESS: 'st-inprog', DONE: '100014' })
  assert.deepEqual(resolveStatusMapFromWorkflow(null), {})
})

test('planStartDate and expectedHours read custom fields and reject bad values', () => {
  const item = { customFieldValues: [
    { fieldName: '计划开始时间', values: [{ displayValue: '2026-12-22 09:00:00' }] },
    { fieldName: '预计工时', values: [{ displayValue: '4' }] },
  ] }
  assert.equal(planStartDate(item), '2026-12-22')
  assert.equal(expectedHours(item), 4)
  assert.equal(planStartDate({ customFieldValues: [] }), '')
  assert.equal(planStartDate({ customFieldValues: [{ fieldName: '计划开始时间', values: [{ displayValue: '坏数据' }] }] }), '')
  assert.equal(expectedHours({ customFieldValues: [{ fieldName: '预计工时', values: [{ displayValue: '' }] }] }), null)
  assert.equal(expectedHours({ customFieldValues: [{ fieldName: '预计工时', values: [{ displayValue: '0' }] }] }), null)
  assert.equal(expectedHours({ customFieldValues: [] }), null)
})

test('hasEffortToday matches today gmtCreate and equal hours only', () => {
  const records = [
    { gmtCreate: '2026-12-22 10:00:00', actualTime: '4' },
    { gmtCreate: '2026-12-21 18:00:00', actualTime: 4 },
    { gmtCreate: '2026-12-22 11:00:00', actualTime: 2 },
  ]
  assert.equal(hasEffortToday(records, '2026-12-22', 4), true)
  assert.equal(hasEffortToday(records, '2026-12-22', 2), true)
  assert.equal(hasEffortToday(records, '2026-12-22', 3), false)
  assert.equal(hasEffortToday(records, '2026-12-23', 4), false)
})

test('buildEffortPayload builds today 09:00 to now payload in Shanghai time', () => {
  const item = { customFieldValues: [{ fieldName: '预计工时', values: [{ displayValue: '7.5' }] }] }
  const now = new Date('2026-12-22T10:30:00.000Z') // 北京时间 18:30
  assert.deepEqual(buildEffortPayload(item, now), { actualTime: 7.5, gmtStart: '2026-12-22 09:00:00', gmtEnd: '2026-12-22 18:30:00', workType: '后端' })
  assert.throws(() => buildEffortPayload({ customFieldValues: [] }, now), /预计工时/)
})

test('holiday helper falls back to second url, treats weekend as non-holiday and all failures as non-holiday', async () => {
  const calls: any[] = []
  const fetchImpl = async (url: any) => {
    calls.push(String(url))
    if (String(url).includes('www.timor.cn/')) throw new Error('blocked')
    if (String(url).includes('2026-10-01')) return response(200, { code: 0, holiday: { holiday: true, name: '国庆节' } })
    return response(200, { code: 0, type: { type: 1, name: '周末' }, holiday: { holiday: false } })
  }
  assert.deepEqual(await getHolidayInfo('2026-10-01', { fetchImpl }), { isHoliday: true, name: '国庆节', checked: true })
  assert.equal(calls[0], 'https://www.timor.cn/api/holiday/info/2026-10-01')
  assert.equal(calls[1], 'https://timor.tech/api/holiday/info/2026-10-01')
  assert.deepEqual(await getHolidayInfo('2026-12-26', { fetchImpl }), { isHoliday: false, name: '周末', checked: true })
  assert.deepEqual(await getHolidayInfo('2026-12-22', { fetchImpl: async () => response(200, { code: 0, type: { type: 2, name: '节日' }, holiday: {} }) }), { isHoliday: true, name: '节日', checked: true })
  assert.deepEqual(await getHolidayInfo('2026-12-22', { fetchImpl: async () => { throw new Error('down') } }), { isHoliday: false, name: '', checked: false })
})