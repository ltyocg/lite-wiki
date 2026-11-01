import { createRecordCatalog, createRuntimeModuleLoader, type ModuleResource, runtimeApi } from '@lite-wiki/runtime'
import { JSDOM } from 'jsdom'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildResourceComponents } from '../packages/plugin-cli/src/build/resources.ts'
import { cssModuleRuntime, installCssModuleRuntime } from '../plugins/css-modules/src/runtime-css-module.ts'
import '../packages/core/src/compiler.ts'

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lite-wiki-css-hot-'))
const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>')
// jsdom 缺少 adoptedStyleSheets；提供可读写的桩，使样式表挂载状态可以被断言。
const adoptedStyleSheets: CSSStyleSheet[] = []
Object.defineProperty(dom.window.document, 'adoptedStyleSheets', {
  configurable: true,
  get: () => adoptedStyleSheets,
  set: (sheets: readonly CSSStyleSheet[]) => {
    adoptedStyleSheets.length = 0
    adoptedStyleSheets.push(...sheets)
  }
})
const descriptors = new Map<string, PropertyDescriptor | undefined>()
for (const name of ['document', 'CSSStyleSheet']) {
  descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  Object.defineProperty(globalThis, name, { configurable: true, value: Reflect.get(dom.window, name) })
}
const adoptedRuleText = () =>
  dom.window.document.adoptedStyleSheets.map((sheet) => sheet.cssRules[0]?.cssText ?? '').join('\n')
const cssController = new AbortController()
installCssModuleRuntime(cssController.signal)
try {
  const cssFile = path.join(directory, 'Button.module.css')
  await fs.writeFile(cssFile, '.root { color: red }', 'utf8')
  const prefix = '$:/plugins/css-hot-fixture/'
  const entries = await buildResourceComponents([cssFile], directory, new Map([['.css', 'text/css']]), {
    preserveSource: true,
    pathMapper: (relative) => prefix + relative
  })
  const records: ModuleResource[] = entries.map((entry) => ({
    id: entry.path,
    content: { mimeType: entry.type, data: entry.data }
  }))
  const source = records.find((record) => record.content.mimeType === 'text/css')!
  const entry = {
    id: prefix + 'entry.ts',
    content: {
      mimeType: 'text/typescript',
      data: "import classes from './Button.module.css'; export default classes.root"
    }
  }
  records.push(entry)
  const loader = createRuntimeModuleLoader(createRecordCatalog(records), {
    runtimeCompiler: runtimeApi.readRuntimeCompiler()
  })
  try {
    const initial = await loader.import(entry.id)
    assert.equal(typeof initial.default, 'string')
    assert.match(adoptedRuleText(), /red/)
    const next = records.map((record) =>
      record.id === source.id
        ? {
            ...record,
            content: { mimeType: 'text/css', data: '.root { color: blue }' }
          }
        : record
    )
    const update = await loader.update(createRecordCatalog(next))
    assert.ok(update.invalidated.includes(entry.id), '源码模式 CSS 导入通过生成的 JS 模块连接到原始文本')
    assert.match(adoptedRuleText(), /blue/)
    assert.equal(dom.window.document.adoptedStyleSheets.length, 1)
    await assert.rejects(
      loader.update(createRecordCatalog(next.filter((record) => record.id !== source.id))),
      /not found/
    )
    assert.equal(dom.window.document.adoptedStyleSheets.length, 0)
    await loader.update(createRecordCatalog(next))
    assert.match(adoptedRuleText(), /blue/)
    cssModuleRuntime.removeModule(source.id)
    assert.equal(dom.window.document.adoptedStyleSheets.length, 0)
  } finally {
    await loader.dispose()
  }
  console.log('真实生成的 CSS Module 的依赖追踪、样式替换、删除修复和资源回收测试通过。')
} finally {
  cssController.abort()
  dom.window.close()
  for (const [name, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else Reflect.deleteProperty(globalThis, name)
  }
  const resolved = path.resolve(directory)
  if (
    !resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) ||
    !path.basename(resolved).startsWith('lite-wiki-css-hot-')
  ) {
    await Promise.reject(new Error('拒绝清理不属于本测试的目录。'))
  }
  await fs.rm(resolved, { recursive: true, force: true })
}
