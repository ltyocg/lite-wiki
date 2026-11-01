import { createRecordCatalog, createRuntimeModuleLoader, type ModuleResource, runtimeApi } from '@lite-wiki/runtime'
import { JSDOM } from 'jsdom'
import '../packages/core/src/compiler.ts'
import assert from 'node:assert/strict'
import { applicationRuntimeContext } from '../packages/core/src/runtime.ts'

type TestBlob = {
  mimeType: string
  source: string
}

const originalBlob = globalThis.Blob
const originalCreateObjectUrl = URL.createObjectURL
const originalRevokeObjectUrl = URL.revokeObjectURL

Object.defineProperty(globalThis, 'Blob', {
  configurable: true,
  value: class {
    constructor(parts: BlobPart[], options?: BlobPropertyBag) {
      this.source = parts.map(String).join('')
      this.mimeType = options?.type ?? ''
    }

    mimeType: string
    source: string
  }
})
Object.defineProperty(URL, 'createObjectURL', {
  configurable: true,
  value(blob: TestBlob) {
    return `data:${blob.mimeType},${encodeURIComponent(blob.source)}`
  }
})
Object.defineProperty(URL, 'revokeObjectURL', {
  configurable: true,
  value() {}
})

try {
  const records: ModuleResource[] = [
    createModuleRecord(
      '$:/core/entry.js',
      `import value from '$:/core/value.js'\nimport user from 'user-value' with { bundle: 'components' }\nexport default value + user`
    ),
    createModuleRecord('$:/core/value.js', 'export default 2'),
    createModuleRecord('user-value', 'export default 3'),
    createModuleRecord(
      '$:/core/json-consumer.js',
      `import value from '$:/data.json' with { type: 'json' }\nexport default value.value`
    ),
    {
      id: '$:/data.json',
      content: { mimeType: 'application/json', data: '{"value": 1}' }
    },
    createModuleRecord('$:/core/dependency-consumer.js', `import value from 'dep'\nexport default value`),
    createModuleRecord('$:/dependencies/dep.js', 'export default 4'),
    createModuleRecord(
      '$:/core/cycle-a.js',
      `import { valueB } from '$:/core/cycle-b.js'\nexport const valueA = 'A'\nexport const fromB = valueB`
    ),
    createModuleRecord(
      '$:/core/cycle-b.js',
      `import { valueA } from '$:/core/cycle-a.js'\nexport const valueB = 'B'\nexport const fromA = valueA`
    ),
    createModuleRecord(
      '$:/core/dynamic-expression.js',
      `export default (resourceName) => import(resourceName, { with: { bundle: 'components' } })`
    ),
    createModuleRecord(
      '$:/core/template-expression.js',
      'export default (resourceName) => import(`./${resourceName}.js`)'
    ),
    createModuleRecord('$:/core/lazy.js', 'export default 7'),
    createModuleRecord(
      '$:/core/minified-expression.js',
      'export default function () { return[1].find((value) => value) ?? null }'
    ),
    createModuleRecord('$:/core/import-method.js', 'export default (object) => object.import()'),
    createModuleRecord('$:/core/native-url-import.js', 'export default (url) => import(url)'),
    createModuleRecord(
      '$:/plugins/@lite-wiki/raw-shell/index.ts',
      `import { coreValue } from '@lite-wiki/core'\nimport { helperValue } from './helper.ts'\nexport default coreValue + helperValue`,
      'text/typescript'
    ),
    createModuleRecord('$:/plugins/@lite-wiki/raw-shell/helper.ts', 'export const helperValue = 3', 'text/typescript'),
    createModuleRecord('$:/core/index.js', 'export const coreValue = 2')
  ]
  const loader = createRuntimeModuleLoader(
    createRecordCatalog(records, {
      moduleAliases: { dep: '$:/dependencies/dep.js', '@lite-wiki/core': '$:/core/index.js' }
    }),
    {
      runtimeCompiler: runtimeApi.readRuntimeCompiler()
    }
  )

  const bridgeItems = [
    {
      id: '$:/core',
      bundleType: 'core',
      entries: [
        createModuleRecord(
          '$:/core/main.js',
          "import value from 'dep'\nexport { value }\nexport default function start() {}"
        ),
        createModuleRecord('$:/core/value.js', 'export default 2'),
        { ...createModuleRecord('$:/core/metadata.js', 'export default 3'), fields: { resourceType: 'module' } }
      ]
    },
    {
      id: '$:/dependencies/dep',
      bundleType: 'dependency',
      title: 'dep',
      version: 'test',
      moduleAliases: { dep: '$:/dependencies/dep.js' },
      entries: [{ ...createModuleRecord('$:/dependencies/dep.js', 'export default 4'), readonly: true }]
    },
    createModuleRecord('$:/dependencies/dep.js', 'export default 11'),
    { id: 'runtime-text', content: { mimeType: 'text/plain', data: 'text without fields' } }
  ]
  await initializeBootBridge(bridgeItems)
  assert.deepEqual(runtimeApi.readRuntimeBridge(), bridgeItems)
  assert.equal((await runtimeApi.readRuntimeLoader().import('$:/core/main.js')).value, 11)
  for (const record of runtimeApi.readRuntimeRecords()) assert.deepEqual(Object.keys(record).sort(), ['content', 'id'])
  const { resourceStore } = applicationRuntimeContext
  assert.deepEqual(resourceStore.getResource('$:/core/value.js')?.fields, {})
  assert.deepEqual(resourceStore.getResource('runtime-text')?.fields, {})
  assert.deepEqual(resourceStore.getResource('$:/core/metadata.js')?.fields, { resourceType: 'module' })
  assert.equal(resourceStore.getResource('$:/dependencies/dep.js')?.content.data, 'export default 11')
  assert.deepEqual(runtimeApi.readRuntimeBridge(), bridgeItems)

  const entry = await loader.import('$:/core/entry.js')
  assert.equal(entry.default, 5)

  const json = await loader.import('$:/core/json-consumer.js')
  assert.equal(json.default, 1)

  const dependency = await loader.import('$:/core/dependency-consumer.js')
  assert.equal(dependency.default, 4)

  const cycleA = await loader.import('$:/core/cycle-a.js')
  const cycleB = await loader.import('$:/core/cycle-b.js')
  assert.equal(cycleA.valueA, 'A')
  assert.equal(cycleA.fromB, 'B')
  assert.equal(cycleB.valueB, 'B')
  assert.equal(cycleB.fromA, undefined)

  const dynamicExpression = await loader.import('$:/core/dynamic-expression.js')
  const dynamicResult = await (dynamicExpression.default as (resourceId: string) => Promise<{ default: number }>)(
    'user-value'
  )
  assert.equal(dynamicResult.default, 3)

  const templateExpression = await loader.import('$:/core/template-expression.js')
  const templateResult = await (templateExpression.default as (resourceId: string) => Promise<{ default: number }>)(
    'lazy'
  )
  assert.equal(templateResult.default, 7)

  const minifiedExpression = await loader.import('$:/core/minified-expression.js')
  assert.equal((minifiedExpression.default as () => number)(), 1)

  const method = await loader.import('$:/core/import-method.js')
  assert.equal((method.default as (object: { import: () => number }) => number)({ import: () => 3 }), 3)

  const nativeUrlImport = await loader.import('$:/core/native-url-import.js')
  const nativeUrlResult = await (nativeUrlImport.default as (url: string) => Promise<{ default: number }>)(
    'data:application/javascript,export default 9'
  )
  assert.equal(nativeUrlResult.default, 9)

  const rawSourcePlugin = await loader.import('$:/plugins/@lite-wiki/raw-shell/index.ts')
  assert.equal(rawSourcePlugin.default, 5)

  assert.equal(await readResourceUrl(loader.createResourceUrl('$:/data.json')), '{"value": 1}')
  await loader.dispose()
} finally {
  Object.defineProperty(globalThis, 'Blob', { configurable: true, value: originalBlob })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateObjectUrl })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeObjectUrl })
}

// 样式表模块：with { type: 'css' } 把 text/css 资源当模块执行，由使用方以 adoptedStyleSheets 挂载。
{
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
  try {
    const cssRecords: ModuleResource[] = [
      { id: '$:/core/main.css', content: { mimeType: 'text/css', data: 'body { color: red }' } },
      { id: '$:/core/other.css', content: { mimeType: 'text/css', data: 'body { margin: 0 }' } },
      { id: '$:/core/bare.css', content: { mimeType: 'text/css', data: 'body { padding: 0 }' } },
      createModuleRecord(
        '$:/core/style-consumer.js',
        `import sheet from '$:/core/main.css' with { type: 'css' }
if (sheet && !document.adoptedStyleSheets.includes(sheet)) {
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
}
export default sheet`
      ),
      createModuleRecord(
        '$:/core/bare-css-import.js',
        `import '$:/core/bare.css' with { type: 'css' }\nexport default 'ok'`
      ),
      createModuleRecord(
        '$:/core/style-text-reader.js',
        `import text from '$:/core/other.css' with { type: 'text' }\nexport default text`
      ),
      createModuleRecord(
        '$:/core/style-without-attribute.js',
        `import text from '$:/core/untyped.css'\nexport default text`
      ),
      { id: '$:/core/untyped.css', content: { mimeType: 'text/css', data: 'body { padding: 0 }' } },
      { id: '$:/data.json', content: { mimeType: 'application/json', data: '{"value": 1}' } },
      createModuleRecord(
        '$:/core/style-attribute-mismatch.js',
        `import value from '$:/data.json' with { type: 'css' }\nexport default value`
      )
    ]
    const cssLoader = createRuntimeModuleLoader(createRecordCatalog(cssRecords), {
      runtimeCompiler: runtimeApi.readRuntimeCompiler()
    })
    const consumer = await cssLoader.import('$:/core/style-consumer.js')
    const sheet = consumer.default as CSSStyleSheet
    assert.equal(adoptedStyleSheets.length, 1, '使用方以 adoptedStyleSheets 承接样式表')
    assert.equal(adoptedStyleSheets[0], sheet)
    assert.match(sheet.cssRules[0]?.cssText ?? '', /red/)

    const cached = await cssLoader.import('$:/core/style-consumer.js')
    assert.equal(cached.default, sheet, '重复导入复用同一份样式表')
    assert.equal(adoptedStyleSheets.length, 1)

    // 裸副作用导入拿不到样式表引用，静默无作用。
    const bare = await cssLoader.import('$:/core/bare-css-import.js')
    assert.equal(bare.default, 'ok')
    assert.equal(adoptedStyleSheets.length, 1, '裸导入不挂载样式表')

    const textReader = await cssLoader.import('$:/core/style-text-reader.js')
    assert.equal(textReader.default, 'body { margin: 0 }', 'with { type: text } 仍读取 CSS 原始文本')

    await assert.rejects(cssLoader.import('$:/core/style-without-attribute.js'), /missing a supported import attribute/)
    await assert.rejects(cssLoader.import('$:/core/style-attribute-mismatch.js'), /not a CSS stylesheet/)

    const update = await cssLoader.update(
      createRecordCatalog(
        cssRecords.map((record) =>
          record.id === '$:/core/main.css'
            ? { ...record, content: { mimeType: 'text/css', data: 'body { color: blue }' } }
            : record
        )
      )
    )
    assert.ok(update.invalidated.includes('$:/core/main.css'))
    assert.equal(update.invalidated.includes('$:/core/style-consumer.js'), false, '样式表模块自接收更新，不失效使用方')
    assert.equal((await cssLoader.import('$:/core/style-consumer.js')).default, sheet, '更新后仍复用同一对象')
    assert.match(sheet.cssRules[0]?.cssText ?? '', /blue/)
    assert.equal(adoptedStyleSheets.length, 1)

    await cssLoader.update(createRecordCatalog(cssRecords.filter((record) => record.id !== '$:/core/main.css')))
    assert.equal(sheet.cssRules.length, 0, '资源删除后样式表内容被清空')

    await cssLoader.dispose()
  } finally {
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
    dom.window.close()
  }
}

console.log('LiteWiki Module Runtime 的编译、缓存、循环引用、动态导入、dependency 适配和样式表模块测试通过。')

function createModuleRecord(id: string, text: string, mimeType = 'application/javascript'): ModuleResource {
  return {
    id,
    content: { mimeType, data: text }
  }
}

async function readResourceUrl(url: string): Promise<string> {
  return await (await fetch(url)).text()
}

async function initializeBootBridge(items: unknown): Promise<void> {
  const dom = new JSDOM('<script data-lite-wiki="store" type="application/json"></script>', { pretendToBeVisual: true })
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const originalCss = Object.getOwnPropertyDescriptor(globalThis, 'CSS')
  const originalAnimationFrame = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame')
  dom.window.document.querySelector('script')!.textContent = JSON.stringify(items)
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document })
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { escape: (value: string) => value } })
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    value: dom.window.requestAnimationFrame.bind(dom.window)
  })
  try {
    await import('../packages/boot/src/index.ts')
    assert.equal(dom.window.document.querySelector('pre'), null)
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else Reflect.deleteProperty(globalThis, 'document')
    if (originalCss) Object.defineProperty(globalThis, 'CSS', originalCss)
    else Reflect.deleteProperty(globalThis, 'CSS')
    if (originalAnimationFrame) Object.defineProperty(globalThis, 'requestAnimationFrame', originalAnimationFrame)
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame')
    dom.window.close()
  }
}
