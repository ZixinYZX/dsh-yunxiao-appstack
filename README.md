# dsh-yunxiao-appstack

云效工作台，以标准 DeepSeek Harness（DSH）组合包插件的形式提供：

- **Web 工作台**：在 DSH 侧边栏「云效发布」中提供「应用发布 | 任务流转」两个页签。应用发布：勾选应用、选择环境与分支、确认发布，并跟踪流水线、部署单和构建日志；任务流转：按可配置时间自动流转当天工作项、查看今日任务列表与运行记录。
- **AI 工具**：向模型注册 10 个 `yunxiao_*` 工具（可在工作台「AI 工具」中按总开关或单个工具手动开启 / 停用，默认全部开启，停用后立即从模型可见工具中移除），复用同一套宿主服务做只读查询，并在用户明确确认后触发发布、补建部署单、取消流水线或执行工作项流转。
- **宿主服务**：注册 Cordis 服务 `ctx.yunxiaoAppstack`，附带 Typert manifest，供 Web 客户端通过远程方法调用。

## 插件形态与要求

- 组合包：`package.json` 声明 `dsh.bundle.patch = ./cordis.patch.yml`，安装时向宿主插入 `dsh-yunxiao-appstack` 插件行。
- Web 客户端贡献：声明 `dsh.client.platform = web`，导出 `./client`（`lib/client.js`）挂载侧边栏入口与主面板 `dsh-yunxiao-appstack-workbench`。
- 宿主入口：`./` 导出 `lib/index.js`，声明 `inject = ['tools', 'credentials']`。
- Typert：`./typert` 导出 `lib/typert.host.js`，声明 `yunxiaoAppstack` 服务的 18 个方法。
- 运行要求：DSH `>=0.2.0-rc.2`（不限制最高版本，已适配 `0.4.0-rc.1`），Node `^22.19.0 || >=24.0.0`（构建脚本直接以 Node 原生 TypeScript 运行，需 22.19+ 或 24+）。源码为 TypeScript（`src/`），`lib/` 由 `pnpm build` 预构建，安装后无需额外构建。
- 运行载体：界面基于 DSH Web 客户端运行时，同时适用于 DSH 网页端与 DSH 桌面端；移动端页面未验证。

## 安装与卸载

```powershell
# 从 GitHub 安装到指定 profile
dsh plugin --profile web add github:ZixinYZX/dsh-yunxiao-appstack

# 卸载
dsh plugin --profile web remove dsh-yunxiao-appstack
```

安装并重启 DSH 后，侧边栏出现「云效发布」入口。

## 在 DSH 桌面端使用

DSH 桌面端内置完整的 Web 客户端运行时与插件管理器，插件在桌面端的使用方式如下：

1. 打开 DSH 桌面端，点击侧边栏「插件」。
2. 点击「添加插件」，在输入框中填写以下任一来源，然后点击「安装」：
   - GitHub 仓库地址：`https://github.com/ZixinYZX/dsh-yunxiao-appstack`
   - Release 安装包地址：`https://github.com/ZixinYZX/dsh-yunxiao-appstack/releases/download/v0.3.5/dsh-yunxiao-appstack-0.3.5.tgz`
3. 安装完成后点击「立即启用」；按界面提示刷新页面或重启桌面端。
4. 侧边栏出现「云效发布」入口，打开后按下方「配置」填写组织 ID 与访问令牌即可使用。

说明：

- 桌面端插件安装在独立的 `desktop` profile 中，与命令行使用的 `web` profile 互不影响，需要在桌面端重新安装或启用。
- 桌面端运行的 DSH 版本不满足 `engines.dsh` 范围时会拒绝安装。
- 桌面端与网页端共用同一套宿主服务、AI 工具、状态文件和 DSH 凭据存储，数据互通。

## 配置

点击工作台右上角「设置」，填写云效**组织 ID** 和**访问令牌**。首次打开且未配置令牌时，工作台会自动弹出设置窗口。

- 令牌写入 DSH `credentials` 服务（凭据名 `YUNXIAO_ACCESS_TOKEN`），不写入插件状态文件，也不会通过接口回传给页面或 AI。
- DSH 凭据服务不可用时拒绝保存令牌；仅当宿主未提供凭据服务时，才回退读取同名环境变量。
- 组织 ID 保存到状态文件，插件不内置任何组织 ID、令牌或应用名。
- 令牌有误时返回 401 错误，界面提供重试入口；接口报错信息中的令牌会被替换为 `***`。

任务流转使用**独立的一套配置**：在「任务流转」页签点「设置」，填写工作项所属组织的**组织 ID**、**用户 ID** 和**访问令牌**。

- 令牌写入 DSH 凭据服务（凭据名 `YUNXIAO_WORKITEM_ACCESS_TOKEN`），与「应用发布」的 `YUNXIAO_ACCESS_TOKEN` 互不影响，不写入状态文件，也不会通过接口回传给页面或 AI。
- 组织 ID、用户 ID、补跑策略、状态 ID 覆盖和运行记录保存在状态文件的 `workitems` 字段。
- 状态 ID 按项目工作流动态解析（`ListWorkitemTypes` + `GetWorkitemWorkflow`）；解析不到时回退默认值 `100005 / 100010 / 100014`，也可在设置里手动覆盖。

## 工作台功能

### 应用选择与发布

- 全部 / 常用两个标签页，支持按服务名搜索、多选应用。
- 「常用」按本插件成功触发发布的次数排序，只统计成功启动的发布。
- 勾选应用后，按所选应用实际环境列表（云效 `ListEnvironments`）动态加载，取所有所选应用共有的环境供选择；未选择应用时不显示环境。
- 发布分支可手动填写覆盖；留空时按环境名映射默认分支：`测试/test → test`、`开发/dev → dev`、`UAT/uat → master`、`生产/prod → master`；未命中映射时使用发布流程配置里的默认分支。
- 点击「发布选中应用」先弹出确认框，核对应用、目标环境和实际生效分支后才调用云效接口。发布是真实写操作。
- 每个应用按发布流程的部署环境（`ENV_NAME`）或流程名称匹配目标环境的第一个发布流程；找不到流程的应用会被跳过并回报，不会回退到其他环境。
- 批量发布逐个应用执行，单个应用失败不影响其余应用，结果汇总返回部分失败信息。

### 流水线跟踪

- 工作台每 3.5 秒自动同步一次快照（仅在已配置令牌时）；宿主发布管理器每 8 秒轮询一次活跃运行。
- 自动更新运行状态与阶段任务列表，支持在列表或详情中手动「同步状态」。
- 发布动态列表展示应用、环境、分支、运行状态、任务胶囊、部署单状态；可展开详情查看全部任务与日志。

### 部署单自动化

- 检测到 AppStack 部署任务出现「请点击上方链接创建部署单」提示时，按该任务参数与环境最新编排版本（`revision.sha`）自动生成并创建部署单（类型 `Deploy`，开启 `deploymentChangedCheck`）。
- 部署单参数来源：任务公共参数（namespace、function、CPU/内存限制与请求、replicas、nacosNamespace）、`javaOps → JAVA_OPTS`、环境占位符、`IMAGE_LIST` 镜像地址、`CUSTOM_PARAMS` 自定义参数。
- 每个运行只尝试自动创建一次；创建前先持久化 `creating` 状态，接口响应不明确时保留失败状态等待人工核对，不盲目重试。
- 未检测到提示或创建失败时标记为 `skipped` / `failed`，可在运行卡片或详情中点击「补建部署单」手动重试（需二次确认）；重新读取该运行的 AppStack 部署任务参数并创建一张部署单，已创建成功或正在创建中的运行不会重复建单。
- 部署单到达终态（成功 / 失败 / 取消）后，若流水线尚未结束，自动取消一次流水线；失败会记录错误并允许手动取消。

### 日志与失败排查

- 构建阶段失败时（阶段名匹配 构建 / build / 编译 / compile），自动拉取失败构建任务的日志；每个运行只采集一次。
- 所有运行均可在详情中查看阶段任务，并点击「拉取日志」手动拉取任意任务日志。
- 失败运行已有日志时，详情底部出现「问问 AI」：自动整理应用、环境、分支、流程、任务、错误与日志（单条日志截断到 6000 字符、总计 12000 字符），新建 DSH 会话并把提示词放入编辑区草稿（不自动发送），用户确认修改后再发送。

### 取消与历史

- 活跃运行不能删除，但可发起「取消流水线」（需确认）；取消请求未获云效确认时提示到云效核对，不重复提交。
- 已结束（流水线终态且部署单终态或不存在）的运行可移除记录。
- 最多保留最近 50 条运行记录。

### 任务流转

工作台顶部页签「任务流转」（与「应用发布」并列，侧边栏入口不变）。

- **两个自动任务**：各自独立开关、各自 `HH:mm` 执行时间（默认 `09:00` / `18:00`，固定按北京时间计算）。
  - 「待处理 → 处理中」：遍历组织全部项目，把负责人为配置的用户、计划开始时间为今天、状态为「待处理」的工作项改为「处理中」，并 GET 回查终态。
  - 「处理中 → 已完成 + 登记工时」：对同样口径下状态为「处理中」的工作项登记实际工时（`actualTime` = 预计工时、`gmtStart` = 今天 09:00:00、`gmtEnd` = 当前时间、`workType` = 后端；当天已有相同时长记录时跳过重复登记），再改为「已完成」并回查终态。预计工时缺失或无效的项记失败，不写工时不改状态。
- **补跑策略**：`不补跑`（只到点后 2 分钟宽限内触发）/ `当天补跑`（默认，当天内补跑一次）/ `限时补跑`（计划时间后 N 小时内，N 可配 0.5–24 小时）。多个错过的任务按计划时间先后补跑；开启开关或修改时间时若今天的计划时间已过，同样按当前补跑策略处理；当天执行过（含部分失败、中断）不再自动重跑。
- **节假日**：仅跳过中国法定节假日（timor.cn → timor.tech，接口全失败按非节假日继续）；普通周末、调休上班日照常处理；手动「立即执行」不做节假日判断。
- **今日任务列表**：口径为负责人 = 配置的 userId、计划开始时间 = 今天，跨全部项目、全部状态；显示项目、任务、当前状态、计划开始时间、预计工时与今日流转结果；顶部计数可筛选（全部 / 待处理 / 处理中 / 已完成 / 异常）；打开页签时读取（60 秒内复用缓存，各项目并发查询），点「刷新」强制回源，不轮询。
- **运行记录**：展示每次执行（定时 / 补跑 / 手动）的结果、成功 / 失败 / 校验失败计数、跳过原因和逐项明细。
- **立即执行**：「自动任务」每行提供「立即执行」，需在确认框中确认；手动执行不改变下次自动执行时间。
- **设置**：组织 ID、用户 ID、工作项访问令牌（掩码回显 / 清除）、补跑策略、状态 ID 覆盖、重新解析状态 ID。

## AI 工具

所有工具返回结构化 JSON，错误以 `{ ok: false, error }` 返回，不向对话层抛出异常。

### 开启与停用开关

「应用发布」与「任务流转」页签右上角的「AI 工具」按钮打开开关面板，修改即时生效并写入状态文件：

- **总开关**：一键停用或恢复全部 `yunxiao_*` 工具；重新开启时恢复各工具原有设置。
- **单工具开关**：按「应用发布 / 任务流转」分组列出 10 个工具，写操作工具带「写操作」标记；总开关关闭时单工具开关锁定。
- **生效方式**：停用的工具从 `ctx.tools` 注销，模型侧不再收到该工具声明也无法调用；宿主注册表未返回注销函数时，工具保留注册但执行入口会返回「已停用」错误。停用不影响工作台界面、定时任务流转与宿主 RPC 服务。

| 工具 | 行为 |
| --- | --- |
| `yunxiao_list_apps` | 只读列出应用及常用次数；`refresh=true` 强制回源刷新应用缓存 |
| `yunxiao_list_envs` | 只读列出所选应用共有的云效环境（环境名、展示名、状态）；发布前用它确定 `envName` |
| `yunxiao_get_runs` | 只读查看运行记录、阶段任务、部署单与已保存日志（默认 20 条，最多 50；可用 `activeOnly` 过滤） |
| `yunxiao_deploy` | 触发一个或多个应用的发布；必须显式传 `confirmed=true`；逐个应用执行并汇总部分失败 |
| `yunxiao_create_deploy_order` | 对未自动建单的运行（`deployAttempt` 为 `failed` / `skipped`）手动补建部署单；必须显式传 `confirmed=true` |
| `yunxiao_get_job_logs` | 只读；传 `runId` + `jobId` 即时拉取任务日志，仅传 `runId` 返回该运行已保存的任务与日志 |
| `yunxiao_cancel_pipeline` | 取消未结束的流水线；必须显式传 `confirmed=true` |
| `yunxiao_workitems_status` | 只读；读取任务流转配置状态、两个自动任务的开关 / 时间 / 下次执行时间，以及最近 10 条运行记录（不返回令牌） |
| `yunxiao_workitems_today` | 只读；实时列出今天的工作项（负责人为配置的 userId、计划开始时间为今天，跨全部项目）及今日流转结果 |
| `yunxiao_workitems_run` | 立即执行一次工作项流转（`job: start / finish`）；写操作，会修改云效工作项状态并登记工时，必须显式传 `confirmed=true` |

## 宿主服务（`ctx.yunxiaoAppstack`）

| 方法 | 说明 |
| --- | --- |
| `status` | 读取配置状态（是否已配置令牌及掩码、组织 ID、刷新时间、活跃运行数） |
| `saveSettings` | 保存组织 ID 与访问令牌（令牌写入 DSH 凭据存储），支持清除令牌 |
| `listApps` | 读取应用列表与常用次数，`refresh`/`force` 强制回源 |
| `listEnvironments` | 读取所选应用共有的环境列表 |
| `getSnapshot` | 读取应用、常用计数和发布运行快照 |
| `syncNow` | 立即轮询活跃流水线与部署单并返回快照 |
| `execute` | 批量触发发布流水线（写操作） |
| `getJobLog` | 拉取某个流水线任务的日志 |
| `cancelRun` | 取消运行中的流水线（写操作） |
| `removeRun` | 移除已结束的运行记录 |
| `retryDeployOrder` | 对未自动建单的运行手动补建部署单（写操作） |
| `workitemSnapshot` | 读取任务流转配置状态、两个自动任务（开关、时间、下次执行时间、最近状态）、补跑策略、状态解析摘要和运行记录快照 |
| `saveWorkitemSettings` | 保存任务流转设置（组织 ID、用户 ID、令牌、开关、时间、补跑策略、状态覆盖），令牌写入 DSH 凭据存储 |
| `previewTodayWorkitems` | 实时拉取今日任务列表及今日流转结果 |
| `runWorkitemJob` | 立即执行一次任务流转（`start` / `finish`，写操作） |
| `resolveWorkitemStatuses` | 强制重新解析各项目工作流的 TODO / IN_PROGRESS / DONE 状态 ID |
| `aiToolsSnapshot` | 读取 AI 工具总开关、各工具分组 / 标签 / 风险标记与当前是否生效 |
| `saveAiToolSettings` | 保存总开关（`enabled`）或单个工具开关（`tools` 增量映射，未知工具名忽略），持久化并即时同步注册 |

## 数据与存储

状态文件位于 `$DSH_HOME/storages/dsh-yunxiao-appstack/state.json`（`DSH_HOME` 未设置时为 `~/.dsh`），采用临时文件写入后重命名的原子写入方式，包含：

- `organizationId`：云效组织 ID。
- `apps` / `appsFetchedAt`：应用列表缓存与刷新时间；缓存永不过期，仅在工作台刷新、`syncNow` 或 `yunxiao_list_apps(refresh=true)` 时回源替换。
- `favorites`：各应用成功启动次数与最近时间。
- `runs`：最近 50 条运行记录，含阶段任务、部署单状态、自动建单/取消尝试状态和已保存日志（单条日志最多 120000 字符）。
- `aiTools`：AI 工具开关，`{ enabled, disabled }`；`enabled` 为总开关（默认 `true`），`disabled` 为被停用的工具名数组（默认空），两者都为默认时 10 个工具全部开启；老状态文件缺少该字段时按默认值补齐，后续新增工具默认开启。
- `workitems`：任务流转独立配置与数据：
  - `organizationId` / `userId`：工作项所属组织与用户，独立于 AppStack 的 `organizationId`。
  - `jobs.start` / `jobs.finish`：各自的 `enabled`、`time`（`HH:mm`）、`lastRunDate`、`lastStatus`。
  - `catchUp`：`{ mode: off | sameDay | window, windowHours }`。
  - `statusOverrides`：`TODO` / `IN_PROGRESS` / `DONE` 手动状态 ID 覆盖（可空）。
  - `statusCache`：按项目 + 工作项类型缓存的工作流状态映射（24 小时有效，可强制刷新）。
  - `runs`：最近 30 条任务流转运行记录，含触发方式（定时 / 补跑 / 手动）、计数、逐项结果与失败原因。

## 安全边界

- 令牌永不返回给页面或 AI；`status` 只返回 `hasToken`、掩码和凭据是否可写。
- 发布、取消、补建部署单是两级授权：用户在界面确认后，AI 调用仍需显式传 `confirmed=true`。
- 自动创建部署单、自动取消流水线、自动拉取失败日志跟随发布确认执行，不额外要求交互。
- 写操作不因超时重试：创建部署单前先持久化 `creating`，响应不明确时保留失败状态等待人工核对；取消同一运行只自动尝试一次。
- 云效接口请求超时 60 秒，统一经过 `openapi-rdc.aliyuncs.com` 并携带 `x-yunxiao-token` 请求头。
- 任务流转使用独立凭据 `YUNXIAO_WORKITEM_ACCESS_TOKEN` 与独立的组织 ID / 用户 ID，与 AppStack 发布配置互不影响；令牌只写 DSH 凭据存储，错误信息里的令牌替换为 `***`。
- 计划任务在任何云效写操作前先持久化 `lastRunDate` 与 `running` 状态；进程重启发现 `running` 只标记 `interrupted`，当天不自动重跑；手动执行不修改 `lastRunDate`，AI 工具执行必须传 `confirmed=true`。
- 工时登记前先查当天记录判重；「预计工时」缺失或无效时该项记失败，不写工时不改状态；改状态后 GET 回查终态。

## 验证

- `pnpm test`：55 个 Node 内置测试（构建后通过 tsx 运行 `test/*.test.ts`，含 TypeScript 门禁），覆盖发布计划（含按部署环境 `ENV_NAME` 匹配流程与动态环境）、部署单参数、部署提示 / 构建失败识别、环境列表分页、分页与错误脱敏、接口作用域、批量启动部分失败、部署状态机幂等与取消、手动补建部署单（幂等与失败路径）、日志一次采集、宿主工具与凭据注册；以及任务流转的 Projex 接口、状态 / 字段 / 工时 / 节假日规则、调度与补跑规则、执行器幂等与失败隔离、今日任务合并 / 缓存 / 并发查询、宿主隔离凭据与工具确认、AI 工具开关（默认值、归一化、单工具 / 总开关、注销与重启恢复、无 disposer 宿主降级、持久化）、客户端与 Typert 方法同步。
- 已在隔离 DSH profile 验证：插件加载、侧边栏入口、原生页面渲染、无令牌时自动打开设置弹窗、经 DSH 凭据服务保存与掩码回显、保存后刷新、无效令牌返回 401 的界面错误与重试入口。
- 已使用真实有效令牌完成外部写操作验收：发布、创建部署单、取消流水线。
- 任务流转待使用目标组织的组织 ID / 用户 ID / 令牌完成界面验收：设置与掩码回显、状态 ID 动态解析、今日任务列表、到点自动执行、补跑与手动执行、运行记录。

## 文件结构

- `src/index.ts`：DSH Cordis 插件入口，注册 AI 工具、`yunxiaoAppstack` 服务、Typert 远程声明、状态持久化与凭据接入。
- `src/core.ts`：无 DSH 依赖的云效 OpenAPI 客户端与纯规则（发布计划、部署单规格、状态判断、错误描述）。
- `src/manager.ts`：运行状态机、轮询、幂等部署单创建、一次性自动取消与失败日志采集。
- `src/workitems.ts`：无 DSH 依赖的 Projex OpenAPI 客户端与任务流转纯规则（状态解析、字段/工时/节假日、时间与补跑、state 归一化）。
- `src/workitem-manager.ts`：任务流转执行器、状态缓存解析、30 秒巡检调度与今日任务合并。
- `src/typert.host.ts`：Typert manifest，声明宿主服务与平台方法。
- `src/client.ts`：Web 客户端贡献，原生 React 工作台与交互（应用发布 / 任务流转）。
- `src/types.ts`：宿主与客户端共用的数据结构类型。
- `lib/`：构建产物（宿主 ESM 模块 + 浏览器端 `client.js`），由 `scripts/build.ts` 从 `src/` 生成；发布包只带 `lib/`。
- `scripts/build.ts`：esbuild 构建脚本，宿主逐文件转译，客户端打包为 `window.__ModuleLoader__.load` 包装的浏览器包。
- `scripts/check-build.ts`：构建后校验 7 个产物齐全、宿主关键导出与客户端 `__ModuleLoader__` 包装可被加载。
- `cordis.patch.yml`：组合包 patch，安装时插入宿主插件行。
- `test/plugin.test.ts`、`test/workitems.test.ts`、`test/workitem-schedule.test.ts`、`test/workitem-manager.test.ts`：无网络的回归测试。
- `test/typescript.test.ts`：TypeScript 门禁（禁止 `any` / `@ts-*` / JavaScript 源码，校验 tsconfig 严格项、Node 版本范围与构建前置 typecheck）。

## 开发与测试

```powershell
pnpm install
pnpm typecheck   # tsc --noEmit
pnpm build       # 类型检查 + 从 src 生成 lib + 校验 7 个构建产物
pnpm test        # 构建后运行 test/*.test.ts
```
