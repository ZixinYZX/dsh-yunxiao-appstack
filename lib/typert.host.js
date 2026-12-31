import { z } from "zod";
const PACKAGE = "dsh-yunxiao-appstack";
const SERVICE = "yunxiaoAppstack";
const argsCodec = { mode: "strict", typeSymbol: `${PACKAGE}#Args`, create: () => z.record(z.string(), z.unknown()) };
const resultCodec = { mode: "strict", typeSymbol: `${PACKAGE}#Result`, create: () => z.record(z.string(), z.unknown()) };
const METHODS = ["status", "saveSettings", "listApps", "listEnvironments", "getSnapshot", "syncNow", "execute", "getJobLog", "cancelRun", "removeRun", "retryDeployOrder", "workitemSnapshot", "saveWorkitemSettings", "previewTodayWorkitems", "runWorkitemJob", "resolveWorkitemStatuses", "aiToolsSnapshot", "saveAiToolSettings"];
const SUMMARY = {
  status: "\u8BFB\u53D6\u914D\u7F6E\u72B6\u6001\uFF08\u4EE4\u724C\u4EC5\u8FD4\u56DE\u662F\u5426\u5DF2\u914D\u7F6E\u4E0E\u63A9\u7801\uFF09\u3002",
  saveSettings: "\u4FDD\u5B58\u7EC4\u7EC7 ID \u4E0E\u8BBF\u95EE\u4EE4\u724C\uFF1B\u4EE4\u724C\u5199\u5165 DSH \u51ED\u636E\u5B58\u50A8\u3002",
  listApps: "\u8BFB\u53D6 AppStack \u5E94\u7528\u5217\u8868\u4E0E\u5E38\u7528\u6B21\u6570\u3002",
  listEnvironments: "\u8BFB\u53D6\u6240\u9009\u5E94\u7528\u5171\u6709\u7684\u4E91\u6548\u73AF\u5883\u5217\u8868\u3002",
  getSnapshot: "\u8BFB\u53D6\u5E94\u7528\u3001\u5E38\u7528\u8BA1\u6570\u548C\u53D1\u5E03\u8FD0\u884C\u5FEB\u7167\u3002",
  syncNow: "\u7ACB\u5373\u8F6E\u8BE2\u6D3B\u8DC3\u6D41\u6C34\u7EBF\u4E0E\u90E8\u7F72\u5355\u5E76\u8FD4\u56DE\u5FEB\u7167\u3002",
  execute: "\u6279\u91CF\u89E6\u53D1\u53D1\u5E03\u6D41\u6C34\u7EBF\uFF08\u5199\u64CD\u4F5C\uFF09\u3002",
  getJobLog: "\u62C9\u53D6\u67D0\u4E2A\u6D41\u6C34\u7EBF\u4EFB\u52A1\u7684\u65E5\u5FD7\u3002",
  cancelRun: "\u53D6\u6D88\u8FD0\u884C\u4E2D\u7684\u6D41\u6C34\u7EBF\uFF08\u5199\u64CD\u4F5C\uFF09\u3002",
  removeRun: "\u79FB\u9664\u5DF2\u7ED3\u675F\u7684\u8FD0\u884C\u5386\u53F2\u8BB0\u5F55\u3002",
  retryDeployOrder: "\u5BF9\u672A\u81EA\u52A8\u521B\u5EFA\u90E8\u7F72\u5355\u7684\u8FD0\u884C\u624B\u52A8\u8865\u5EFA\u90E8\u7F72\u5355\uFF08\u5199\u64CD\u4F5C\uFF09\u3002",
  workitemSnapshot: "\u8BFB\u53D6\u5DE5\u4F5C\u9879\u81EA\u52A8\u6D41\u8F6C\u914D\u7F6E\u3001\u4EFB\u52A1\u5F00\u5173\u4E0E\u8FD0\u884C\u5FEB\u7167\u3002",
  saveWorkitemSettings: "\u4FDD\u5B58\u5DE5\u4F5C\u9879\u81EA\u52A8\u5316\u8BBE\u7F6E\uFF08\u7EC4\u7EC7 ID\u3001\u7528\u6237 ID\u3001\u4EE4\u724C\u3001\u5F00\u5173\u3001\u65F6\u95F4\u3001\u8865\u8DD1\u7B56\u7565\u3001\u72B6\u6001\u8986\u76D6\uFF09\u3002",
  previewTodayWorkitems: "\u5B9E\u65F6\u5217\u51FA\u4ECA\u5929\u7684\u5DE5\u4F5C\u9879\u53CA\u4ECA\u65E5\u6D41\u8F6C\u7ED3\u679C\u3002",
  runWorkitemJob: "\u7ACB\u5373\u6267\u884C\u4E00\u6B21\u5DE5\u4F5C\u9879\u6D41\u8F6C\u4EFB\u52A1\uFF08\u5199\u64CD\u4F5C\uFF09\u3002",
  resolveWorkitemStatuses: "\u5F3A\u5236\u91CD\u65B0\u89E3\u6790\u5404\u9879\u76EE\u5DE5\u4F5C\u6D41\u72B6\u6001 ID\u3002",
  aiToolsSnapshot: "\u8BFB\u53D6 AI \u5DE5\u5177\u5F00\u5173\u914D\u7F6E\u4E0E\u5404\u5DE5\u5177\u7684\u5B9E\u9645\u542F\u7528\u72B6\u6001\u3002",
  saveAiToolSettings: "\u4FDD\u5B58 AI \u5DE5\u5177\u603B\u5F00\u5173\u4E0E\u5355\u4E2A\u5DE5\u5177\u7684\u542F\u7528/\u505C\u7528\u5F00\u5173\uFF0C\u5373\u65F6\u751F\u6548\u3002"
};
const invocation = (method) => ({
  id: `${SERVICE}/${method}`,
  service: SERVICE,
  namespace: SERVICE,
  method,
  invocation: { kind: "direct" },
  parameters: [{ name: "args", wire: "args", source: "json", codec: argsCodec }],
  result: resultCodec
});
const member = (method) => ({
  kind: "method",
  name: method,
  signature: `${method}(args: object): Promise<object>`,
  summary: SUMMARY[method],
  jsDoc: `/** ${SUMMARY[method]} @returns { ok:true, ... } \u6216 { ok:false, error } */`
});
const TYPERT = {
  package: PACKAGE,
  face: "host",
  schemas: [],
  invocations: METHODS.map(invocation),
  model: {
    services: [{
      key: SERVICE,
      exportName: "YunxiaoAppstackService",
      description: "\u4E91\u6548 AppStack \u53D1\u5E03\u670D\u52A1\uFF1A\u5E94\u7528\u5217\u8868\u3001\u53D1\u5E03\u89E6\u53D1\u3001\u90E8\u7F72\u5355\u81EA\u52A8\u5316\u3001\u4EFB\u52A1\u65E5\u5FD7\u4E0E\u53D6\u6D88\u3002",
      summary: "\u4E91\u6548 AppStack \u53D1\u5E03\u5DE5\u4F5C\u53F0\u670D\u52A1\u3002",
      tags: [],
      jsDoc: "/** \u4E91\u6548 AppStack \u53D1\u5E03\u5DE5\u4F5C\u53F0\u670D\u52A1 (ctx.yunxiaoAppstack)\u3002 */",
      members: METHODS.map(member),
      types: []
    }],
    events: [],
    objects: []
  }
};
var typert_host_default = TYPERT;
export {
  TYPERT,
  typert_host_default as default
};
