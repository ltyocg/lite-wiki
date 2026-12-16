import { flattenStoreItems, isPluginResourceBundle, isResourceBundle, ResourceStore } from '@lite-wiki/core'
import {
  createRecordCatalogFrom,
  isJavaScriptMimeType,
  iterateModuleRequests,
  resolveModuleResourceId
} from '@lite-wiki/runtime'
import { JSDOM } from 'jsdom'
import { randomUUID } from 'node:crypto'
import { readFile, unlink } from 'node:fs/promises'
import { buildLiteWiki, type LiteWikiBuildOptions } from './build-lite-wiki.ts'

/** 只读取产物；统计物理资源（包括覆盖和只读版本），不把别名重复计数。 */
export function inspectBuiltArtifact(html: string) {
  const { window } = new JSDOM(html)
  try {
    const { document } = window
    const readScript = (kind: string) => {
      const script = document.querySelector(`script[data-lite-wiki="${kind}"]`)
      if (!script?.textContent) throw new Error(`Missing HTML script: ${kind}`)
      return script.textContent
    }
    const bootstrap = readScript('bootstrap')
    const store = ResourceStore.fromSnapshot(JSON.parse(readScript('store')))
    const items = store.exportItems()
    const resources = flattenStoreItems(items)
    const bundles = items.filter(isResourceBundle)
    const catalog = createRecordCatalogFrom(resources, bundles)
    const aliases = new Map(bundles.flatMap(({ moduleAliases }) => Object.entries(moduleAliases ?? {})))
    const bytes = {
      html: Buffer.byteLength(html, 'utf8'),
      boot: Buffer.byteLength(bootstrap, 'utf8'),
      compiler: 0,
      contentCompiler: 0,
      workerExecutor: 0,
      otherCore: 0,
      plugins: 0,
      dependencies: 0
    }
    for (const { id, content } of resources) {
      const group =
        id === '$:/core/platform/compiler.js'
          ? 'compiler'
          : id.startsWith('$:/plugins/@lite-wiki/content-compiler/')
            ? 'contentCompiler'
            : id.startsWith('$:/plugins/@lite-wiki/worker-executor/')
              ? 'workerExecutor'
              : id.startsWith('$:/core/')
                ? 'otherCore'
                : id.startsWith('$:/plugins/')
                  ? 'plugins'
                  : id.startsWith('$:/dependencies/')
                    ? 'dependencies'
                    : undefined
      if (group) bytes[group] += Buffer.byteLength(content.data, 'utf8')
    }

    const ids = new Set(resources.map(({ id }) => id))
    const plugins = bundles.filter(isPluginResourceBundle).map(({ manifest }) => manifest)
    // 测试失败时可从指定入口追踪实际产物引用，不从源码或别名名称猜测打包归属。
    function traceImport(entry: string, target: string): readonly string[] | undefined {
      const visited = new Set<string>()
      function visit(id: string): string[] | undefined {
        if (id === target) return [id]
        if (visited.has(id)) return
        visited.add(id)
        const record = catalog.read(id)
        if (!record || !isJavaScriptMimeType(record.content.mimeType)) return
        for (const { specifier, attributes } of iterateModuleRequests(record.content.data)) {
          const resolved = resolveModuleResourceId(catalog, id, specifier, attributes?.type !== undefined)
          if (!resolved) continue
          const rest = visit(resolved)
          if (rest) return [id, ...rest]
        }
      }
      return visit(entry)
    }

    return { aliases, bootstrap, bytes, ids, items, plugins, resources, store, traceImport }
  } finally {
    window.close()
  }
}

export async function withBuiltArtifact<T>(
  label: string,
  options: Omit<LiteWikiBuildOptions, 'outputFileName'>,
  run: (html: string) => T | Promise<T>
): Promise<T> {
  const file = await buildLiteWiki({ ...options, outputFileName: `${label}-${randomUUID()}.html` })
  try {
    return await run(await readFile(file, 'utf8'))
  } finally {
    await unlink(file)
  }
}
