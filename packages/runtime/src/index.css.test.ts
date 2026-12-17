// @vitest-environment jsdom

import '../../core/src/platform/compiler.ts'
import { expect, test } from 'vitest'
import { installAdoptedStyleSheetsStub } from '../../../scripts/lib/dom-stubs.ts'
import { createRecordCatalog, getRuntimeApi, type ModuleResource, RuntimeModuleLoader } from './index.ts'

const resource = (id: string, data: string, mimeType = 'application/javascript'): ModuleResource => ({
  id,
  content: { mimeType, data }
})

test('text/css 样式表模块的挂载、复用和热更新', async () => {
  const cssRecords: ModuleResource[] = [
    { id: '$:/core/main.css', content: { mimeType: 'text/css', data: 'body { color: red }' } },
    { id: '$:/core/bare.css', content: { mimeType: 'text/css', data: 'body { padding: 0 }' } },
    resource(
      '$:/core/style-consumer.js',
      `import sheet from '$:/core/main.css' with { type: 'css' }
if (sheet && !document.adoptedStyleSheets.includes(sheet)) {
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
}
export default sheet`
    ),
    resource('$:/core/bare-css-import.js', `import '$:/core/bare.css' with { type: 'css' }\nexport default 'ok'`),
    resource(
      '$:/core/style-text-reader.js',
      `import text from '$:/core/main.css' with { type: 'text' }\nexport default text`
    ),
    resource('$:/core/style-without-attribute.js', `import text from '$:/core/untyped.css'\nexport default text`),
    { id: '$:/core/untyped.css', content: { mimeType: 'text/css', data: 'body { padding: 0 }' } },
    { id: '$:/data.json', content: { mimeType: 'application/json', data: '{"value": 1}' } },
    resource(
      '$:/core/style-attribute-mismatch.js',
      `import value from '$:/data.json' with { type: 'css' }\nexport default value`
    )
  ]
  const cssLoader = new RuntimeModuleLoader(createRecordCatalog(cssRecords), {
    runtimeCompiler: getRuntimeApi().readRuntimeCompiler()
  })
  installAdoptedStyleSheetsStub(document)
  try {
    const consumer = await cssLoader.import('$:/core/style-consumer.js')
    const sheet = consumer.default as CSSStyleSheet
    expect(document.adoptedStyleSheets.length, '使用方以 adoptedStyleSheets 承接样式表').toBe(1)
    expect(document.adoptedStyleSheets[0]).toBe(sheet)
    expect(sheet.cssRules[0]?.cssText ?? '').toMatch(/red/)

    const cached = await cssLoader.import('$:/core/style-consumer.js')
    expect(cached.default, '重复导入复用同一份样式表').toBe(sheet)
    expect(document.adoptedStyleSheets.length).toBe(1)

    // 裸副作用导入拿不到样式表引用，静默无作用。
    const bare = await cssLoader.import('$:/core/bare-css-import.js')
    expect(bare.default).toBe('ok')
    expect(document.adoptedStyleSheets.length, '裸导入不挂载样式表').toBe(1)

    const textReader = await cssLoader.import('$:/core/style-text-reader.js')
    expect(textReader.default, '同一资源用 type: text 仍能读取 CSS 原文').toBe('body { color: red }')
    const scope = cssLoader.createScope(createRecordCatalog([resource('$:/core/scope.js', "import './main.css'")]))
    try {
      await expect(scope.import('$:/core/scope.js')).rejects.toThrow(/missing a supported import attribute/)
    } finally {
      await scope.close()
    }

    await expect(cssLoader.import('$:/core/style-without-attribute.js')).rejects.toThrow(
      /missing a supported import attribute/
    )
    await expect(cssLoader.import('$:/core/style-attribute-mismatch.js')).rejects.toThrow(/not a CSS stylesheet/)

    const update = await cssLoader.update(
      createRecordCatalog(
        cssRecords.map((record) =>
          record.id === '$:/core/main.css'
            ? { ...record, content: { mimeType: 'text/css', data: 'body { color: blue }' } }
            : record
        )
      )
    )
    expect(update.invalidated.includes('$:/core/main.css')).toBeTruthy()
    expect(update.invalidated.includes('$:/core/style-consumer.js'), '样式表模块自接收更新，不失效使用方').toBe(false)
    expect((await cssLoader.import('$:/core/style-consumer.js')).default, '更新后仍复用同一对象').toBe(sheet)
    expect(sheet.cssRules[0]?.cssText ?? '').toMatch(/blue/)
    expect(document.adoptedStyleSheets.length).toBe(1)
    expect(update.invalidated).toContain('$:/core/style-text-reader.js')
    expect((await cssLoader.import('$:/core/style-text-reader.js')).default).toBe('body { color: blue }')

    await cssLoader.update(
      createRecordCatalog(
        cssRecords.filter((record) => !['$:/core/main.css', '$:/core/style-text-reader.js'].includes(record.id))
      )
    )
    expect(sheet.cssRules.length, '资源删除后样式表内容被清空').toBe(0)
  } finally {
    await cssLoader.close()
    Reflect.deleteProperty(document, 'adoptedStyleSheets')
  }
})
