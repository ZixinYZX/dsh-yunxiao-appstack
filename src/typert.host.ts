import { z } from 'zod'

const PACKAGE = 'dsh-yunxiao-appstack'
const SERVICE = 'yunxiaoAppstack'
const argsCodec = { mode: 'strict', typeSymbol: `${PACKAGE}#Args`, create: () => z.record(z.string(), z.unknown()) }
const resultCodec = { mode: 'strict', typeSymbol: `${PACKAGE}#Result`, create: () => z.record(z.string(), z.unknown()) }
const METHODS = ['status', 'saveSettings', 'listApps', 'listEnvironments', 'getSnapshot', 'syncNow', 'execute', 'getJobLog', 'cancelRun', 'removeRun', 'retryDeployOrder', 'workitemSnapshot', 'saveWorkitemSettings', 'previewTodayWorkitems', 'runWorkitemJob', 'resolveWorkitemStatuses', 'aiToolsSnapshot', 'saveAiToolSettings']
const SUMMARY: Record<string, string> = {
  status: '读取配置状态（令牌仅返回是否已配置与掩码）。',
  saveSettings: '保存组织 ID 与访问令牌；令牌写入 DSH 凭据存储。',
  listApps: '读取 AppStack 应用列表与常用次数。',
  listEnvironments: '读取所选应用共有的云效环境列表。',
  getSnapshot: '读取应用、常用计数和发布运行快照。',
  syncNow: '立即轮询活跃流水线与部署单并返回快照。',
  execute: '批量触发发布流水线（写操作）。',
  getJobLog: '拉取某个流水线任务的日志。',
  cancelRun: '取消运行中的流水线（写操作）。',
  removeRun: '移除已结束的运行历史记录。',
  retryDeployOrder: '对未自动创建部署单的运行手动补建部署单（写操作）。',
  workitemSnapshot: '读取工作项自动流转配置、任务开关与运行快照。',
  saveWorkitemSettings: '保存工作项自动化设置（组织 ID、用户 ID、令牌、开关、时间、补跑策略、状态覆盖）。',
  previewTodayWorkitems: '实时列出今天的工作项及今日流转结果。',
  runWorkitemJob: '立即执行一次工作项流转任务（写操作）。',
  resolveWorkitemStatuses: '强制重新解析各项目工作流状态 ID。',
  aiToolsSnapshot: '读取 AI 工具开关配置与各工具的实际启用状态。',
  saveAiToolSettings: '保存 AI 工具总开关与单个工具的启用/停用开关，即时生效。',
}
const invocation = (method: string) => ({
  id: `${SERVICE}/${method}`, service: SERVICE, namespace: SERVICE, method,
  invocation: { kind: 'direct' },
  parameters: [{ name: 'args', wire: 'args', source: 'json', codec: argsCodec }],
  result: resultCodec,
})
const member = (method: string) => ({
  kind: 'method', name: method, signature: `${method}(args: object): Promise<object>`, summary: SUMMARY[method],
  jsDoc: `/** ${SUMMARY[method]} @returns { ok:true, ... } 或 { ok:false, error } */`,
})

export const TYPERT = {
  package: PACKAGE, face: 'host', schemas: [],
  invocations: METHODS.map(invocation),
  model: {
    services: [{
      key: SERVICE, exportName: 'YunxiaoAppstackService',
      description: '云效 AppStack 发布服务：应用列表、发布触发、部署单自动化、任务日志与取消。',
      summary: '云效 AppStack 发布工作台服务。', tags: [],
      jsDoc: '/** 云效 AppStack 发布工作台服务 (ctx.yunxiaoAppstack)。 */',
      members: METHODS.map(member), types: [],
    }],
    events: [], objects: [],
  },
}

export default TYPERT