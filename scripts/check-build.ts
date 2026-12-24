// 构建后校验 lib 产物：文件齐全、宿主关键导出可用、客户端包可被 __ModuleLoader__ 加载。
import { access, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'

const PACKAGE = 'dsh-yunxiao-appstack'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const lib = join(root, 'lib')
const HOST_ARTIFACTS = ['core.js', 'manager.js', 'workitems.js', 'workitem-manager.js', 'index.js', 'typert.host.js'] as const
const CLIENT_ARTIFACT = 'client.js'
const EXPECTED_ARTIFACTS = 7

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`[${PACKAGE}] 构建产物校验失败：${message}`)
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function importLib<T>(file: string): Promise<T> {
  return await import(pathToFileURL(join(lib, file)).href) as T
}

interface IndexModule {
  name: string
  inject: string[]
  apply: unknown
  stateFile: unknown
}

interface TypertModule {
  TYPERT: { package: string; invocations: Array<{ method: string }> }
}

interface CoreModule {
  createApi: unknown
  buildReleasePlan: unknown
  buildDeploymentSpec: unknown
  YunxiaoError: unknown
}

interface ManagerModule {
  RunManager: unknown
}

interface WorkitemsModule {
  createProjexApi: unknown
  defaultWorkitemsState: unknown
  normalizeWorkitemsState: unknown
}

interface WorkitemManagerModule {
  WorkitemManager: unknown
}

interface LoadedClient {
  id: string
  factory: (require: (id: string) => unknown) => { inject: string[]; apply: unknown }
}

const files = [...HOST_ARTIFACTS, CLIENT_ARTIFACT]
assert(files.length === EXPECTED_ARTIFACTS, '产物清单数量应为 7')
for (const file of files) {
  assert(await exists(join(lib, file)), `缺少产物 ${file}`)
}

const indexModule = await importLib<IndexModule>('index.js')
assert(indexModule.name === PACKAGE, 'index.js 的 name 不正确')
assert(Array.isArray(indexModule.inject) && indexModule.inject.join(',') === 'tools,credentials', 'index.js 的 inject 不正确')
assert(typeof indexModule.apply === 'function', 'index.js 缺少 apply')
assert(typeof indexModule.stateFile === 'function', 'index.js 缺少 stateFile')

const typertModule = await importLib<TypertModule>('typert.host.js')
assert(typertModule.TYPERT.package === PACKAGE, 'typert.host.js 的 package 不正确')
assert(typertModule.TYPERT.invocations.length === 16, 'typert.host.js 应声明 16 个方法')

const coreModule = await importLib<CoreModule>('core.js')
for (const name of ['createApi', 'buildReleasePlan', 'buildDeploymentSpec', 'YunxiaoError'] as const) {
  assert(typeof coreModule[name] === 'function', `core.js 缺少导出 ${name}`)
}

const managerModule = await importLib<ManagerModule>('manager.js')
assert(typeof managerModule.RunManager === 'function', 'manager.js 缺少 RunManager')

const workitemsModule = await importLib<WorkitemsModule>('workitems.js')
for (const name of ['createProjexApi', 'defaultWorkitemsState', 'normalizeWorkitemsState'] as const) {
  assert(typeof workitemsModule[name] === 'function', `workitems.js 缺少导出 ${name}`)
}

const workitemManagerModule = await importLib<WorkitemManagerModule>('workitem-manager.js')
assert(typeof workitemManagerModule.WorkitemManager === 'function', 'workitem-manager.js 缺少 WorkitemManager')

const clientCode = await readFile(join(lib, CLIENT_ARTIFACT), 'utf8')
assert(clientCode.includes('window.__ModuleLoader__.load'), 'client.js 缺少 __ModuleLoader__ 包装')
const loaded: { value?: LoadedClient } = {}
const sandbox = {
  window: {
    __ModuleLoader__: {
      load(def: LoadedClient) {
        loaded.value = def
      },
    },
  },
}
vm.runInNewContext(clientCode, sandbox)
const clientDef = loaded.value
assert(clientDef !== undefined, 'client.js 未调用 __ModuleLoader__.load')
assert(clientDef.id === PACKAGE, 'client.js 的模块 id 不正确')
const reactStub = {
  createElement: () => null,
  useState: () => [],
  useEffect: () => {},
  useRef: () => ({ current: null }),
  useMemo: (factory: () => unknown) => factory(),
  Fragment: 'fragment',
}
const clientModule = clientDef.factory(() => reactStub)
assert(Array.isArray(clientModule.inject) && clientModule.inject.join(',') === 'remote', 'client.js 的 inject 不正确')
assert(typeof clientModule.apply === 'function', 'client.js 缺少 apply')

console.log(`[${PACKAGE}] 构建产物校验通过（${EXPECTED_ARTIFACTS} 个产物）`)