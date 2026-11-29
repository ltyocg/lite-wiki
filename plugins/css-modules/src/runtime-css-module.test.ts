import { createRecordCatalog, type ModuleResource, runtimeApi, RuntimeModuleLoader } from '@lite-wiki/runtime'
import '../../../packages/core/src/platform/compiler.ts'
import { JSDOM } from 'jsdom'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { buildResourceComponents } from '../../../packages/plugin-cli/src/build/resources.ts'
import { installAdoptedStyleSheetsStub } from '../../../scripts/lib/dom-stubs.ts'
import { compileLocalCssModule, cssModuleRuntime, installCssModuleRuntime } from './runtime-css-module.ts'

test('原生嵌套选择器局部化时保留前后的 CSS 声明', () => {
  const source = `
.root {
  padding: 0.5rem;
  background: url(data:image/svg+xml;utf8,%3Csvg%3E), url(https://example.com/example\\(icon.svg);
  & > .label { opacity: 0.75; }
  gap: 0.25rem;
  @media (width <= 48rem) {
    & > .label { padding: 0.125rem; }
  }
}`
  const { classes, cssText } = compileLocalCssModule(source, 'Panel.module.css')
  expect(Object.keys(classes).sort()).toStrictEqual(['label', 'root'])
  expect(cssText).toBe(source.replace('.root', '.' + classes.root).replaceAll('.label', '.' + classes.label))
})

test('真实生成的 CSS Module 的依赖追踪、样式替换、删除修复和资源回收', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lite-wiki-css-hot-'))
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>')
  installAdoptedStyleSheetsStub(dom.window.document)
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
    const loader = new RuntimeModuleLoader(createRecordCatalog(records), {
      runtimeCompiler: runtimeApi.readRuntimeCompiler()
    })
    try {
      const initial = await loader.import(entry.id)
      expect(typeof initial.default).toBe('string')
      expect(adoptedRuleText()).toMatch(/red/)
      const next = records.map((record) =>
        record.id === source.id
          ? {
              ...record,
              content: { mimeType: 'text/css', data: '.root { color: blue }' }
            }
          : record
      )
      const update = await loader.update(createRecordCatalog(next))
      expect(update.invalidated.includes(entry.id), '源码模式 CSS 导入通过生成的 JS 模块连接到原始文本').toBeTruthy()
      expect(adoptedRuleText()).toMatch(/blue/)
      expect(dom.window.document.adoptedStyleSheets.length).toBe(1)
      await expect(
        loader.update(createRecordCatalog(next.filter((record) => record.id !== source.id)))
      ).rejects.toThrow(/not found/)
      expect(dom.window.document.adoptedStyleSheets.length).toBe(0)
      await loader.update(createRecordCatalog(next))
      expect(adoptedRuleText()).toMatch(/blue/)
      cssModuleRuntime.removeModule(source.id)
      expect(dom.window.document.adoptedStyleSheets.length).toBe(0)
    } finally {
      await loader.dispose()
    }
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
})
