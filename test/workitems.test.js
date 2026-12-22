import test from 'node:test'
import assert from 'node:assert/strict'
import { createProjexApi } from '../lib/workitems.js'

const response = (status, body) => ({
  ok: status >= 200 && status < 300, status, statusText: String(status),
  text: async () => typeof body === 'string' ? body : JSON.stringify(body),
})

test('projex api paginates projects until a short page', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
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
  const calls = []
  const fetchImpl = async (url, init) => {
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
  const calls = []
  const fetchImpl = async (url, init) => {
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
  await assert.rejects(() => api.listProjects(), error => error.status === 401 && !error.message.includes('secret-token-123') && error.message.includes('***') && /认证失败/.test(error.message))
})