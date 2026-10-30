import { createStoreRuntimeCatalog, ResourceStore } from '@lite-wiki/core'
import { createRuntimeModuleLoader, runtimeApi, runtimeCompilerResourceId } from '@lite-wiki/runtime'
import { runtimeInitializationApi } from '@lite-wiki/runtime/initialization'
import { JSDOM } from 'jsdom'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import { buildLiteWiki } from './lib/build-lite-wiki.ts'

// 覆盖实际交付的 HTML：压缩模块必须能由同一 HTML 中的编译器再次处理。
const build = await buildLiteWiki({ outputFileName: 'lite-wiki.runtime-test.html' })
const dom = new JSDOM(await fs.readFile(build.outputFile, 'utf8'))
const snapshot = dom.window.document.querySelector('script[data-lite-wiki="store"]')?.textContent
assert.ok(snapshot)
const store = ResourceStore.fromSnapshot(JSON.parse(snapshot))
const compilerRecord = store.getResource(runtimeCompilerResourceId)
assert.ok(compilerRecord)
runtimeInitializationApi.clearRuntimeCompiler()
vm.runInThisContext(compilerRecord.content.data, { filename: runtimeCompilerResourceId })
const compiler = runtimeApi.readRuntimeCompiler()
const catalog = createStoreRuntimeCatalog(store)
const refreshBundle = store.listBundles().find((bundle) => bundle.id === '$:/plugins/@lite-wiki/react-refresh-transform')
assert.equal(refreshBundle?.bundleType, 'plugin', 'React 刷新能力作为 Plugin Bundle 发布')
assert.ok(
  refreshBundle?.entries.every((entry) => entry.id.startsWith('$:/plugins/@lite-wiki/react-refresh-transform/')),
)
const transformRecord = catalog.read('$:/plugins/@lite-wiki/react-refresh-transform/transform.js')
assert.ok(transformRecord)
const transformLoader = createRuntimeModuleLoader(catalog, { runtimeCompiler: compiler })
const { instrumentReactRefresh } = (await transformLoader.import(
  transformRecord.id,
)) as unknown as typeof import('@lite-wiki/react-refresh-transform/transform')
const checked: string[] = []
const loader = createRuntimeModuleLoader(catalog, {
  runtimeCompiler: {
    parse: compiler.parse,
    transform(source, options) {
      const compiled = compiler.transform(source, options)
      // 校验 Loader 真正使用的函数包装语法，不执行模块的 DOM 和全局副作用。
      new Function(
        'module',
        'exports',
        'require',
        '__filename',
        '__dirname',
        '__liteWikiImport',
        '__liteWikiMeta',
        compiled,
      )
      checked.push(options.filePath)
      return ''
    },
  },
})
loader.setModuleInstrumentation({
  transform(source, id) {
    if (id.startsWith('$:/dependencies/')) return source
    return instrumentReactRefresh(source, compiler.parse(source, { jsx: true, typescript: true }))
  },
  evaluated() {
    return false
  },
  afterUpdate() {
  },
})
try {
  for (const record of loader.catalog.list()) {
    if (
      ['application/javascript', 'text/javascript', 'text/typescript', 'text/tsx', 'text/jsx'].includes(
        record.content.mimeType,
      )
    ) {
      await loader.import(record.id)
    }
  }
  assert.ok(checked.includes('$:/plugins/@lite-wiki/workspace-ui/components/LayoutSidebar.js'))
  assert.ok(checked.includes('$:/plugins/@lite-wiki/workspace-ui/layout.js'))
  assert.ok(checked.length > 50)
  console.log(`HTML 内嵌编译器、刷新插桩与函数包装测试通过：检查 ${checked.length} 个实际构建模块。`)
} finally {
  await loader.dispose()
  await transformLoader.dispose()
  dom.window.close()
}
