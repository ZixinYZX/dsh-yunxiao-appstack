# dsh-yunxiao-appstack

云效 AppStack 发布工作台，以标准 DeepSeek Harness（DSH）组合包插件的形式提供：

- **Web 工作台**：在 DSH 侧边栏「云效发布」中勾选应用、选择环境与分支、确认发布，并跟踪流水线、部署单和构建日志。
- **AI 工具**：向模型注册 7 个 `yunxiao_*` 工具，复用同一套宿主服务做只读查询，并在用户明确确认后触发发布、补建部署单或取消流水线。
- **宿主服务**：注册 Cordis 服务 `ctx.yunxiaoAppstack`，附带 Typert manifest，供 Web 客户端通过远程方法调用。

## 插件形态与要求

- 组合包：`package.json` 声明 `dsh.bundle.patch = ./cordis.patch.yml`，安装时向宿主插入 `dsh-yunxiao-appstack` 插件行。
- Web 客户端贡献：声明 `dsh.client.platform = web`，导出 `./client`（`lib/client.js`）挂载侧边栏入口与主面板 `dsh-yunxiao-appstack-workbench`。
- 宿主入口：`./` 导出 `lib/index.js`，声明 `inject = ['tools', 'credentials']`。
- Typert：`./typert` 导出 `lib/typert.host.js`，声明 `yunxiaoAppstack` 服务的 11 个方法。
- 运行要求：DSH `>=0.2.0-rc.2 <0.3.0`，Node `>=20`。`lib/` 为预构建产物，安装后无需额外构建。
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
   - Release 安装包地址：`https://github.com/ZixinYZX/dsh-yunxiao-appstack/releases/download/v0.1.0/dsh-yunxiao-appstack-0.1.0.tgz`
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

## AI 工具

所有工具返回结构化 JSON，错误以 `{ ok: false, error }` 返回，不向对话层抛出异常。

| 工具 | 行为 |
| --- | --- |
| `yunxiao_list_apps` | 只读列出应用及常用次数；`refresh=true` 强制回源刷新应用缓存 |
| `yunxiao_list_envs` | 只读列出所选应用共有的云效环境（环境名、展示名、状态）；发布前用它确定 `envName` |
| `yunxiao_get_runs` | 只读查看运行记录、阶段任务、部署单与已保存日志（默认 20 条，最多 50；可用 `activeOnly` 过滤） |
| `yunxiao_deploy` | 触发一个或多个应用的发布；必须显式传 `confirmed=true`；逐个应用执行并汇总部分失败 |
| `yunxiao_create_deploy_order` | 对未自动建单的运行（`deployAttempt` 为 `failed` / `skipped`）手动补建部署单；必须显式传 `confirmed=true` |
| `yunxiao_get_job_logs` | 只读；传 `runId` + `jobId` 即时拉取任务日志，仅传 `runId` 返回该运行已保存的任务与日志 |
| `yunxiao_cancel_pipeline` | 取消未结束的流水线；必须显式传 `confirmed=true` |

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

## 数据与存储

状态文件位于 `$DSH_HOME/storages/dsh-yunxiao-appstack/state.json`（`DSH_HOME` 未设置时为 `~/.dsh`），采用临时文件写入后重命名的原子写入方式，包含：

- `organizationId`：云效组织 ID。
- `apps` / `appsFetchedAt`：应用列表缓存与刷新时间；缓存永不过期，仅在工作台刷新、`syncNow` 或 `yunxiao_list_apps(refresh=true)` 时回源替换。
- `favorites`：各应用成功启动次数与最近时间。
- `runs`：最近 50 条运行记录，含阶段任务、部署单状态、自动建单/取消尝试状态和已保存日志（单条日志最多 120000 字符）。

## 安全边界

- 令牌永不返回给页面或 AI；`status` 只返回 `hasToken`、掩码和凭据是否可写。
- 发布、取消、补建部署单是两级授权：用户在界面确认后，AI 调用仍需显式传 `confirmed=true`。
- 自动创建部署单、自动取消流水线、自动拉取失败日志跟随发布确认执行，不额外要求交互。
- 写操作不因超时重试：创建部署单前先持久化 `creating`，响应不明确时保留失败状态等待人工核对；取消同一运行只自动尝试一次。
- 云效接口请求超时 60 秒，统一经过 `openapi-rdc.aliyuncs.com` 并携带 `x-yunxiao-token` 请求头。

## 验证

- `npm test`：19 个 Node 内置测试，覆盖发布计划（含按部署环境 `ENV_NAME` 匹配流程与动态环境）、部署单参数、部署提示 / 构建失败识别、环境列表分页、分页与错误脱敏、接口作用域、批量启动部分失败、部署状态机幂等与取消、手动补建部署单（幂等与失败路径）、日志一次采集、宿主工具与凭据注册。
- 已在隔离 DSH profile 验证：插件加载、侧边栏入口、原生页面渲染、无令牌时自动打开设置弹窗、经 DSH 凭据服务保存与掩码回显、保存后刷新、无效令牌返回 401 的界面错误与重试入口。
- 已使用真实有效令牌完成外部写操作验收：发布、创建部署单、取消流水线。

## 文件结构

- `lib/index.js`：DSH Cordis 插件入口，注册 AI 工具、`yunxiaoAppstack` 服务、Typert 远程声明、状态持久化与凭据接入。
- `lib/core.js`：无 DSH 依赖的云效 OpenAPI 客户端与纯规则（发布计划、部署单规格、状态判断、错误描述）。
- `lib/manager.js`：运行状态机、轮询、幂等部署单创建、一次性自动取消与失败日志采集。
- `lib/typert.host.js`：Typert manifest，声明宿主服务与平台方法。
- `lib/client.js`：Web 客户端贡献，原生 React 工作台与交互。
- `cordis.patch.yml`：组合包 patch，安装时插入宿主插件行。
- `test/plugin.test.js`：无网络的回归测试。

## 开发与测试

```powershell
npm test
```