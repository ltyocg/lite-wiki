import {
  createRecordCatalog,
  createRuntimeModuleLoader,
  runtimeApi,
  type RuntimeResource,
  type RuntimeResourceBundle,
  selectEffectiveResources,
} from '@lite-wiki/runtime'
import assert from 'node:assert/strict'
import '../packages/core/src/compiler.ts'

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
  const records: RuntimeResource[] = [
    createModuleRecord(
      '$:/core/entry.js',
      `import value from '$:/core/value.js'\nimport user from 'user-value' with { liteWiki: 'user-resource' }\nexport default value + user`
    ),
    createModuleRecord('$:/core/value.js', 'export default 2'),
    createModuleRecord('user-value', 'export default 3', {}, 'application/javascript', false),
    createModuleRecord(
      '$:/core/json-consumer.js',
      `import value from '$:/data.json' with { type: 'json' }\nexport default value.value`
    ),
    {
      id: '$:/data.json',
      content: { mimeType: 'application/json', data: '{"value": 1}' },
      fields: {},
      readonly: true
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
      `export default (resourceName) => import(resourceName, { with: { liteWiki: 'user-resource' } })`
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
      {},
      'text/typescript',
      true
    ),
    createModuleRecord(
      '$:/plugins/@lite-wiki/raw-shell/helper.ts',
      'export const helperValue = 3',
      {},
      'text/typescript',
      true
    ),
    createModuleRecord('$:/core/index.js', 'export const coreValue = 2')
  ]
  const loader = createRuntimeModuleLoader(createRecordCatalog(records, {
    moduleAliases: { '$:/dependencies/dep.js': 'dep' }
  }), {
    runtimeCompiler: runtimeApi.readRuntimeCompiler()
  })

  const bundledCatalog = createRecordCatalog([
    {
      id: '$:/dependencies/runtime',
      bundleType: 'dependency',
      title: '@lite-wiki/runtime',
      version: '0.1.0',
      moduleAliases: { '$:/dependencies/runtime.js': '@lite-wiki/runtime' },
      entries: [createModuleRecord('$:/dependencies/runtime.js', 'export default 6')]
    } satisfies RuntimeResourceBundle
  ])
  assert.equal(bundledCatalog.resolve('@lite-wiki/runtime')?.id, '$:/dependencies/runtime.js')

  const effectiveRecords = selectEffectiveResources([
    createModuleRecord('$:/core/effective.js', 'base'),
    createModuleRecord('$:/core/effective.js', 'workspace', {}, 'application/javascript', false)
  ])
  assert.equal(effectiveRecords[0]?.content.data, 'workspace')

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
    'data:text/javascript,export default 9'
  )
  assert.equal(nativeUrlResult.default, 9)

  const rawSourcePlugin = await loader.import('$:/plugins/@lite-wiki/raw-shell/index.ts')
  assert.equal(rawSourcePlugin.default, 5)

  assert.equal(await readResourceUrl(loader.createResourceUrl('$:/data.json')), '{"value": 1}')
  loader.dispose()
} finally {
  Object.defineProperty(globalThis, 'Blob', { configurable: true, value: originalBlob })
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: originalCreateObjectUrl })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: originalRevokeObjectUrl })
}

console.log('LiteWiki Module Runtime 的编译、缓存、循环引用、动态导入和 dependency 适配测试通过。')

function createModuleRecord(
  id: string,
  text: string,
  fields: RuntimeResource['fields'] = {},
  mimeType = 'application/javascript',
  readonly = true
): RuntimeResource {
  return {
    id,
    content: { mimeType, data: text },
    fields,
    readonly
  }
}

async function readResourceUrl(url: string): Promise<string> {
  return await (await fetch(url)).text()
}
