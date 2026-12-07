// @vitest-environment jsdom

import { PluginHost } from '@lite-wiki/core'
import { createRecordCatalog, type ModuleResource, runtimeApi, RuntimeModuleLoader } from '@lite-wiki/runtime'
import '../../../packages/core/src/platform/compiler.ts'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { assert, expect, test } from 'vitest'
import { installAdoptedStyleSheetsStub } from '../../../scripts/lib/dom-stubs.ts'
import { packageManifest } from '../../../scripts/lib/plugin-fixtures.ts'
import { buildResourceComponents } from '../../../tools/plugin-cli/src/build/resources.ts'
import provideContentModules from './content-modules.ts'
import cssModulesPlugin from './index.ts'
import { compileLocalCssModule } from './runtime-css-module.ts'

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

test('关键帧和动画声明使用同一个局部名称', () => {
  const source = `
@keyframes fade { to { opacity: 1; } }
@keyframes fade-in { to { opacity: 1; } }
.root { animation: fade-in 1s, fade 2s; animation-name: fade-in; }`
  const { cssText } = compileLocalCssModule(source, 'Panel.module.css')
  const fadeName = cssText.match(/@keyframes (lw_fade_[a-z0-9]+)/)?.[1]
  const fadeInName = cssText.match(/@keyframes (lw_fade-in_[a-z0-9]+)/)?.[1]
  expect(fadeName).toBeDefined()
  expect(fadeInName).toBeDefined()
  expect(cssText).toContain(`animation: ${fadeInName} 1s, ${fadeName} 2s; animation-name: ${fadeInName};`)
})

test('支持带 // 的单行 URL、忽略 :global 类名，并展开链式 composes', () => {
  const source = `
.base { color: red; }
.mid { composes: base; padding: 4px; }
:global(.page) .btn { composes: mid; background: url(https://example.com/a.png); }
.other { color: blue; }`
  const { classes, cssText } = compileLocalCssModule(source, 'Panel.module.css')
  expect(Object.keys(classes).sort()).toStrictEqual(['base', 'btn', 'mid', 'other'])
  expect(classes.btn).toBe(`${classes.btn.split(' ')[0]} ${classes.mid.split(' ')[0]} ${classes.base}`)
  expect(cssText).toContain('url(https://example.com/a.png)')
  expect(cssText).toContain(`.${classes.other}`)
})

test('真实生成的 CSS Module 的依赖追踪、样式替换、删除修复和资源回收', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'lite-wiki-css-hot-'))
  installAdoptedStyleSheetsStub(document)
  const adoptedRuleText = () => document.adoptedStyleSheets.map((sheet) => sheet.cssRules[0]?.cssText ?? '').join('\n')
  const host = new PluginHost()
  try {
    host.register(packageManifest('css-modules'), () => cssModulesPlugin)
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
      await expect(loader.import(entry.id)).rejects.toThrow(/CSS Module runtime not found/)
      await host.start()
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
      expect(document.adoptedStyleSheets.length).toBe(1)
      await expect(
        loader.update(createRecordCatalog(next.filter((record) => record.id !== source.id)))
      ).rejects.toThrow(/not found/)
      expect(document.adoptedStyleSheets.length).toBe(0)
      await loader.update(createRecordCatalog(next))
      expect(adoptedRuleText()).toMatch(/blue/)
      await loader.close()
      expect(document.adoptedStyleSheets.length).toBe(0)
    } finally {
      await loader.close()
    }
  } finally {
    await host.stop()
    Reflect.deleteProperty(document, 'adoptedStyleSheets')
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

test('预览 CSS Modules 随各自的模块实例清理，不误删另一个作用域的同路径样式', async () => {
  const modulePath = 'Panel.module.css'
  const contentType = 'text/css'
  const compile = provideContentModules({ kind: 'compiler', contentType, path: modulePath }, undefined)
  assert(typeof compile === 'function')
  const compileColor = (color: string) =>
    compile(`.root { color: ${color} }`, { contentType, path: modulePath, purpose: 'entity', title: modulePath })
  const [redModule, blueModule] = await Promise.all([compileColor('red'), compileColor('blue')])

  installAdoptedStyleSheetsStub(document)
  const host = new PluginHost()
  const parent = new RuntimeModuleLoader(createRecordCatalog([]), { runtimeCompiler: runtimeApi.readRuntimeCompiler() })
  const createScope = (data: string) =>
    parent.createScope(
      createRecordCatalog([
        {
          id: '$:/preview/panel.js',
          content: { mimeType: 'application/javascript', data }
        }
      ])
    )
  const first = createScope(redModule)
  const second = createScope(blueModule)
  try {
    host.register(packageManifest('css-modules'), () => cssModulesPlugin)
    await host.start()
    const id = '$:/preview/panel.js'
    const firstExports = await first.import(id)
    expect(await first.import(id)).toBe(firstExports)
    expect(document.adoptedStyleSheets).toHaveLength(1)
    expect((await second.import(id)).default).toEqual(firstExports.default)
    expect(document.adoptedStyleSheets).toHaveLength(2)

    await first.close()
    expect(document.adoptedStyleSheets).toHaveLength(1)
    expect(document.adoptedStyleSheets[0].cssRules[0].cssText).toContain('blue')
    await second.close()
    expect(document.adoptedStyleSheets).toHaveLength(0)
  } finally {
    try {
      await Promise.all([first.close(), second.close()])
      await parent.close()
      await host.stop()
    } finally {
      Reflect.deleteProperty(document, 'adoptedStyleSheets')
    }
  }
})
