// 统一从 src 生成可发布的 lib，避免运行产物成为手工维护入口。
// 先在同级暂存目录完成构建，成功后再替换，避免失败时破坏可安装产物。
import { randomUUID } from 'node:crypto'
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const PACKAGE = 'dsh-yunxiao-appstack'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourceDirectory = join(root, 'src')
const outputDirectory = join(root, 'lib')
const stagingDirectory = join(root, `.dsh-yunxiao-appstack-build-${randomUUID()}`)
const backupDirectory = join(root, `.dsh-yunxiao-appstack-build-backup-${randomUUID()}`)

// types.ts 只有类型，没有运行时代码；客户端单独打包，不进宿主目录。
const HOST_ENTRIES = ['core.ts', 'manager.ts', 'workitems.ts', 'workitem-manager.ts', 'index.ts', 'typert.host.ts']
const CLIENT_ENTRY = 'client.ts'

let previousOutputMoved = false
let published = false

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

try {
  await mkdir(stagingDirectory, { recursive: true })

  await build({
    entryPoints: HOST_ENTRIES.map(file => join(sourceDirectory, file)),
    outdir: stagingDirectory,
    outbase: sourceDirectory,
    bundle: false,
    format: 'esm',
    platform: 'node',
    target: 'node20',
  })

  const clientBundle = await build({
    entryPoints: [join(sourceDirectory, CLIENT_ENTRY)],
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    external: ['react'],
    write: false,
    minify: true,
    keepNames: true,
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const clientOutput = clientBundle.outputFiles?.[0]
  if (clientOutput === undefined) throw new Error('esbuild 未返回客户端产物')
  await writeFile(join(stagingDirectory, 'client.js'), `window.__ModuleLoader__.load({
  id: ${JSON.stringify(PACKAGE)},
  factory: function(require) {
    var module = { exports: {} };
    var exports = module.exports;
    ${clientOutput.text}
    return module.exports;
  }
});
`, 'utf8')

  if (await exists(outputDirectory)) {
    await rename(outputDirectory, backupDirectory)
    previousOutputMoved = true
  }
  try {
    await rename(stagingDirectory, outputDirectory)
    published = true
  } catch (error) {
    if (previousOutputMoved) await rename(backupDirectory, outputDirectory)
    throw error
  }
  if (published && previousOutputMoved) await rm(backupDirectory, { recursive: true, force: true })
} finally {
  await rm(stagingDirectory, { recursive: true, force: true })
  if (published && previousOutputMoved && await exists(backupDirectory)) {
    await rm(backupDirectory, { recursive: true, force: true })
  }
}

console.log(`[${PACKAGE}] 已从 src 生成 Host 与客户端发布产物`)