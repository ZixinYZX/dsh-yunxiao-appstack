import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  createApi, buildReleasePlan, buildDeploymentSpec, findFailedBuildJobs,
  pipelineStatus, allJobs, isDeployTrigger, describeError, workflowEnvNames,
} from '../src/core.ts'
import { RunManager } from '../src/manager.ts'
import { apply, inject, stateFile, normalizeAiToolsState, AI_TOOL_NAMES } from '../src/index.ts'
import { TYPERT } from '../src/typert.host.ts'

const response = (status: number, body: any): any => ({
  ok: status >= 200 && status < 300, status, statusText: String(status),
  text: async () => typeof body === 'string' ? body : JSON.stringify(body),
})
const workflows = [{ sn: 'wf-test', name: '测试环境发布', releaseStages: [{ sn: 'stage-1', pipeline: { pipelineConfigVo: { sources: JSON.stringify([{ sign: 'backend', data: { repo: 'demo', branch: 'main' } }]) } } }] }]

test('release plan matches environment, maps sources and honors explicit branch', () => {
  const plan = buildReleasePlan(workflows, '测试')
  assert.equal(plan.workflowSn, 'wf-test')
  assert.equal(plan.branch, 'test')
  assert.deepEqual(plan.params, { backend: 'test' })
  assert.equal(buildReleasePlan(workflows, '测试', 'feature/x').branch, 'feature/x')
  assert.throws(() => buildReleasePlan(workflows, '生产'), /未找到/)
  assert.throws(() => buildReleasePlan([{ sn: 'x', name: '测试' }], '测试'), /workflowSn/)
})

test('release plan resolves dynamic environments by deployed ENV_NAME and workflow default branch', () => {
  const staging = [{
    sn: 'wf-staging', name: '预发流程',
    releaseStages: [{ sn: 'stage-s', pipeline: {
      pipelineYaml: 'steps:\n  - name: 云效 AppStack 部署\n    ENV_NAME: staging\n',
      pipelineConfigVo: { sources: JSON.stringify([{ sign: 'web', data: { branch: 'release' } }]) },
    } }],
  }]
  assert.deepEqual(workflowEnvNames(staging[0]), ['staging'])
  const plan = buildReleasePlan(staging, 'staging')
  assert.equal(plan.workflowSn, 'wf-staging')
  assert.equal(plan.branch, 'release')
  assert.deepEqual(plan.params, { web: 'release' })
  const prod = [{ sn: 'wf-prod', name: '生产流程', releaseStages: [{ sn: 'stage-p', pipeline: { pipelineYaml: 'ENV_NAME: uat\nENV_NAME: prod\n' } }] }]
  assert.equal(buildReleasePlan(prod, 'prod').workflowSn, 'wf-prod')
  assert.equal(buildReleasePlan(prod, 'prod').branch, 'master')
  assert.throws(() => buildReleasePlan(staging, ''), /未找到/)
})

test('API lists app environments with keyset pagination', async () => {
  const calls: any[] = []
  const fetchImpl = async (url: any, init: any) => {
    calls.push(`${init.method} ${url.pathname}${url.search}`)
    return calls.length === 1
      ? response(200, { data: [{ name: 'test', descriptiveName: 'test' }], nextToken: 'next' })
      : response(200, { data: [{ name: 'prod', descriptiveName: 'prod' }] })
  }
  const api = createApi({ organizationId: 'org', token: 'tok', fetchImpl, baseUrl: 'https://example.test' })
  const envs = await api.listEnvironments('my app')
  assert.deepEqual(envs.map((env: any) => env.name), ['test', 'prod'])
  assert.equal(calls.length, 2)
  assert.match(calls[0], /\/apps\/my%20app\/envs\?pagination=keyset&perPage=100&orderBy=id&sort=asc$/)
  assert.match(calls[1], /nextToken=next/)
})

test('deployment spec extracts env, images, common params, placeholders and custom params', () => {
  const job = { params: JSON.stringify({
    namespace: 'prod', replicas: 2, javaOps: '-Xmx1g',
    steps: [{
      ENV_NAME: '测试',
      IMAGE_LIST: [{ label: 'server', value: JSON.stringify({ dockerUrl: 'registry/a:1' }) }],
      CUSTOM_PARAMS: encodeURIComponent(JSON.stringify({ FEATURE_X: 'on', namespace: 'override' })),
    }],
  }) }
  const spec = buildDeploymentSpec({
    appName: 'demo-app', job, now: new Date(2026, 0, 2, 3, 4, 5),
    orchestration: { revision: { sha: 'sha-1' }, placeholderList: [{ name: 'REGION', value: 'cn' }, { name: 'namespace', value: 'ignored' }] },
  })
  assert.equal(spec.envName, '测试')
  assert.equal(spec.orchestrationRevisionSha, 'sha-1')
  assert.match(spec.changeOrderName, /^20260102030405-自动部署-flow$/)
  assert.deepEqual(spec.params, {
    namespace: 'override', replicas: 2, JAVA_OPTS: '-Xmx1g', envName: '测试', appName: 'demo-app',
    REGION: 'cn', 'image.server': 'registry/a:1', FEATURE_X: 'on',
  })
  assert.equal(spec.payload.envs['测试'].values.appName, 'demo-app')
  assert.throws(() => buildDeploymentSpec({ appName: 'x', job: { params: '{}' }, orchestration: {} }), /环境名称/)
  assert.throws(() => buildDeploymentSpec({ appName: 'x', job, orchestration: {} }), /revision\.sha/)
})

test('pipeline helpers recognize deploy trigger and failed build jobs', () => {
  const run = { pipelineRun: { status: 'running', stages: [
    { stageInfo: { name: '构建', status: 'FAIL', jobs: [{ id: 'b1', name: '编译', status: 'FAIL' }] } },
    { stageInfo: { name: '部署', status: 'RUNNING', jobs: [{ id: 'd1', name: 'AppStack部署', status: 'RUNNING', result: '请点击上方链接创建部署单', params: '{}' }] } },
  ] } }
  const jobs = allJobs(run)
  assert.equal(jobs.length, 2)
  assert.equal(pipelineStatus(run), 'RUNNING')
  assert.equal(isDeployTrigger(jobs[1]), true)
  assert.equal(isDeployTrigger(jobs[0]), false)
  assert.deepEqual(findFailedBuildJobs(run).map(job => job.id), ['b1'])
})

test('API paginates apps, excludes empty query values, and redacts token in errors', async () => {
  const calls: any[] = []
  const fetchImpl = async (url: any, init: any) => {
    calls.push({ url: String(url), init })
    if (url.pathname.endsWith('/apps:search')) {
      return calls.length === 1
        ? response(200, { data: [{ name: 'app-a', id: '1' }], nextToken: 'next' })
        : response(200, { data: [{ name: 'app-b', id: '2' }] })
    }
    if (url.pathname.includes('/apps/denied/')) return response(403, { message: 'denied secret-token-123' })
    return response(200, { data: {} })
  }
  const api = createApi({ organizationId: 'org-with space', token: 'secret-token-123', fetchImpl, baseUrl: 'https://example.test' })
  const apps = await api.listApps({ tags: ['one', 'two'] })
  assert.deepEqual(apps.map((app: any) => app.name), ['app-a', 'app-b'])
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, 'https://example.test/oapi/v1/appstack/organizations/org-with%20space/apps:search?pagination=keyset&orderBy=id&sort=asc&perPage=100&tags=one%2Ctwo')
  assert.equal(calls[0].init.headers['x-yunxiao-token'], 'secret-token-123')
  await assert.rejects(() => api.listWorkflows('denied'), (error: any) => error.status === 403 && !error.message.includes('secret-token-123') && error.message.includes('***'))
})

test('API rejects missing configuration and surfaces auth failures', async () => {
  const noFetch = async () => { throw new Error('network should not run') }
  await assert.rejects(() => createApi({ token: 'x', fetchImpl: noFetch }).listApps(), /尚未配置组织 ID/)
  const liveOrg = createApi({ organizationId: () => 'org-live', token: 'x', fetchImpl: async () => response(200, { data: [] }), baseUrl: 'https://example.test' })
  assert.deepEqual(await liveOrg.listApps(), [])
  await assert.rejects(() => createApi({ organizationId: 'org', token: '', fetchImpl: noFetch }).listApps(), /尚未配置云效访问令牌/)
  const unauthorized = createApi({ organizationId: 'org', token: 'bad', fetchImpl: async () => response(401, { message: 'bad token' }) })
  await assert.rejects(() => unauthorized.listApps(), /认证失败（401）/)
})

test('execution routes stay app/workflow/stage scoped like the original client', async () => {
  const calls: any[] = []
  const fetchImpl = async (url: any, init: any) => {
    calls.push(`${init.method} ${url.pathname}${url.search}`)
    return response(200, { pipelineRun: { status: 'RUNNING', stages: [] } })
  }
  const api = createApi({ organizationId: 'org', token: 'tok', fetchImpl, baseUrl: 'https://example.test' })
  const run = { appName: 'my app', workflowSn: 'wf/1', stageSn: 'st 1', pipelineRunId: 'run:1' }
  await api.getPipelineRun(run)
  await api.getJobLog(run, 'job 1')
  await api.cancelExecution(run)
  assert.deepEqual(calls, [
    'GET /oapi/v1/appstack/organizations/org/apps/my%20app/releaseWorkflows/wf%2F1/releaseStages/st%201/executions/run%3A1:getPipelineRun',
    'GET /oapi/v1/appstack/organizations/org/apps/my%20app/releaseWorkflows/wf%2F1/releaseStages/st%201/executions/run%3A1:pipelineJobLog?jobId=job+1',
    'POST /oapi/v1/appstack/organizations/org/apps/my%20app/releaseWorkflows/wf%2F1/releaseStages/st%201/executions/run%3A1:cancel',
  ])
})

function setupManager() {
  const state: any = { organizationId: 'org', apps: [], appsFetchedAt: 0, favorites: {}, runs: [] }
  const api: any = { calls: [], async listWorkflows(appName: string) { this.calls.push(['workflows', appName]); return workflows }, async executeStage(appName: string) { this.calls.push(['execute', appName]); return { pipelineRunId: `run-${appName}` } } }
  const manager = new RunManager({ api, state, save: () => {} })
  return { api, state, manager }
}

test('batch launch deduplicates apps, keeps partial failure results and counts favorites', async () => {
  const { api, state, manager } = setupManager()
  api.listWorkflows = async (app: string) => { if (app === 'bad-app') throw new Error('not found'); return workflows }
  api.getPipelineRun = async (id: string) => ({ pipelineRun: { status: 'RUNNING', stages: [] }, id })
  const result = await manager.startWorkflows({ apps: ['good-app', 'bad-app', 'good-app', ' '], envName: '测试' })
  assert.equal(result.ok, true)
  assert.equal(result.started, 1)
  assert.equal(result.total, 2)
  assert.equal(result.results!.length, 2)
  assert.equal(state.runs[0].appName, 'good-app')
  assert.equal(state.runs[0].pipelineRunId, 'run-good-app')
  assert.equal(state.favorites['good-app'].count, 1)
  assert.equal(state.favorites['bad-app'], undefined)
  assert.deepEqual(api.calls.filter((call: any) => call[0] === 'execute'), [['execute', 'good-app']])
})

test('failed execution is not recorded as started', async () => {
  const { api, state, manager } = setupManager()
  api.executeStage = async () => { throw new Error('boom') }
  const result = await manager.startWorkflows({ apps: ['demo'] })
  assert.equal(result.ok, false)
  assert.equal(result.started, 0)
  assert.equal(state.runs.length, 0)
})

function deploySetup() {
  const { api, state, manager } = setupManager()
  const job = { id: 'd1', name: 'AppStack部署', status: 'RUNNING', result: '请点击上方链接创建部署单', params: JSON.stringify({ steps: [{ ENV_NAME: '测试' }] }) }
  const pipeline: any = { status: 'RUNNING', stages: [{ stageInfo: { name: '部署', status: 'RUNNING', jobs: [job] } }] }
  const run: any = { id: 'demo_run-1', appName: 'demo', workflowSn: 'wf-test', stageSn: 'stage-1', pipelineRunId: 'run-1', status: 'RUNNING', envName: '测试', jobs: [], logs: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', canceledPipeline: false }
  state.runs.push(run)
  api.getPipelineRun = async () => pipeline
  api.getLatestOrchestration = async () => { api.created = (api.created || 0) + 1; return { revision: { sha: 'sha' }, placeholderList: [] } }
  api.createChangeOrder = async () => ({ sn: 'co-1' })
  api.getChangeOrder = async () => ({ state: api.orderState || 'INIT' })
  api.cancelExecution = async () => { api.cancels = (api.cancels || 0) + 1; return { success: true } }
  return { api, state, manager, pipeline, run, job }
}

test('deploy state machine creates one order, polls it, cancels pipeline once and settles', async () => {
  const { api, manager, run, pipeline } = deploySetup()
  await manager.tick()
  assert.equal(api.created, 1)
  assert.equal(api.cancels, undefined)
  assert.equal(run.deployOrder.sn, 'co-1')
  assert.equal(run.deployAttempt.state, 'created')
  await manager.tick()
  assert.equal(api.created, 1)
  api.orderState = 'SUCCESS'
  await manager.tick()
  assert.equal(api.cancels, 1)
  assert.equal(run.cancelAttempted, true)
  assert.equal(run.canceledPipeline, true)
  pipeline.status = 'CANCELED'
  await manager.tick()
  assert.equal(manager.isSettled(run), true)
  await manager.tick()
  assert.equal(api.cancels, 1)
})

test('ambiguous deploy creation is never retried automatically', async () => {
  const { api, manager, run } = deploySetup()
  let createCalls = 0
  api.createChangeOrder = async () => { createCalls++; throw new Error('timeout') }
  await manager.tick()
  assert.equal(createCalls, 1)
  assert.equal(run.deployOrder, null)
  assert.equal(run.deployAttempt.state, 'failed')
  assert.match(run.lastError, /自动创建部署单失败/)
  await manager.tick()
  assert.equal(createCalls, 1)
})

test('manual retry creates the deployment order once after auto detection skipped', async () => {
  const { api, manager, run } = deploySetup()
  run.deployAttempt = { state: 'skipped', reason: '未检测到「请点击上方链接创建部署单」提示', at: '2026-01-01T00:00:00.000Z' }
  await manager.tick()
  assert.equal(api.created, undefined)
  const result = await manager.retryDeployOrder(run.id)
  assert.equal(result.ok, true)
  assert.equal(api.created, 1)
  assert.equal(run.deployAttempt.state, 'created')
  assert.equal(run.deployOrder.sn, 'co-1')
  await assert.rejects(() => manager.retryDeployOrder(run.id), /不会重复创建/)
  assert.equal(api.created, 1)
})

test('manual retry surfaces failure, keeps failed state and never retries by itself', async () => {
  const { api, manager, run } = deploySetup()
  run.deployAttempt = { state: 'failed', error: 'timeout', at: '2026-01-01T00:00:00.000Z' }
  let createCalls = 0
  api.createChangeOrder = async () => { createCalls++; throw new Error('timeout') }
  await assert.rejects(() => manager.retryDeployOrder(run.id), /补建部署单失败：timeout/)
  assert.equal(createCalls, 1)
  assert.equal(api.created, 1)
  assert.equal(run.deployOrder, null)
  assert.equal(run.deployAttempt.state, 'failed')
  assert.match(run.lastError, /补建部署单失败：timeout/)
  await manager.tick()
  assert.equal(createCalls, 1)
  assert.equal(api.created, 1)
})

test('manual retry reports when the run has no deploy job with ENV_NAME', async () => {
  const { manager, run, pipeline } = deploySetup()
  run.deployAttempt = { state: 'skipped', reason: '未检测到提示', at: '2026-01-01T00:00:00.000Z' }
  pipeline.stages = [{ stageInfo: { name: '构建', status: 'SUCCESS', jobs: [{ id: 'b1', name: '编译', status: 'SUCCESS' }] } }]
  await assert.rejects(() => manager.retryDeployOrder(run.id), /没有带环境参数/)
  assert.equal(run.deployAttempt.state, 'skipped')
})

test('active runs cannot be removed; terminal runs can', async () => {
  const { manager, run } = deploySetup()
  assert.throws(() => manager.removeRun(run.id), /不能删除/)
  run.status = 'SUCCESS'
  assert.equal(manager.removeRun(run.id), true)
})

test('failed build log is collected once and cancel on finished run is a no-op', async () => {
  const { api, manager, run, pipeline } = deploySetup()
  run.deployAttempt = { state: 'skipped' }
  const buildJob = { id: 'b1', name: '编译', status: 'FAIL' }
  pipeline.status = 'FAIL'
  pipeline.stages = [{ stageInfo: { name: '构建', status: 'FAIL', jobs: [buildJob] } }]
  api.getJobLog = async (target: any, jobId: any) => { api.logCalls = (api.logCalls || 0) + 1; assert.equal(target, run); return { content: 'x'.repeat(120005) } }
  await manager.tick()
  assert.equal(api.logCalls, 1)
  assert.equal(run.logs[0].content.length, 120000)
  assert.equal(run.failureLogsCollected, true)
  await manager.tick()
  assert.equal(api.logCalls, 1)
  assert.deepEqual(await manager.cancelRun(run.id), { ok: true, alreadyFinished: true })
  assert.equal(api.cancels, undefined)
})

test('auto-cancel failure is surfaced once and can still be retried manually', async () => {
  const { api, manager, run } = deploySetup()
  let calls = 0
  api.cancelExecution = async (target: any) => { assert.equal(target, run); calls++; throw new Error('cancel timeout') }
  await manager.tick()
  api.orderState = 'SUCCESS'
  await manager.tick()
  assert.equal(calls, 1)
  assert.equal(run.cancelAttempted, true)
  assert.equal(run.canceledPipeline, false)
  assert.match(run.lastError, /自动取消流水线失败/)
  await manager.tick()
  assert.equal(calls, 1)
  api.cancelExecution = async () => ({ success: true })
  assert.deepEqual(await manager.cancelRun(run.id), { ok: true })
  assert.equal(run.canceledByUser, true)
})

test('host registers AI tools and RPC service, stores token in credential store and never returns it', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-yunxiao-test-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const secrets = new Map<string, any>()
    const credentials = {
      async resolve(ref: string) { return secrets.has(ref) ? { value: secrets.get(ref) } : undefined },
      async describe(ref: string) { return secrets.has(ref) ? { configured: true, masked: '****' + secrets.get(ref).slice(-4), writable: true } : { configured: false, writable: true } },
      async set(ref: string, value: string) { secrets.set(ref, value) },
      async unset(ref: string) { secrets.delete(ref) },
    }
    const registered: any[] = []
    let provided: any
    let dispose: (() => void) | undefined
    const ctx = {
      tools: { register: (tool: any) => registered.push(tool) },
      get: (key: string) => key === 'credentials' ? credentials : undefined,
      provide: (key: string, value: any) => { provided = { key, value } },
      on: (event: string, fn: any) => { if (event === 'dispose') dispose = fn },
    }
    apply(ctx as any)
    try {
      assert.deepEqual(inject, ['tools', 'credentials'])
      assert.deepEqual(registered.map(tool => tool.name), [
        'yunxiao_list_apps', 'yunxiao_get_runs', 'yunxiao_deploy', 'yunxiao_create_deploy_order', 'yunxiao_get_job_logs', 'yunxiao_cancel_pipeline', 'yunxiao_list_envs',
        'yunxiao_workitems_status', 'yunxiao_workitems_today', 'yunxiao_workitems_run',
      ])
      assert.ok(registered.every(tool => tool.output && tool.output.render && typeof tool.output.schema === 'object'))
      assert.equal(provided.key, 'yunxiaoAppstack')
      assert.equal(provided.value.typertRemote.namespace, 'yunxiaoAppstack')
      assert.equal(typeof provided.value.retryDeployOrder, 'function')
      const initial = await provided.value.status()
      assert.equal(initial.ok, true)
      assert.equal(initial.configured, false)
      assert.equal(initial.organizationId, '')
      const saved = await provided.value.saveSettings({ organizationId: ' org-1 ', token: 'token-abcd' })
      assert.equal(saved.ok, true)
      assert.equal(saved.organizationId, 'org-1')
      assert.equal(saved.hasToken, true)
      assert.equal(saved.masked, '****abcd')
      assert.ok(!JSON.stringify(saved).includes('token-abcd'))
      assert.equal(secrets.get('YUNXIAO_ACCESS_TOKEN'), 'token-abcd')
      assert.equal(JSON.parse(fs.readFileSync(stateFile(), 'utf8')).organizationId, 'org-1')
      const refused = await registered[2].execute({ apps: ['a'], envName: '测试' }, {})
      assert.equal(refused.ok, false)
      assert.match(refused.error, /confirmed=true/)
      const refusedRetry = await registered[3].execute({ runId: 'x' }, {})
      assert.equal(refusedRetry.ok, false)
      assert.match(refusedRetry.error, /confirmed=true/)
      const refusedCancel = await registered[5].execute({ runId: 'x' }, {})
      assert.equal(refusedCancel.ok, false)
      assert.deepEqual(await provided.value.listEnvironments({ apps: [] }), { ok: true, apps: [], environments: [] })
      assert.deepEqual(await registered[6].execute({ apps: [] }, {}), { ok: true, apps: [], environments: [] })
      const missingRun = await provided.value.retryDeployOrder({ runId: 'missing' })
      assert.equal(missingRun.ok, false)
      assert.match(missingRun.error, /未找到该运行记录/)
      const cleared = await provided.value.saveSettings({ clearToken: true })
      assert.equal(cleared.ok, true)
      assert.equal(cleared.hasToken, false)
    } finally { dispose?.() }
    assert.equal(TYPERT.package, 'dsh-yunxiao-appstack')
    assert.equal(TYPERT.invocations.length, 18)
    assert.ok(TYPERT.invocations.every(item => item.id === `yunxiaoAppstack/${item.method}`))
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('host exposes workitem service with isolated credential and guarded tools', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-yunxiao-wi-test-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const secrets = new Map<string, any>()
    const credentials = {
      async resolve(ref: string) { return secrets.has(ref) ? { value: secrets.get(ref) } : undefined },
      async describe(ref: string) { return secrets.has(ref) ? { configured: true, masked: '****' + secrets.get(ref).slice(-4), writable: true } : { configured: false, writable: true } },
      async set(ref: string, value: string) { secrets.set(ref, value) },
      async unset(ref: string) { secrets.delete(ref) },
    }
    const registered: any[] = []
    let provided: any
    let dispose: (() => void) | undefined
    const ctx = {
      tools: { register: (tool: any) => registered.push(tool) },
      get: (key: string) => key === 'credentials' ? credentials : undefined,
      provide: (key: string, value: any) => { provided = { key, value } },
      on: (event: string, fn: any) => { if (event === 'dispose') dispose = fn },
    }
    apply(ctx as any)
    try {
      const svc = provided.value
      const initial = await svc.workitemSnapshot()
      assert.equal(initial.ok, true)
      assert.equal(initial.configured, false)
      assert.equal(initial.token.hasToken, false)
      assert.equal(initial.jobs.start.time, '09:00')
      assert.equal(initial.jobs.finish.time, '18:00')
      assert.deepEqual(initial.runs, [])

      const badTime = await svc.saveWorkitemSettings({ jobs: { start: { time: '25:00' } } })
      assert.equal(badTime.ok, false)
      assert.match(badTime.error, /HH:mm/)

      const saved = await svc.saveWorkitemSettings({
        organizationId: ' wi-org ', userId: ' u-1 ', token: 'wi-token-abcd',
        jobs: { start: { enabled: true, time: '08:30' } },
        catchUp: { mode: 'window', windowHours: 3 },
        statusOverrides: { TODO: ' 9 ' },
      })
      assert.equal(saved.ok, true)
      assert.equal(saved.configured, true)
      assert.equal(saved.organizationId, 'wi-org')
      assert.equal(saved.userId, 'u-1')
      assert.equal(saved.token.hasToken, true)
      assert.equal(saved.token.masked, '****abcd')
      assert.equal(saved.jobs.start.enabled, true)
      assert.equal(saved.jobs.start.time, '08:30')
      assert.deepEqual(saved.catchUp, { mode: 'window', windowHours: 3 })
      assert.equal(saved.statusOverrides.TODO, '9')
      assert.ok(!JSON.stringify(saved).includes('wi-token-abcd'))
      assert.equal(secrets.get('YUNXIAO_WORKITEM_ACCESS_TOKEN'), 'wi-token-abcd')
      assert.equal(secrets.get('YUNXIAO_ACCESS_TOKEN'), undefined)
      const onDisk = JSON.parse(fs.readFileSync(stateFile(), 'utf8'))
      assert.equal(onDisk.organizationId, '')
      assert.equal(onDisk.workitems.organizationId, 'wi-org')
      assert.equal(onDisk.workitems.userId, 'u-1')
      const appStatus = await svc.status()
      assert.equal(appStatus.organizationId, '')

      const runTool = registered.find(tool => tool.name === 'yunxiao_workitems_run')
      const refused = await runTool.execute({ job: 'start' }, {})
      assert.equal(refused.ok, false)
      assert.match(refused.error, /confirmed=true/)
      const statusTool = registered.find(tool => tool.name === 'yunxiao_workitems_status')
      const statusRes = await statusTool.execute({}, {})
      assert.equal(statusRes.ok, true)
      assert.equal(statusRes.organizationId, 'wi-org')

      const cleared = await svc.saveWorkitemSettings({ clearToken: true })
      assert.equal(cleared.ok, true)
      assert.equal(cleared.token.hasToken, false)

      const eligible = await svc.saveWorkitemSettings({ jobs: { finish: { enabled: true, time: '00:00' } } })
      assert.equal(eligible.ok, true)
      assert.equal(eligible.jobs.finish.enabled, true)
      assert.equal(eligible.jobs.finish.lastRunDate, '')
    } finally { dispose?.() }
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('web client registers the same remote methods as typert', () => {
  const source = fs.readFileSync(new URL('../src/client.ts', import.meta.url), 'utf8')
  const match = source.match(/const METHODS = \[([^\]]+)\]/)
  assert.ok(match)
  const clientMethods = match[1].split(',').map(item => item.trim().replace(/^'|'$/g, '')).filter(Boolean)
  assert.deepEqual(clientMethods, TYPERT.invocations.map(item => item.method))
})

test('AI tool switches gate registration, runtime execution, persistence and normalization', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-yunxiao-ai-test-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    assert.deepEqual(normalizeAiToolsState(undefined), { enabled: true, disabled: [] })
    assert.deepEqual(normalizeAiToolsState({ enabled: 'no', disabled: 'x' }), { enabled: true, disabled: [] })
    assert.deepEqual(normalizeAiToolsState({ enabled: false, disabled: ['bogus', 'yunxiao_deploy', 'yunxiao_deploy', 'yunxiao_cancel_pipeline'] }), { enabled: false, disabled: ['yunxiao_deploy', 'yunxiao_cancel_pipeline'] })

    const live = new Map<string, any>()
    let provided: any
    let dispose: (() => void) | undefined
    const makeCtx = () => ({
      tools: { register: (tool: any) => { live.set(tool.name, tool); return () => { live.delete(tool.name) } } },
      get: () => undefined,
      provide: (_key: string, value: any) => { provided = { value } },
      on: (event: string, fn: any) => { if (event === 'dispose') dispose = fn },
    })
    apply(makeCtx() as any)
    try {
      const svc = provided.value
      assert.deepEqual([...live.keys()], [...AI_TOOL_NAMES])
      const initial = await svc.aiToolsSnapshot()
      assert.equal(initial.ok, true)
      assert.equal(initial.enabled, true)
      assert.equal(initial.tools.length, 10)
      assert.ok(initial.tools.every((tool: any) => tool.enabled === true && tool.label && tool.group && typeof tool.hint === 'string'))
      assert.equal(initial.tools.find((tool: any) => tool.name === 'yunxiao_deploy').risk, true)
      const deployTool = live.get('yunxiao_deploy')

      const disabled = await svc.saveAiToolSettings({ tools: { yunxiao_deploy: false, unknown_tool: false } })
      assert.equal(disabled.ok, true)
      assert.equal(disabled.tools.find((tool: any) => tool.name === 'yunxiao_deploy').enabled, false)
      assert.equal(disabled.tools.find((tool: any) => tool.name === 'yunxiao_list_apps').enabled, true)
      assert.equal(live.has('yunxiao_deploy'), false)
      assert.equal(live.size, 9)
      const blocked = await deployTool.execute({}, {})
      assert.equal(blocked.ok, false)
      assert.match(blocked.error, /已停用/)
      const persisted = JSON.parse(fs.readFileSync(stateFile(), 'utf8'))
      assert.deepEqual(persisted.aiTools, { enabled: true, disabled: ['yunxiao_deploy'] })

      const reenabled = await svc.saveAiToolSettings({ tools: { yunxiao_deploy: true } })
      assert.equal(reenabled.tools.find((tool: any) => tool.name === 'yunxiao_deploy').enabled, true)
      assert.equal(live.has('yunxiao_deploy'), true)
      assert.equal(live.size, 10)

      const allOff = await svc.saveAiToolSettings({ enabled: false })
      assert.equal(allOff.ok, true)
      assert.equal(allOff.enabled, false)
      assert.ok(allOff.tools.every((tool: any) => tool.enabled === false))
      assert.equal(live.size, 0)

      const restored = await svc.saveAiToolSettings({ enabled: true })
      assert.equal(restored.enabled, true)
      assert.ok(restored.tools.every((tool: any) => tool.enabled === true))
      assert.equal(live.size, 10)

      const badEnabled = await svc.saveAiToolSettings({ enabled: 'yes' })
      assert.equal(badEnabled.ok, false)
      const badTools = await svc.saveAiToolSettings({ tools: ['yunxiao_deploy'] })
      assert.equal(badTools.ok, false)
      const badValue = await svc.saveAiToolSettings({ tools: { yunxiao_deploy: 'off' } })
      assert.equal(badValue.ok, false)
      assert.equal((await svc.aiToolsSnapshot()).tools.length, 10)

      await svc.saveAiToolSettings({ tools: { yunxiao_deploy: false, yunxiao_cancel_pipeline: false } })
      dispose?.()
      live.clear()
      apply(makeCtx() as any)
      assert.deepEqual([...live.keys()], [...AI_TOOL_NAMES].filter(name => name !== 'yunxiao_deploy' && name !== 'yunxiao_cancel_pipeline'))
      const reloaded = await provided.value.aiToolsSnapshot()
      assert.equal(reloaded.tools.find((tool: any) => tool.name === 'yunxiao_deploy').enabled, false)
      assert.equal(reloaded.tools.find((tool: any) => tool.name === 'yunxiao_list_apps').enabled, true)
    } finally { dispose?.() }
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('AI tool switches degrade to runtime blocking when the host registry returns no disposer', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-yunxiao-ai-nodegrade-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const registered: any[] = []
    let provided: any
    let dispose: (() => void) | undefined
    const ctx = {
      tools: { register: (tool: any) => { registered.push(tool) } },
      get: () => undefined,
      provide: (_key: string, value: any) => { provided = { value } },
      on: (event: string, fn: any) => { if (event === 'dispose') dispose = fn },
    }
    apply(ctx as any)
    try {
      const svc = provided.value
      await svc.saveAiToolSettings({ tools: { yunxiao_deploy: false } })
      assert.equal(registered.length, 10)
      const deployTool = registered.find(tool => tool.name === 'yunxiao_deploy')
      const blocked = await deployTool.execute({ apps: ['a'], envName: '测试', confirmed: true }, {})
      assert.equal(blocked.ok, false)
      assert.match(blocked.error, /已停用/)
      await svc.saveAiToolSettings({ tools: { yunxiao_deploy: true } })
      assert.equal(registered.length, 10)
    } finally { dispose?.() }
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous
    fs.rmSync(home, { recursive: true, force: true })
  }
})
